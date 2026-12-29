import { createHash, randomBytes } from "node:crypto";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { Input } from "./contract.ts";
import { rawDeltas, ToolChanges, type Delta, type TrackedEvent } from "./tracking.ts";

class OutputTooLarge extends Error {}
const diffFlags = ["--no-ext-diff", "--no-textconv"];

export type DialogueFile = { path: string; name: string; status: string; additions: number | null; deletions: number | null };
export type DialogueRecord = {
	key: string;
	scope: string;
	base: string;
	created: number;
	title?: string;
	last?: number;
	final?: string;
	files?: DialogueFile[];
	additions?: number;
	deletions?: number;
	reverts?: { all?: boolean; files?: string[]; hunks?: string[] };
};
type DialogueState = { records: Record<string, DialogueRecord> };
const dialogueStates = new Map<string, DialogueState>();
const repairedDialogues = new WeakSet<DialogueState>();
const trackingByRepo = new Map<string, ToolChanges>();
const dialogueQueues = new Map<string, Promise<void>>();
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
	ctx: Context,
	options?: { tracking?: TrackedEvent; canSeeDialogue?: (key: string) => Promise<boolean> },
) {
	const tracking = options?.tracking;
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
	async function run(args: string[], accept: number[] = [0], extraEnv: Record<string, string> = {}) {
		let out = "",
			error = "",
			overflow = false;
		const result = await env.exec(
			[...base, ...args],
			{
				cwd,
				timeout: 45000,
				env: {
					...extraEnv,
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
	const inside = await run(["rev-parse", "--show-toplevel"], [0, 128]);
	if (!inside) {
		if (tracking) return { tracked: false };
		const gitPath = await env.joinPath([root, ".git"], ctx);
		if (!gitPath.ok) throw Error("无法定位 Git 目录");
		const exists = await env.exists(gitPath.value, ctx);
		if (!exists.ok || exists.value) throw Error("无法访问已有 Git 仓库，请确认仓库权限");
		if (write && op === "init") {
			await run(["init"]);
			return { ok: true };
		}
		if (!write && op === "dialogue-list" && text === "uncommitted") return { results: [], pending: [] };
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
	const gitDir = (await run(["rev-parse", "--absolute-git-dir"])).trim();
	const cacheKey = `${env.id}:${gitDir}`;
	if (tracking) {
		const { event, file } = tracking;
		const owner = path;
		const repoPath = file ? prefix + file : "";
		return isolated(cacheKey, async () => {
			let tracker = trackingByRepo.get(cacheKey);
			if (!tracker) trackingByRepo.set(cacheKey, tracker = new ToolChanges());
			if (event.kind === "before") {
				tracker.begin(owner, event.task, prefix, repoPath, event.title, await snapshotTree(repoPath));
			} else if (event.kind === "after") {
				await tracker.end(owner, event.task, async (before, path, checkUnchanged) => {
					if (event.blocked) return [];
					const deltas = rawDeltas(await run(["diff", ...diffFlags, "--raw", "--no-renames", "--no-abbrev", "-z",
						before, await snapshotTree(path), "--", path || scope,
					])).filter((delta) => !path || delta.path === path);
					if (!deltas.length && path && checkUnchanged) {
						// A sibling in this run may have edited the file and then this call restored their shared baseline.
						const tree = await run(["ls-tree", "-z", before, "--", path]);
						const [mode = "000000", , oid = ""] = tree.split("\t", 1)[0]!.split(" ").filter(Boolean);
						const blob = { mode, oid };
						deltas.push({ path, before: blob, after: blob });
					}
					return deltas;
				});
			} else {
				const finished = tracker.finish(owner, prefix);
				if (tracker.idle) trackingByRepo.delete(cacheKey);
				if (!finished?.deltas.length) return { tracked: true };
				const { state, file } = await loadDialogues();
				const previous = state.records[path];
				if (previous?.final) return { tracked: true };
				const base = await trackingTree(finished.deltas, "before");
				const final = await trackingTree(finished.deltas, "after");
				await saveRecord(file, state, { key: path, scope: prefix, base, final, created: Date.now(),
					title: finished.title, last: event.last, ...await dialogueChanges(base, final) });
			}
			return { tracked: true };
		});
	}
	async function loadDialogues(): Promise<{ state: DialogueState; file?: string }> {
		const maybeFile = await env.joinPath([gitDir, "forge-ui-dialogues.json"], ctx);
		const file = maybeFile.ok ? maybeFile.value : undefined;
		let state = dialogueStates.get(cacheKey);
		if (!state) {
			state = { records: {} };
			if (file) {
				try {
					const text = await env.readTextFile(file, ctx);
					if (text.ok) {
						const value = JSON.parse(text.value) as Partial<DialogueState>;
						if (value?.records && typeof value.records === "object" && !Array.isArray(value.records)) state.records = value.records;
					}
				} catch { /* A missing or old tracking record starts empty. */ }
			}
			dialogueStates.set(cacheKey, state);
		}
		return { state, file };
	}
	async function saveDialogues(file: string | undefined, state: DialogueState) {
		if (!file) return;
		const written = await env.writeFile(file, JSON.stringify(state), ctx);
		if (!written.ok) throw Error("无法保存对话更改记录");
	}
	async function saveRecord(file: string | undefined, state: DialogueState, record: DialogueRecord) {
		const records = { ...state.records, [record.key]: record };
		const entries = Object.values(records).sort((a, b) => b.created - a.created);
		for (const old of entries.slice(200)) delete records[old.key];
		await saveDialogues(file, { records });
		state.records = records;
	}
	async function snapshotTree(path = ""): Promise<string> {
		return temporaryTree(head || "--empty", async (extra) => {
			// A new file does not exist in the baseline yet; a plain git add would fail for that path.
			if (!path || await run(["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", path], [0], extra))
				await run(["add", "-A", "--", path || scope], [0], extra);
		});
	}
	async function trackingTree(deltas: Delta[], side: "before" | "after"): Promise<string> {
		return temporaryTree("--empty", async (extra) => {
			let args: string[] = [];
			let size = 0;
			for (const delta of deltas) {
				const blob = delta[side];
				if (blob.mode === "000000") continue;
				const entry = `${blob.mode},${blob.oid},${delta.path}`;
				if (size + entry.length > 8000 && args.length) {
					await run(["update-index", "--add", ...args], [0], extra);
					args = [];
					size = 0;
				}
				args.push("--cacheinfo", entry);
				size += entry.length + 20;
			}
			if (args.length) await run(["update-index", "--add", ...args], [0], extra);
		});
	}
	async function temporaryTree(source: string, populate: (extra: Record<string, string>) => Promise<void>): Promise<string> {
		const made = await env.joinPath([gitDir, `forge-ui-index-${randomBytes(8).toString("hex")}`], ctx);
		if (!made.ok) throw Error("无法创建 Git 快照索引");
		const index = made.value;
		const extra = { GIT_INDEX_FILE: index };
		try {
			await run(["read-tree", source], [0], extra);
			await populate(extra);
			return (await run(["write-tree"], [0], extra)).trim();
		} finally {
			await env.remove(index, { force: true }, ctx);
			await env.remove(index + ".lock", { force: true }, ctx);
		}
	}
	async function dialogueChanges(before: string, after: string, target = scope): Promise<{ files: DialogueFile[]; additions: number; deletions: number }> {
		const counts = await run(["diff", ...diffFlags, "--no-renames", "--numstat", "-z", before, after, "--", target]);
		const statuses = await run(["diff", ...diffFlags, "--no-renames", "--name-status", "-z", before, after, "--", target]);
		const stats = new Map<string, { additions: number | null; deletions: number | null }>();
		for (const row of counts.split("\0")) {
			if (!row) continue;
			const first = row.indexOf("\t"), second = row.indexOf("\t", first + 1);
			if (first < 1 || second < 0) continue;
			const path = row.slice(second + 1);
			const added = row.slice(0, first), removed = row.slice(first + 1, second);
			stats.set(path, { additions: /^\d+$/.test(added) ? Number(added) : null, deletions: /^\d+$/.test(removed) ? Number(removed) : null });
		}
		const parts = statuses.split("\0").filter(Boolean);
		const files: DialogueFile[] = [];
		let additions = 0, deletions = 0;
		for (let i = 0; i + 1 < parts.length; i += 2) {
			const path = parts[i + 1]!;
			if (!files.some((f) => f.path === path)) {
				const stat = stats.get(path) ?? { additions: null, deletions: null };
				files.push({ path, name: prefix && path.startsWith(prefix) ? path.slice(prefix.length) : path, status: parts[i]!, ...stat });
				additions += stat.additions ?? 0; deletions += stat.deletions ?? 0;
			}
		}
		return { files, additions, deletions };
	}
	const dialogueRead = op === "dialogue-result" || op === "dialogue-list" || op === "dialogue-conversations" || op === "dialogue-diff";
	const dialogueRevert = op === "dialogue-revert-all" || op === "dialogue-revert-file" || op === "dialogue-revert-hunk";
	const dialogueWrite = op === "dialogue-baseline" || op === "dialogue-finish" || dialogueRevert;
	if (dialogueRead || dialogueWrite) {
		if (dialogueWrite && !write) throw Error("对话更改追踪需要项目 Editor 权限");
		const key = path;
		if (dialogueWrite && (!key || key.length > 300)) throw Error("对话标识无效");
		return isolated(cacheKey, async () => {
			const { state, file } = await loadDialogues();
			const canSeeDialogue = options?.canSeeDialogue ?? (() => Promise.resolve(true));
			if (!repairedDialogues.has(state)) {
				repairedDialogues.add(state);
				if (await repairLateFinishes(state)) await saveDialogues(file, state);
			}
			async function repairLateFinishes(current: DialogueState) {
				let changed = false;
				const scoped = Object.values(current.records).filter((r) => r.scope === prefix && r.last === undefined);
				const groups = new Map<string, DialogueRecord[]>();
				for (const record of scoped) {
					if (!record.final) continue;
					const identity = record.key.slice(0, record.key.lastIndexOf(":"));
					const group = groups.get(identity);
					if (group) group.push(record);
					else groups.set(identity, [record]);
				}
				for (const group of groups.values()) {
					group.sort((left, right) => left.created - right.created);
					for (let index = 0; index + 1 < group.length; index++) {
						const record = group[index]!, next = group[index + 1]!;
						if (!record.final || record.final === next.base) continue;
						const future = scoped.some((other) => other.created > record.created &&
							(other.base === record.final || other.final === record.final));
						if (!future) continue;
						record.final = next.base;
						Object.assign(record, await dialogueChanges(record.base, record.final));
						changed = true;
					}
				}
				return changed;
			}
			const summary = (r: DialogueRecord) => ({
				key: r.key, ...(r.title ? { title: r.title } : {}), ...(r.last === undefined ? {} : { last: r.last }),
				files: r.files, additions: r.additions, deletions: r.deletions, reverts: r.reverts ?? {},
			});
			async function restoreFile(record: DialogueRecord, item: DialogueFile) {
				if (item.status === "A") {
					const target = await env.joinPath([gitRoot, item.path], ctx);
					if (!target.ok) throw Error(`无法定位文件：${item.name}`);
					const removed = await env.remove(target.value, { force: true }, ctx);
					if (!removed.ok) throw Error(`无法撤回新增文件：${item.name}`);
					return;
				}
				await run(["restore", `--source=${record.base}`, "--worktree", "--", item.path]);
			}
			async function revertHunk(record: DialogueRecord, item: DialogueFile, index: number, id: string) {
				if (item.status !== "M") throw Error("只有修改的文件支持按代码块撤回");
				const patch = await run(["diff", ...diffFlags, "--no-color", "--no-renames", record.base, record.final!, "--", item.path]);
				const lines = patch.replace(/\r\n?/g, "\n").split("\n");
				const first = lines.findIndex((line) => line.startsWith("@@ "));
				if (first < 0) throw Error("这个文件没有可撤回的代码块");
				const header = lines.slice(0, first);
				const chunks: string[][] = [];
				for (const line of lines.slice(first)) {
					if (line.startsWith("@@ ")) chunks.push([line]);
					else if (chunks.length) chunks[chunks.length - 1]!.push(line);
				}
				const selected = chunks[index];
				if (!selected) throw Error("找不到要撤回的代码块");
				const made = await env.joinPath([gitDir, `forge-ui-revert-${randomBytes(8).toString("hex")}.patch`], ctx);
				if (!made.ok) throw Error("无法创建撤回补丁");
				const patchFile = made.value;
				const written = await env.writeFile(patchFile, [...header, ...selected].join("\n").replace(/\n+$/, "") + "\n", ctx);
				if (!written.ok) throw Error("无法写入撤回补丁");
				try {
					try {
						await run(["apply", "--reverse", "--check", "--ignore-whitespace", patchFile]);
					} catch {
						throw Error("该代码块附近的当前文件内容已变化，无法安全撤回");
					}
					await run(["apply", "--reverse", "--ignore-whitespace", patchFile]);
				} finally {
					await env.remove(patchFile, { force: true }, ctx);
				}
				record.reverts ??= {};
				record.reverts.hunks = [...new Set([...(record.reverts.hunks ?? []), id])];
			}
			if (op === "dialogue-list") {
				const uncommitted = text === "uncommitted";
				const dirty = uncommitted ? new Set(changes(await run([
					"status", "--porcelain=v1", "--no-renames", "-uall", "-z", "--", scope,
				])).map(({ file }) => file)) : undefined;
				const records = [];
				for (const record of Object.values(state.records)) {
					if (record.scope !== prefix || (key && !record.key.startsWith(key + ":")) || !await canSeeDialogue(record.key)) continue;
					if (!dirty) { records.push(record); continue; }
					if (!record.final || record.reverts?.all) continue;
					let files = (record.files ?? []).filter((file) => dirty.has(file.path) && !record.reverts?.files?.includes(file.path));
					if (files.length && head) {
						// A file can be dirty again even though this turn's version was already committed.
						const uncommittedFiles = [];
						for (const file of files) {
							if (await run(["diff", ...diffFlags, "--no-renames", "--name-only", "-z", head, record.final, "--", file.path]))
								uncommittedFiles.push(file);
						}
						files = uncommittedFiles;
					}
					if (files.length) records.push({ ...record, files });
				}
				return {
					results: records.filter((r) => r.final !== undefined).map(summary),
					pending: records.filter((r) => r.final === undefined).map((r) => r.key),
				};
			}
			if (op === "dialogue-conversations") {
				const status = await run(["status", "--porcelain=v1", "--no-renames", "-uall", "-z", "--", scope]);
				const dirty = new Set(changes(status).map((file) => file.file));
				const groups = new Map<string, Map<string, { turn: number; base: string; final: string; file: DialogueFile }[]>>();
				for (const record of Object.values(state.records)) {
					if (record.scope !== prefix || !record.final || record.reverts?.all || !await canSeeDialogue(record.key)) continue;
					const cut = record.key.lastIndexOf(":");
					const identity = record.key.slice(0, cut);
					const turn = Number(record.key.slice(cut + 1));
					for (const file of record.files ?? []) {
						if (!dirty.has(file.path) || record.reverts?.files?.includes(file.path)) continue;
						let paths = groups.get(identity);
						if (!paths) groups.set(identity, paths = new Map());
						let history = paths.get(file.path);
						if (!history) paths.set(file.path, history = []);
						history.push({ turn, base: record.base, final: record.final, file });
					}
				}
				const conversations = [];
				for (const [identity, paths] of groups) {
					const files: DialogueFile[] = [];
					for (const [path, history] of paths) {
						history.sort((a, b) => a.turn - b.turn);
						let first = history[0]!, last = first;
						for (const next of history.slice(1)) {
							// Only join consecutive versions of this file. A gap can contain another session's entire edit.
							const bridge = last.final === next.base || !(await run([
								"diff", ...diffFlags, "--name-only", "-z", last.final, next.base, "--", path,
							]));
							if (!bridge) { files.push(...await segment()); first = next; }
							last = next;
						}
						files.push(...await segment());
						async function segment() {
							return first === last ? [first.file] : (await dialogueChanges(first.base, last.final, path)).files;
						}
					}
					conversations.push({ identity, files,
						additions: files.reduce((sum, file) => sum + (file.additions ?? 0), 0),
						deletions: files.reduce((sum, file) => sum + (file.deletions ?? 0), 0) });
				}
				return { conversations };
			}
			if (op === "dialogue-result") {
				const record = state.records[key];
				return record?.scope === prefix && record.final && await canSeeDialogue(key) ? summary(record) : null;
			}
			if (!await canSeeDialogue(key)) throw Error("找不到这段对话的更改快照");
			if (op === "dialogue-baseline") {
				let record = state.records[key];
				if (!record) {
					const title = text.trim().slice(0, 500);
					record = { key, scope: prefix, base: await snapshotTree(), created: Date.now(), ...(title ? { title } : {}) };
					await saveRecord(file, state, record);
				}
				return { tracked: record.scope === prefix };
			}
			if (op === "dialogue-finish") {
				const record = state.records[key];
				if (!record || record.scope !== prefix) return null;
				if (!record.final) {
					const identity = key.slice(0, key.lastIndexOf(":"));
					const next = Object.values(state.records)
						.filter((other) => other !== record && other.last === undefined && other.scope === prefix && other.created > record.created &&
							other.key.slice(0, other.key.lastIndexOf(":")) === identity)
						.sort((left, right) => left.created - right.created)[0];
					record.final = next?.base ?? await snapshotTree();
					Object.assign(record, await dialogueChanges(record.base, record.final));
					await saveDialogues(file, state);
				}
				return summary(record);
			}
			const record = state.records[key];
			if (!record || record.scope !== prefix || !record.final) throw Error("找不到这段对话的更改快照");
			if (dialogueRevert) {
				const reverts = record.reverts ??= {};
				if (!reverts.all) {
					if (op === "dialogue-revert-all") {
						for (const item of record.files ?? []) await restoreFile(record, item);
						reverts.all = true;
					} else if (op === "dialogue-revert-file") {
						const item = record.files?.find((file) => file.path === text);
						if (!item) throw Error("该文件不在此对话的更改中");
						if (!reverts.files?.includes(item.path)) {
							await restoreFile(record, item);
							reverts.files = [...new Set([...(reverts.files ?? []), item.path])];
						}
					} else {
						let request: { file?: string; hunk?: number };
						try { request = JSON.parse(text); } catch { throw Error("撤回请求无效"); }
						const item = record.files?.find((file) => file.path === request.file);
						if (!item) throw Error("该文件不在此对话的更改中");
						const index = Number(request.hunk);
						if (!Number.isInteger(index) || index < 0) throw Error("撤回请求无效");
						const id = `${item.path}#${index}`;
						if (!reverts.files?.includes(item.path) && !reverts.hunks?.includes(id))
							await revertHunk(record, item, index, id);
					}
					await saveDialogues(file, state);
				}
				return summary(record);
			}
			if (text && !record.files?.some((item) => item.path === text)) throw Error("该文件不在此对话的更改中");
			return { output: await run(["diff", ...diffFlags, "--no-color", "--no-renames", record.base, record.final, "--", text || scope]), reverts: record.reverts ?? {} };
		});
	}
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
