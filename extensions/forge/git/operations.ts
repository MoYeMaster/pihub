import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { type Context, pathBelow } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { Input } from "./contract.ts";
import { PatchCache } from "./patch-cache.ts";
import { atomicWrite, content, contentId, describe, journalDirectory, remember, render, undoHunks } from "./journal.ts";
import { dependencyLock, mergeRunDeltas, ToolChanges, type Delta, type TrackedEvent } from "./tracking.ts";

const diffFlags = ["--no-ext-diff", "--no-textconv"];
class OutputTooLarge extends Error {}

export type DialogueFile = { path: string; name: string; status: string; additions: number | null; deletions: number | null };
export type AttributionStatus = "tracking" | "interrupted" | "uncertain";

export type DialogueRecord = {
	key: string;
	scope: string;
	deltas: Delta[];
	imported?: boolean;
	created: number;
	title?: string;
	last?: number;
	active?: true;
	worker?: string;
	/** Native delegation markers and the exact originating run of an agent-carried input. */
	delegation?: true;
	subagent?: true;
	parent?: string;
	/** The child received another input during this run; its direct ownership is still valid. */
	mixedSource?: true;
	/** Computed view only; never persisted or used in project-wide ownership counts. */
	aggregate?: true;
	status?: AttributionStatus;
	files?: DialogueFile[];
	additions?: number;
	deletions?: number;
	reverts?: { all?: boolean; files?: string[]; hunks?: string[] };
};

type DialogueState = { records: Record<string, DialogueRecord> };
const trackingByProject = new Map<string, ToolChanges>();
const dialogueQueues = new Map<string, Promise<void>>();
const patches = new WeakMap<ExecutionEnv, PatchCache>();
async function isolated<T>(repository: string, work: () => Promise<T>): Promise<T> {
	let release!: () => void;
	const next = new Promise<void>((resolve) => { release = resolve; });
	const previous = dialogueQueues.get(repository);
	dialogueQueues.set(repository, next);
	await previous;
	try { return await work(); } finally {
		if (dialogueQueues.get(repository) === next) dialogueQueues.delete(repository);
		release();
	}
}

export function validRef(ref: string) {
	if (
		!/^[\p{L}\p{N}_][\p{L}\p{N}._/-]{0,159}$/u.test(ref) ||
		ref.includes("..") ||
		ref.includes("//") ||
		ref.endsWith("/") ||
		ref.endsWith(".lock")
	)
		throw Error("分支或远端名称无效");
	return ref;
}
export function changes(raw: string) {
	return raw
		.split("\0")
		.filter(Boolean)
		.map((row) => ({ index: row[0], tree: row[1], file: row.slice(3) }));
}
export async function execute(
	env: ExecutionEnv,
	root: string,
	{ op, path, text, version }: Input,
	write: boolean,
	context: Context,
	options?: { dataDir: string; machine: string; tracking?: TrackedEvent; canSeeDialogue?: (key: string) => Promise<boolean> },
) {
	const tracking = options?.tracking;
	const ctx = context;
	const base = [
		"git",
		"--literal-pathspecs",
		"--no-pager",
		"-c",
		"core.fsmonitor=false",
		"-c",
		"color.ui=false",
		"-c",
		"core.quotepath=false",
		"-c",
		"protocol.ext.allow=never",
		"-c",
		"credential.interactive=false",
	];
	let cwd = root;
	async function run(args: string[], accept: number[] = [0]) {
		let out = "",
			error = "",
			overflow = false;
		const result = await env.exec(
			[...base, ...args],
			{
				cwd,
				timeout: 45000,
				env: {
					LC_ALL: "C",
					GIT_TERMINAL_PROMPT: "0",
					GIT_OPTIONAL_LOCKS: "0",
					GIT_NO_LAZY_FETCH: "1",
					GIT_EDITOR: "false",
					GIT_MERGE_AUTOEDIT: "no",
				},
				onOutput: (s, _, info) => {
					if (info.stream === "stderr") error = (error + s).slice(0, 4096);
					else if (out.length + s.length > 1500000) overflow = true;
					else out += s;
				},
			},
			ctx,
		);
		if (!result.ok) throw Error(result.error.message);
		if (!accept.includes(result.value.exitCode))
			throw Error((error || "Git 操作失败").replace(/(https?:\/\/)[^/\s]*@/gi, "$1***@"));
		if (overflow) throw new OutputTooLarge("输出过大，请在原生终端查看");
		return out;
	}

	if (tracking || op.startsWith("dialogue-")) {
		if (!options) throw Error("未提供对话记录目录");
		const directory = journalDirectory(options.dataDir, options.machine, root);
		return dialogues(env, root, directory, { op, path, text, version }, write, ctx, options, run);
	}
	const inside = await run(["rev-parse", "--show-toplevel"], [0, 128]);
	if (!inside) {
		const gitPath = await env.joinPath([root, ".git"], ctx);
		if (!gitPath.ok) throw Error("无法定位 Git 目录");
		const exists = await env.exists(gitPath.value, ctx);
		if (!exists.ok || exists.value) throw Error("无法访问已有 Git 仓库，请确认仓库权限");
		if (write && op === "init") {
			await run(["init"]);
			return { ok: true };
		}
		if (!write && (op === "status" || op === "project-status" || op === "snapshot")) return { root, empty: true };
		throw Error("请先初始化仓库");
	}
	// Run against the repository root, but expose and change only the project folder's subtree.
	const gitRoot = inside.trim();
	const prefix = (await run(["rev-parse", "--show-prefix"])).trim();
	const canonical = await env.canonicalPath(gitRoot, ctx);
	const repositoryRoot = canonical.ok ? canonical.value : gitRoot;
	cwd = gitRoot;
	const scope = prefix || ".";
	if (write && op === "init") throw Error("此目录已是 Git 仓库，请刷新状态");
	const drivers = await run(["config", "--name-only", "--get-regexp", "^filter\\."], [0, 1]);
	for (const line of new Set(drivers.trim().split("\n"))) {
		const driver = /^filter\.(.+)\.[^.]+$/.exec(line)?.[1];
		if (driver)
			for (const field of ["clean", "smudge", "process", "required"])
				base.push("-c", "filter." + driver + "." + field + "=" + (field === "required" ? "false" : ""));
	}
	const head = (await run(["rev-parse", "--verify", "--quiet", "HEAD"], [0, 1])).trim();
	const status = await run(["status", "--porcelain=v1", "--no-renames", "-uall", "-z"]);
	const allFiles = changes(status);
	const files = prefix ? allFiles.filter((f) => f.file.startsWith(prefix)) : allFiles;
	const branch = (await run(["branch", "--show-current"])).trim();
	const indexed = await run([
		"diff",
		"--cached",
		"--raw",
		"--no-abbrev",
		"--no-renames",
		"--no-ext-diff",
		"--no-textconv",
		"-z",
	]);
	const token = createHash("sha256")
		.update(JSON.stringify([head, branch, status, indexed]))
		.digest("hex");
	const branches = (await run(["for-each-ref", "--format=%(refname:short)", "refs/heads"]))
		.trim()
		.split("\n")
		.filter(Boolean);
	const file = files.find((f) => f.file === path);
	const unstagedNew = files.some((f) => f.file === path && f.index === "?");
	const discardable = files.filter((f) => [" ", "M", "A", "T"].includes(f.index) && ["M", "D", "T"].includes(f.tree));
	const discardToken = async () => {
		if (!discardable.length) return "";
		try {
			const patch = await run(["diff", ...diffFlags, "--binary", "--", scope]);
			return createHash("sha256").update(token).update(patch).digest("hex");
		} catch (e) {
			if (e instanceof OutputTooLarge) return "";
			throw e;
		}
	};
	if (!write) {
		if (op === "snapshot") {
			const ignored = await run(["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z", "--", scope]);
			return { root: repositoryRoot, files, head, branch, branches, token, ignored: ignored.split("\0").filter(Boolean) };
		}
		if (op === "status" || op === "project-status")
			return {
				root: repositoryRoot,
				files,
				head,
				branch,
				branches,
				remotes: (await run(["remote"])).trim().split("\n").filter(Boolean),
				token,
				discardToken: await discardToken(),
				trees: await run(["worktree", "list"]),
				history: await run([
					"log",
					"--all",
					"--topo-order",
					"--max-count=150",
					"--format=%H%x00%P%x00%an%x00%as%x00%D%x00%s%x00",
				]),
			};
		if (op === "show" && /^[a-f0-9]{40,64}$/.test(path))
			return { output: await run(["show", "--no-ext-diff", "--no-textconv", path, "--"]) };
		const flags = diffFlags;
		const untracked = (name: string) => run(["diff", ...flags, "--no-index", "--", "/dev/null", name], [0, 1]);
		if (op === "file-diff" && !file) return { output: "" };
		if ((op === "diff" || op === "file-diff") && file) {
			const diff = (...scope: string[]) => run(["diff", ...flags, ...scope, "--", path]);
			const tree = () => unstagedNew ? untracked(path) : diff();
			if (op === "diff") return { output: await (text === "index" ? diff("--cached") : tree()) };
			const staged = await diff("--cached");
			const unstaged = await tree();
			return { output: staged && unstaged ? `暂存的更改\n${staged}\n工作区更改\n${unstaged}` : staged || unstaged };
		}
		if (op === "diff-all") {
			let output = await run(["diff", ...flags, ...(text === "index" ? ["--cached"] : []), "--", scope]);
			if (text !== "index") {
				const newFiles = files.filter((file) => file.index === "?");
				if (newFiles.length > 50) throw Error("未跟踪文件超过 50 项，请逐个查看差异");
				for (const file of newFiles) {
					output += await untracked(file.file);
					if (output.length > 1500000) throw Error("输出过大，请在原生终端查看");
				}
			}
			return { output };
		}
		throw Error("请刷新文件列表");
	}
	const discarding = op === "discard" || op === "discard-all";
	const expected = discarding ? await discardToken() : token;
	if (!expected || expected !== version) throw Error("仓库已改变，请刷新并复核后重试");
	if (drivers.trim() && ["stage", "stage-all", "discard", "discard-all", "switch", "worktree", "pull", "commit", "push"].includes(op)) {
		const affected = await run([
			"ls-files",
			"--cached",
			"--others",
			"--exclude-standard",
			"--",
			"*.gitattributes",
			".gitattributes",
		]);
		if (
			affected &&
			/filter/.test(await run(["grep", "-h", "filter", "--", "*.gitattributes", ".gitattributes"], [0, 1]))
		)
			throw Error("仓库存在过滤规则，请用原生终端处理");
	}
	switch (op) {
		case "stage":
			if (!file) throw Error("文件已变化");
			await run(["add", "--", path]);
			break;
		case "stage-all":
			await run(["add", "-A", "--", scope]);
			break;
		case "unstage-all":
			await run(head ? ["restore", "--staged", "--", scope] : ["rm", "-rf", "--cached", "--", scope]);
			break;
		case "discard":
		case "discard-all": {
			const paths = discardable.filter((f) => op === "discard-all" || f.file === path).map((f) => f.file);
			if (!paths.length) throw Error("没有可放弃的已跟踪工作区更改");
			if (paths.reduce((size, path) => size + path.length + 3, 0) > 12000)
				throw Error("路径过多，请逐个放弃更改");
			await run(["restore", "--worktree", "--", ...paths]);
			break;
		}
		case "unstage":
			if (!file) throw Error("文件已变化");
			await run(head ? ["restore", "--staged", "--", path] : ["rm", "-f", "--cached", "--", path]);
			break;
		case "commit":
			if (!text.trim() || text.length > 5000) throw Error("请输入提交说明");
			await run(["commit", "-m", text, "--", scope]);
			break;
		case "branch":
			await run(["branch", validRef(text)]);
			break;
		case "switch":
			if (!branches.includes(path) || allFiles.length) throw Error("切换前请清理工作区");
			await run(["switch", "--no-guess", validRef(path)]);
			break;
		case "worktree": {
			const name = validRef(text);
			if (name.includes("/")) throw Error("工作树名称不能包含斜杠");
			await run(["worktree", "add", "-b", name, "../forge-" + name, "HEAD"]);
			break;
		}
		case "remote":
			if (!/^https:\/\/[^@\s?#]+$/i.test(text)) throw Error("仅允许不含凭据的 HTTPS 地址");
			await run(["remote", "add", validRef(path), text]);
			break;
		case "fetch":
		case "pull":
		case "push": {
			if (!(await run(["remote"])).trim().split("\n").includes(path)) throw Error("请选择远端");
			validRef(path);
			if (op === "fetch") await run(["fetch", path]);
			if (op === "pull") {
				if (allFiles.length) throw Error("工作区有未提交更改");
				await run(["pull", "--ff-only", path, validRef(branch)]);
			}
			if (op === "push") await run(["push", "--set-upstream", path, validRef(branch)]);
			break;
		}
		default:
			throw Error("不支持该操作");
	}
	return { ok: true };
}


async function dialogues(env: ExecutionEnv, root: string, cacheKey: string, { op, path, text }: Input, write: boolean,
	ctx: Context, options: { tracking?: TrackedEvent; canSeeDialogue?: (key: string) => Promise<boolean> },
	git: (args: string[], accept?: number[]) => Promise<string>) {
	const tracking = options.tracking;
	const prefix = "";
	const file = join(cacheKey, "records.json");
	const canSeeDialogue = options.canSeeDialogue ?? (() => Promise.resolve(true));
	async function loadDialogues(): Promise<DialogueState> {
		try { return JSON.parse(await readFile(file, "utf8")) as DialogueState; }
		catch (error) {
			if (error instanceof Error && "code" in error && error.code === "ENOENT") return { records: {} };
			throw error;
		}
	}
	async function save(state: DialogueState, record?: DialogueRecord) {
		if (record) state.records[record.key] = record;
		const old = Object.values(state.records).filter((r) => !r.active).sort((a, b) => b.created - a.created).slice(200);
		for (const row of old) delete state.records[row.key];
		await mkdir(cacheKey, { recursive: true, mode: 0o700 });
		await atomicWrite(file, JSON.stringify(state));
		// Pending tools still need their before text. Sweep only after the last run closes.
		if (!trackingByProject.has(cacheKey) && !record?.active) {
			const keep = new Set<string>();
			for (const r of Object.values(state.records)) for (const d of r.deltas) {
				keep.add(d.before);
				keep.add(d.after);
				if (r.reverts?.hunks?.length) keep.add(contentId(await remainingText(r, d)));
			}
			for (const name of await readdir(cacheKey)) {
				if (/^[0-9a-f]{64}$/.test(name) && !keep.has(name)) await rm(join(cacheKey, name), { force: true });
			}
		}
	}
	async function target(name: string) {
		if (dependencyLock(name) || /[\\:\x00-\x1f]/.test(name) || name.split("/").some((part) => !part || /^(?:\.{1,2}|\.git)$/i.test(part)))
			throw Error("无效文件路径");
		const full = await env.joinPath([root, name], ctx);
		if (!full.ok) throw Error("无法定位文件");
		const info = await env.fileInfo(full.value, ctx);
		if (!info.ok && info.error.code !== "not_found") throw Error(info.error.message);
		if (info.ok && (info.value.kind !== "file" || info.value.size > 4 * 1024 * 1024)) throw Error("不支持的文件类型或大小");
		// Check the nearest existing ancestor as well: a missing file may sit below a replaced symlink.
		const parts = name.split("/");
		while (parts.length) {
			const parent = await env.joinPath([root, ...parts], ctx);
			if (!parent.ok) throw Error("无法定位文件");
			const real = await env.canonicalPath(parent.value, ctx);
			if (real.ok) {
				if (pathBelow(root, real.value)?.join("/") !== parts.join("/")) throw Error("文件路径已改变");
				break;
			}
			if (real.error.code !== "not_found") throw Error(real.error.message);
			parts.pop();
		}
		if (!info.ok) return { full: full.value, value: null };
		const read = await env.readTextFile(full.value, ctx);
		if (!read.ok || /[\0\ufffd]/.test(read.value)) throw Error("无法安全读取文本");
		return { full: full.value, value: read.value };
	}
	async function manifest(deltas: Delta[], previous?: DialogueRecord) {
		const files = await Promise.all(deltas.map((delta) => {
			const index = previous?.deltas.findIndex((d) => d.path === delta.path && d.before === delta.before && d.after === delta.after);
			return (index !== undefined && index >= 0 ? previous?.files?.[index] : undefined) ?? describe(cacheKey, delta);
		}));
		return { deltas, files, ...counts(files) };
	}
	function counts(files: DialogueFile[]) {
		return { additions: files.reduce((n, f) => n + (f.additions ?? 0), 0), deletions: files.reduce((n, f) => n + (f.deletions ?? 0), 0) };
	}
	if (tracking) {
		const { event, file: trackedFile } = tracking;
		const paths = [trackedFile, ...(tracking.others ?? [])].filter((name) => name && !dependencyLock(name));
		return isolated(cacheKey, async () => {
			let tracker = trackingByProject.get(cacheKey);
			const state = await loadDialogues();
			if (event.kind === "before" && event.worker) {
				const session = path.slice(0, path.indexOf(":") + 1);
				const conversation = path.slice(0, path.lastIndexOf(":") + 1);
				let recovered = false;
				for (const record of Object.values(state.records)) {
					if (!record.active || record.key === path || !record.key.startsWith(session)) continue;
					// A new worker cannot finish an old tool. A new run in the same conversation also supersedes it.
					if (record.worker === event.worker && !record.key.startsWith(conversation)) continue;
					tracker?.progress(record.key, record.scope, "end");
					delete record.active;
					record.status = "interrupted";
					recovered = true;
				}
				if (recovered) await save(state);
			}
			const previous = state.records[path];
			if (previous?.scope === prefix && event.kind === "end" && !previous.active && previous.status === "interrupted" && previous.last === undefined) {
				// A replacement worker may have closed the checkpoint before the durable run ended.
				await save(state, { ...previous, last: event.last });
				return { tracked: false, changed: true };
			}
			if (previous && (previous.scope !== prefix || !previous.active)) return { tracked: false };
			if (previous && (!tracker?.has(path, prefix) || previous.worker !== event.worker)) {
				// A worker or server replaced the one with the baseline. Keep its last proven checkpoint.
				tracker?.progress(path, prefix, "end");
				if (tracker?.idle) trackingByProject.delete(cacheKey);
				const { active: _active, ...checkpoint } = previous;
				await save(state, { ...checkpoint, status: "interrupted", ...(event.kind === "end" ? { last: event.last } : {}) });
				return { tracked: false, changed: true };
			}
			if (event.kind === "before") {
				if (!event.delegation && !paths.length) return { tracked: false };
				if (!tracker) trackingByProject.set(cacheKey, tracker = new ToolChanges());
				if (event.delegation) tracker.register(path, prefix);
				else for (const name of paths) {
					const before = await target(name).then(({ value }) => remember(cacheKey, value)).catch(() => undefined);
					tracker.begin(path, event.task, prefix, name, before);
				}
				const parent = previous?.parent ?? (event.source && parentRun(state, path, event.source));
				if (!previous) await save(state, {
					key: path, scope: prefix, deltas: [], created: Date.now(), title: event.title,
					active: true, ...(event.worker ? { worker: event.worker } : {}),
					...(parent ? { parent } : {}), ...(event.delegation ? { delegation: true } : {}),
					...(event.source?.mixed ? { mixedSource: true } : {}), ...(event.subagent ? { subagent: true } : {}),
				});
				else if ((event.delegation && !previous.delegation) || (event.source?.mixed && !previous.mixedSource) || (event.subagent && !previous.subagent))
					await save(state, { ...previous,
						...(event.delegation ? { delegation: true } : {}), ...(event.source?.mixed ? { mixedSource: true } : {}),
						...(event.subagent ? { subagent: true } : {}) });
				return { tracked: true };
			}
			if (!tracker) return { tracked: false };
			if (event.kind === "after") {
				await tracker.end(path, event.task, async (name, before) =>
					event.blocked ? before : remember(cacheKey, (await target(name)).value));
			}
			const progress = tracker.progress(path, prefix, event.kind === "end" ? "end" : "active");
			if (tracker.idle) trackingByProject.delete(cacheKey);
			if (!progress || !previous) return { tracked: false };
			const status = event.kind === "end" && event.interrupted ? "interrupted" : progress.incomplete ? "uncertain" : undefined;
			const { active: _active, deltas: _deltas, status: _status, files: _files, additions: _additions, deletions: _deletions, ...identity } = previous;
			const record: DialogueRecord = {
				...identity, deltas: [],
				...(status === undefined ? {} : { status }),
				...(event.kind === "end" ? { last: event.last } : { active: true }),
			};
			if (event.kind === "end" && !status && !progress.deltas.length && !record.delegation && !record.parent) {
				delete state.records[path];
				await save(state);
				return { tracked: true, changed: true };
			}
			if (progress.deltas.length) {
				try {
					Object.assign(record, await manifest(progress.deltas, previous));
				} catch {
					// This checkpoint cannot replace the last confirmed edit.
					await save(state, { ...previous, status: "uncertain", ...(event.kind === "end" ? { active: undefined, last: event.last } : {}) });
					return { tracked: false, changed: event.kind === "end" };
				}
			}
			await save(state, record);
			return { tracked: true, changed: event.kind === "end" || !!record.parent };
		});
	}
	function parentRun(state: DialogueState, childKey: string, source: { conversation: number; task: number }) {
		const session = childKey.slice(0, childKey.indexOf(":"));
		const childFirst = Number(childKey.slice(childKey.lastIndexOf(":") + 1));
		if (!(source.task < childFirst)) return undefined;
		const identity = `${session}:${source.conversation}:`;
		// The source is the carrier's durable id, allocated inside the native delegation tool.
		// An owner may already be idle or on its next turn; compare the id to the persisted run interval.
		let match: DialogueRecord | undefined;
		for (const item of Object.values(state.records)) {
			if (!item.delegation || item.scope !== prefix || !item.key.startsWith(identity)) continue;
			const first = Number(item.key.slice(identity.length));
			if (!(first < source.task && (item.last === undefined ? item.active : source.task < item.last))) continue;
			if (!match || first > Number(match.key.slice(identity.length))) match = item;
		}
		return match?.key;
	}

	function isAggregateRoot(record: DialogueRecord) {
		return !record.parent && !record.subagent;
	}
	function childOf(child: DialogueRecord, parent: DialogueRecord) {
		return child.scope === parent.scope && child.parent === parent.key
			&& child.key.slice(0, child.key.indexOf(":")) === parent.key.slice(0, parent.key.indexOf(":"));
	}
	function aggregateReadOnly(record: DialogueRecord, state: DialogueState) {
		return record.aggregate || isAggregateRoot(record) && Object.values(state.records).some((child) => childOf(child, record));
	}

	async function aggregateRecord(record: DialogueRecord, state: DialogueState): Promise<DialogueRecord> {
		if (!isAggregateRoot(record)) return record;
		const descendants = [record];
		const seen = new Set([record.key]);
		let mixed = false;
		// The links use exact run keys and stay within this worktree scope. Keep canonical records untouched.
		for (const parent of descendants) for (const child of Object.values(state.records)) {
			if (childOf(child, parent) && !seen.has(child.key)) {
				if (options?.canSeeDialogue && !await options.canSeeDialogue(child.key)) continue;
				seen.add(child.key);
				if (child.mixedSource) mixed = true;
				else descendants.push(child);
			}
		}
		if (descendants.length === 1 && !mixed) return record;
		const merged = mergeRunDeltas(descendants.map((child) => child.deltas));
		const statuses = descendants.map(attributionStatus);
		const status = statuses.includes("tracking") ? "tracking" : statuses.includes("interrupted") ? "interrupted"
			: merged.incomplete || mixed || statuses.includes("uncertain") ? "uncertain" : undefined;
		const { active: _active, deltas: _deltas, files: _files, additions: _additions, deletions: _deletions, reverts: _reverts, status: _status, ...identity } = record;
		const projection: DialogueRecord = { ...identity, deltas: [], aggregate: true, ...(status ? { status } : {}) };
		return { ...projection, ...await manifest(merged.deltas) };
	}

	function attributionStatus(record: DialogueRecord): AttributionStatus | undefined {
		if (!record.active) return record.status;
		return trackingByProject.get(cacheKey)?.has(record.key, record.scope)
			? "tracking" : "interrupted";
	}

	function identity(key: string) { return key.slice(0, key.lastIndexOf(":")); }

	// Git is optional and only supplies the commit boundary for the uncommitted panel.
	// Never include an unrecorded file just because it is dirty.
	async function pending(records: DialogueRecord[]) {
		const history = new Map<string, { delta: Delta; record: DialogueRecord }[]>();
		for (const record of records.reverse().sort((a, b) => b.created - a.created)) {
			if (record.reverts?.all) continue;
			for (const delta of record.deltas) {
				if (record.reverts?.files?.includes(delta.path)) continue;
				let list = history.get(delta.path);
				if (!list) history.set(delta.path, list = []);
				list.push({ delta, record });
			}
		}
		const committed = new Map<string, string>();
		let hasHead = false;
		try {
			const names = [...history.keys()];
			for (let i = 0; i < names.length; i += 32) {
				const tree = await git(["ls-tree", "-z", "HEAD", "--", ...names.slice(i, i + 32)]);
				for (const row of tree.split("\0")) {
					const match = /^\d+ blob ([a-f0-9]+)\t(.+)$/.exec(row);
					if (match) committed.set(match[2]!, match[1]!);
				}
			}
			hasHead = true;
		} catch { /* A folder without Git still has tool history. */ }
		const matched = new Map<DialogueRecord, Delta[]>();
		const groups = new Map<string, DialogueFile[]>();
		for (const [name, versions] of history) {
			const current = await target(name).catch(() => undefined);
			if (!current) continue;
			const oid = committed.get(name);
			const atHead = (value: string | null) => {
				if (!hasHead) return false;
				if (value === null || !oid) return value === null && !oid;
				const hash = (text: string) => createHash(oid.length === 64 ? "sha256" : "sha1")
					.update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest("hex");
				return hash(value) === oid || value.includes("\r\n") && hash(value.replaceAll("\r\n", "\n")) === oid;
			};
			if (atHead(current.value)) continue;
			let expected = contentId(current.value);
			const segments: { owner: string; delta: Delta; turns: DialogueRecord[] }[] = [];
			for (const { delta, record } of versions) {
				const after = record.reverts?.hunks?.length ? contentId(await remainingText(record, delta)) : delta.after;
				if (after !== expected) break;
				if (after === delta.before) continue;
				const owner = identity(record.key);
				const previous = segments.at(-1);
				if (previous?.owner === owner) {
					previous.delta.before = delta.before;
					previous.turns.push(record);
				} else segments.push({ owner, delta: { ...delta, after }, turns: [record] });
				expected = delta.before;
				if (hasHead && atHead(await content(cacheKey, expected))) break;
			}
			for (const { owner, delta, turns } of segments) {
				if (delta.before === delta.after) continue;
				for (const record of turns) {
					const selected = matched.get(record) ?? [];
					selected.push(delta);
					matched.set(record, selected);
				}
				const files = groups.get(owner) ?? [];
				files.push(await describe(cacheKey, delta));
				groups.set(owner, files);
			}
		}
		const conversations = [...groups].map(([identity, files]) => ({ identity, files, ...counts(files) }));
		const rows = records.reverse().flatMap((record) => {
			const selected = matched.get(record);
			if (!selected || !groups.has(identity(record.key))) return [];
			const files = (record.files ?? []).filter((file) => selected.some((d) => d.path === file.path));
			return [{ ...record, files, ...counts(files) }];
		});
		return { rows, conversations };
	}

	async function remainingText(record: DialogueRecord, delta: Delta, extra?: number) {
		const source = await content(cacheKey, delta.after);
		if (source === null || delta.before === "-" || (!record.reverts?.hunks?.length && extra === undefined)) return source;
		return undoHunks(cacheKey, delta, source, record.reverts?.hunks ?? [], extra);
	}

	return isolated(cacheKey, async () => {
		const state = await loadDialogues();
		const summary = (r: DialogueRecord) => ({
			key: r.key, title: r.title, last: r.last, files: r.files ?? [], additions: r.additions ?? 0, deletions: r.deletions ?? 0,
			reverts: r.reverts ?? {}, status: attributionStatus(r), aggregate: r.aggregate, readOnly: aggregateReadOnly(r, state) || r.imported,
		});
		if (op === "dialogue-list" || op === "dialogue-conversations") {
			const records: DialogueRecord[] = [];
			const project = op === "dialogue-conversations" || text === "uncommitted";
			for (const r of Object.values(state.records)) {
				if ((!path || project || r.key.startsWith(path + ":")) && await canSeeDialogue(r.key)) records.push(r);
			}
			if (project) {
				const { rows, conversations } = await pending(records);
				return { results: rows.filter((r) => !path || r.key.startsWith(path + ":")).map(summary), conversations, pending: [] };
			}
			const shown = path.split(":").length === 2 ? await Promise.all(records.map((r) => aggregateRecord(r, state))) : records;
			return { results: shown.map(summary), pending: [] };
		}
		const revert = op.startsWith("dialogue-revert-");
		if (revert && !write) throw Error("撤回需要项目 Editor 权限");
		const own = Object.hasOwn(state.records, path) && await canSeeDialogue(path) ? state.records[path] : undefined;
		if (!own) {
			if (revert) throw Error("找不到对应的对话记录");
			return op === "dialogue-result" ? null : { kind: "missing" as const };
		}
		const record = revert ? own : await aggregateRecord(own, state);
		if (op === "dialogue-result") return summary(record);
		if (op === "dialogue-info") return { kind: "ready" as const, ...summary(record) };
		if (op === "dialogue-patch" || op === "dialogue-diff") {
			const deltas = text ? record.deltas.filter((delta) => delta.path === text) : record.deltas;
			if (!deltas.length || (!text && op === "dialogue-patch")) {
				if (op === "dialogue-diff" && text) throw Error("该文件不在此对话的更改中");
				return { kind: "missing" as const };
			}
			let cache = patches.get(env);
			if (!cache) patches.set(env, cache = new PatchCache());
			let output = "";
			for (const delta of deltas) output += await cache.read(`${cacheKey}:${delta.before}:${delta.after}:${delta.path}`, () => render(cacheKey, delta));
			return { kind: "ready" as const, output, reverts: record.reverts ?? {} };
		}
		if (!revert) throw Error("不支持的对话操作");
		if (aggregateReadOnly(record, state) || record.imported) throw Error("汇总差异只读，不能撤回");
		if (trackingByProject.get(cacheKey)?.idle === false) throw Error("项目仍有工具正在追踪");
		if (record.active || record.status) throw Error("追踪未完整完成，无法安全撤回");
		const reverts = record.reverts ??= {};
		const all = op === "dialogue-revert-all";
		const hunk = op === "dialogue-revert-hunk";
		if (!all && !hunk && op !== "dialogue-revert-file") throw Error("无效的撤回操作");
		const input: { file?: string; hunk?: number } | null = hunk ? JSON.parse(text) : { file: text };
		const index = hunk ? input?.hunk : undefined;
		if (hunk && !Number.isSafeInteger(index)) throw Error("无效的代码块");
		const selected = record.deltas.filter((d) => all || d.path === input?.file);
		if (!selected.length) throw Error("该文件不在此对话的更改中");
		const actions = [];
		for (const delta of selected) {
			if (reverts.all || reverts.files?.includes(delta.path)) continue;
			if (hunk && (delta.before === "-" || delta.after === "-")) throw Error("只有修改的文件支持按代码块撤回");
			const current = await target(delta.path);
			const value = hunk ? await remainingText(record, delta, index) : await content(cacheKey, delta.before);
			if (value === current.value) continue;
			if (current.value !== await remainingText(record, delta)) throw Error(`当前文件内容已变化，无法安全撤回：${delta.path}`);
			actions.push({ ...current, value });
		}
		for (const action of actions) {
			const result = action.value === null ? await env.remove(action.full, { force: true }, ctx) : await env.writeFile(action.full, action.value, ctx);
			if (!result.ok) throw Error(result.error.message);
		}
		if (all) reverts.all = true;
		else if (hunk) {
			reverts.hunks = [...new Set([...(reverts.hunks ?? []), `${selected[0]!.path}#${index}`])];
			await remember(cacheKey, await remainingText(record, selected[0]!));
		} else reverts.files = [...new Set([...(reverts.files ?? []), text])];
		await save(state);
		return summary(record);
	});
}
