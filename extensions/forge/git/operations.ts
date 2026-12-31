import { createHash, randomBytes } from "node:crypto";
import { BACKGROUND_CONTEXT, type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { Input } from "./contract.ts";
import { PatchCache } from "./patch-cache.ts";
import { mergeRunDeltas, rawDeltas, sameBlob, ToolChanges, type Delta, type TrackedEvent } from "./tracking.ts";

class OutputTooLarge extends Error {}
const diffFlags = ["--no-ext-diff", "--no-textconv"];

function missingObject(error: unknown): boolean {
	return error instanceof Error && /bad object|bad tree object|unable to read (?:tree|[0-9a-f]{40,64})|not a valid object/i.test(error.message);
}

export type DialogueFile = { path: string; name: string; status: string; additions: number | null; deletions: number | null };
export type AttributionStatus = "tracking" | "interrupted" | "uncertain";

export type DialogueRecord = {
	key: string;
	scope: string;
	base: string;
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
	final?: string;
	files?: DialogueFile[];
	additions?: number;
	deletions?: number;
	reverts?: { all?: boolean; files?: string[]; hunks?: string[] };
};
type DialogueState = { records: Record<string, DialogueRecord> };
const legacyBaselines = new Map<string, Set<string>>();
const trackingByRepo = new Map<string, ToolChanges>();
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
	options?: { tracking?: TrackedEvent; canSeeDialogue?: (key: string) => Promise<boolean> },
) {
	const tracking = options?.tracking;
	const patchRead = op === "dialogue-patch" || op === "dialogue-info";
	const ctx = patchRead ? withAbortSignal(AbortSignal.timeout(20_000), context) : context;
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
	async function run(args: string[], accept: number[] = [0], extraEnv: Record<string, string> = {}, commandContext = ctx) {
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
			commandContext,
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
		if (!write && op === "dialogue-list") return { kind: "missing" as const, results: [], pending: [] };
		if (!write && patchRead) return { kind: "missing" as const };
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
	const drivers = patchRead ? "" : await run(["config", "--name-only", "--get-regexp", "^filter\\."], [0, 1]);
	for (const line of new Set(drivers.trim().split("\n"))) {
		const driver = /^filter\.(.+)\.[^.]+$/.exec(line)?.[1];
		if (driver)
			for (const field of ["clean", "smudge", "process", "required"])
				base.push("-c", "filter." + driver + "." + field + "=" + (field === "required" ? "false" : ""));
	}
	const head = patchRead ? "" : (await run(["rev-parse", "--verify", "--quiet", "HEAD"], [0, 1])).trim();
	const gitDir = (await run(["rev-parse", "--absolute-git-dir"])).trim();
	const cacheKey = `${env.id}:${gitDir}`;
	if (patchRead) {
		if (options?.canSeeDialogue && !await options.canSeeDialogue(path)) return { kind: "missing" as const };
		const record = await isolated(cacheKey, async () => {
			const { state } = await loadDialogues();
			const own = state.records[path];
			return own?.scope === prefix ? aggregateRecord(own, state) : undefined;
		});
		if (!record || record.scope !== prefix) return { kind: "missing" as const };
		const status = attributionStatus(record);
		if (!record.final && (op !== "dialogue-info" || (!status && !record.delegation && !record.parent && !record.aggregate))) return { kind: "missing" as const };
		const files = record.files ?? [];
		if (op === "dialogue-info") return { kind: "ready" as const, files, status, reverts: record.reverts ?? {}, ...(record.aggregate ? { aggregate: true, readOnly: true } : {}) };
		if (!record.final || !files.some((file) => file.path === text)) return { kind: "missing" as const };
		const { base, final } = record;
		let cache = patches.get(env);
		if (!cache) patches.set(env, cache = new PatchCache());
		try {
			const output = await cache.read(JSON.stringify([gitDir, base, final, text]), () =>
				run(["diff", ...diffFlags, "--no-color", "--no-renames", base, final, "--", text], [0], {},
					// One page closing must not cancel a patch another page is waiting for.
					withAbortSignal(AbortSignal.timeout(18_000), BACKGROUND_CONTEXT)));
			return { kind: "ready" as const, output, reverts: record.reverts ?? {} };
		} catch (error) {
			if (!ctx.abortSignal?.aborted && missingObject(error))
				return { kind: "missing" as const };
			throw error;
		}
	}
	if (tracking) {
		const { event, file: trackedFile } = tracking;
		const repoPath = trackedFile ? prefix + trackedFile : "";
		return isolated(cacheKey, async () => {
			let tracker = trackingByRepo.get(cacheKey);
			const { state, file } = await loadDialogues();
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
				if (recovered) await saveDialogues(file, state);
			}
			const previous = state.records[path];
			if (previous && (previous.scope !== prefix || !previous.active)) return { tracked: false };
			if (previous && (!tracker?.has(path, prefix) || previous.worker !== event.worker)) {
				// A worker or server replaced the one with the baseline. Keep its last proven checkpoint.
				tracker?.progress(path, prefix, "end");
				if (tracker?.idle) trackingByRepo.delete(cacheKey);
				const { active: _active, ...checkpoint } = previous;
				await saveRecord(file, state, { ...checkpoint, status: "interrupted" });
				return { tracked: false, changed: true };
			}
			if (event.kind === "before") {
				if (!tracker) trackingByRepo.set(cacheKey, tracker = new ToolChanges());
				if (event.delegation) tracker.register(path, prefix);
				else {
					const baseline = await snapshotTree(repoPath).catch(() => undefined);
					tracker.begin(path, event.task, prefix, repoPath, baseline);
				}
				const parent = previous?.parent ?? (event.source && parentRun(state, path, event.source));
				if (!previous) await saveRecord(file, state, {
					key: path, scope: prefix, base: "", created: Date.now(), title: event.title,
					active: true, ...(event.worker ? { worker: event.worker } : {}),
					...(parent ? { parent } : {}), ...(event.delegation ? { delegation: true } : {}),
					...(event.source?.mixed ? { mixedSource: true } : {}), ...(event.subagent ? { subagent: true } : {}),
				});
				else if ((event.delegation && !previous.delegation) || (event.source?.mixed && !previous.mixedSource) || (event.subagent && !previous.subagent))
					await saveRecord(file, state, { ...previous,
						...(event.delegation ? { delegation: true } : {}), ...(event.source?.mixed ? { mixedSource: true } : {}),
						...(event.subagent ? { subagent: true } : {}) });
				return { tracked: true };
			}
			if (!tracker) return { tracked: false };
			if (event.kind === "after") {
				await tracker.end(path, event.task, async (before, filePath, checkUnchanged) => {
					if (event.blocked) return [];
					const deltas = rawDeltas(await run(["diff", ...diffFlags, "--raw", "--no-renames", "--no-abbrev", "-z",
						before, await snapshotTree(filePath), "--", filePath || scope,
					])).filter((delta) => !filePath || delta.path === filePath);
					if (!deltas.length && filePath && checkUnchanged) {
						// A sibling in this run can restore the shared baseline without producing a raw diff.
						const tree = await run(["ls-tree", "-z", before, "--", filePath]);
						const [mode = "000000", , oid = ""] = tree.split("\t", 1)[0]!.split(" ").filter(Boolean);
						const blob = { mode, oid };
						deltas.push({ path: filePath, before: blob, after: blob });
					}
					return deltas;
				});
			}
			const progress = tracker.progress(path, prefix, event.kind === "end" ? "end" : "active");
			if (tracker.idle) trackingByRepo.delete(cacheKey);
			if (!progress || !previous) return { tracked: false };
			const status = event.kind === "end" && event.interrupted ? "interrupted" : progress.incomplete ? "uncertain" : undefined;
			const { active: _active, final: _final, status: _status, files: _files, additions: _additions, deletions: _deletions, ...identity } = previous;
			const record: DialogueRecord = {
				...identity, base: "",
				...(status === undefined ? {} : { status }),
				...(event.kind === "end" ? { last: event.last } : { active: true }),
			};
			if (event.kind === "end" && !status && !progress.deltas.length && !record.delegation && !record.parent) {
				delete state.records[path];
				await saveDialogues(file, state);
				await releaseSnapshots(previous);
				return { tracked: true, changed: true };
			}
			if (progress.deltas.length) {
				try {
					const base = await trackingTree(progress.deltas, "before");
					const final = await trackingTree(progress.deltas, "after");
					Object.assign(record, { base, final, ...await dialogueChanges(base, final) });
				} catch {
					// This checkpoint cannot replace the last one proved by a completed snapshot.
					await saveRecord(file, state, { ...previous, status: "uncertain", ...(event.kind === "end" ? { active: undefined, last: event.last } : {}) });
					return { tracked: false, changed: event.kind === "end" };
				}
			}
			await saveRecord(file, state, record);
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
		let missing = false;
		const runs: Delta[][] = [];
		for (const child of descendants) {
			if (!child.final) continue;
			try {
				runs.push(rawDeltas(await run(["diff", ...diffFlags, "--raw", "--no-renames", "--no-abbrev", "-z",
					child.base, child.final, "--", scope])));
			} catch (error) {
				if (!missingObject(error)) throw error;
				missing = true;
			}
		}
		const merged = mergeRunDeltas(runs);
		const statuses = descendants.map(attributionStatus);
		const status = statuses.includes("tracking") ? "tracking" : statuses.includes("interrupted") ? "interrupted"
			: merged.incomplete || mixed || missing || statuses.includes("uncertain") ? "uncertain" : undefined;
		const { active: _active, final: _final, files: _files, additions: _additions, deletions: _deletions, reverts: _reverts, status: _status, ...identity } = record;
		const projection: DialogueRecord = { ...identity, base: "", aggregate: true, ...(status ? { status } : {}) };
		if (merged.deltas.length) {
			const before = await trackingTree(merged.deltas, "before");
			const after = await trackingTree(merged.deltas, "after");
			Object.assign(projection, { base: before, final: after, ...await dialogueChanges(before, after) });
		}
		return projection;
	}

	function attributionStatus(record: DialogueRecord): AttributionStatus | undefined {
		if (!record.active) return record.status;
		return trackingByRepo.get(cacheKey)?.has(record.key, record.scope)
			? "tracking" : "interrupted";
	}

	async function loadDialogues(): Promise<{ state: DialogueState; file: string }> {
		const maybeFile = await env.joinPath([gitDir, "forge-ui-dialogues.json"], ctx);
		if (!maybeFile.ok) throw Error("无法定位对话更改记录");
		const file = maybeFile.value;
		const text = await env.readTextFile(file, ctx);
		if (!text.ok && text.error.code !== "not_found") throw Error("无法读取对话更改记录");
		if (!text.ok) return { state: { records: {} }, file };
		const value = JSON.parse(text.value) as Partial<DialogueState>;
		if (!value?.records || typeof value.records !== "object" || Array.isArray(value.records))
			throw Error("对话更改记录格式无效");
		return { state: { records: value.records }, file };
	}

	function snapshotRef(record: DialogueRecord) {
		return `refs/forge/dialogues/${createHash("sha256").update(gitDir).update("\0").update(record.key).digest("hex")}`;
	}
	function snapshotObjects(record: DialogueRecord) {
		return new Set([record.base, record.final].filter((oid): oid is string => !!oid));
	}
	async function pinRecord(record: DialogueRecord) {
		const ref = snapshotRef(record);
		// A crash before the metadata rename must leave the previous checkpoint's objects reachable.
		for (const oid of snapshotObjects(record)) await run(["update-ref", "--no-deref", `${ref}/trees/${oid}`, oid]);
	}
	async function releaseSnapshots(record: DialogueRecord, keep?: DialogueRecord) {
		const ref = snapshotRef(record);
		const kept = keep ? snapshotObjects(keep) : new Set<string>();
		for (const oid of snapshotObjects(record)) {
			if (!kept.has(oid)) await run(["update-ref", "--no-deref", "-d", `${ref}/trees/${oid}`]);
		}
		await run(["update-ref", "--no-deref", "-d", `${ref}/base`]);
		await run(["update-ref", "--no-deref", "-d", `${ref}/final`]);
	}
	async function saveDialogues(file: string, state: DialogueState) {
		const temporary = `${file}.${randomBytes(8).toString("hex")}.tmp`;
		try {
			const written = await env.writeFile(temporary, JSON.stringify(state), ctx);
			if (!written.ok) throw Error("无法保存对话更改记录");
			const renamed = await env.renameFile(temporary, file, ctx);
			if (!renamed.ok) throw Error("无法替换对话更改记录");
		} finally {
			await env.remove(temporary, { force: true }, withAbortSignal(AbortSignal.timeout(3_000), BACKGROUND_CONTEXT));
		}
	}
	async function saveRecord(file: string, state: DialogueState, record: DialogueRecord) {
		const records = { ...state.records, [record.key]: record };
		const evicted = Object.values(records).filter((entry) => !entry.active || !trackingByRepo.get(cacheKey)?.has(entry.key, entry.scope))
			.sort((a, b) => b.created - a.created).slice(200);
		for (const old of evicted) delete records[old.key];
		const previous = state.records[record.key];
		await pinRecord(record);
		await saveDialogues(file, { records });
		state.records = records;
		if (previous?.base || previous?.final) await releaseSnapshots(previous, record);
		for (const old of evicted) await releaseSnapshots(old);
	}
	async function snapshotTree(path = ""): Promise<string> {
		if (!path) return temporaryTree((await run(["rev-parse", "--verify", "--quiet", "HEAD"], [0, 1])).trim() || "--empty", async (extra) => {
			await run(["add", "-A", "--", scope], [0], extra);
		});
		// A file tool needs no copy of HEAD. Read tracked/ignored status from Git, but add only to a scratch index.
		const target = await env.joinPath([gitRoot, path], ctx);
		if (!target.ok) throw Error("无法定位 Git 快照文件");
		const exists = await env.exists(target.value, ctx);
		if (!exists.ok) throw Error("无法读取 Git 快照文件状态");
		return temporaryTree("--empty", async (extra) => {
			if (exists.value && await run(["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", path]))
				await run(["add", "-f", "--", path], [0], extra);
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
			const cleanup = withAbortSignal(AbortSignal.timeout(3_000), BACKGROUND_CONTEXT);
			await Promise.all([env.remove(index, { force: true }, cleanup), env.remove(index + ".lock", { force: true }, cleanup)]);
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
			async function uncommittedRecords(records: readonly DialogueRecord[]) {
				const status = await run(["status", "--porcelain=v1", "--no-renames", "-uall", "-z", "--", scope]);
				const dirty = new Set(changes(status).map(({ file }) => file));
				const candidates = records.flatMap((record) => {
					if (!record.final || record.reverts?.all) return [];
					const files = (record.files ?? []).filter((file) => dirty.has(file.path) && !record.reverts?.files?.includes(file.path));
					return files.length ? [{ record, final: record.final, files }] : [];
				});
				if (!candidates.length) return { records: [], unattributed: dirty.size };
				const committed = head || await temporaryTree("--empty", async () => {});
				const deltas = async (before: string, after: string) => rawDeltas(await run([
					"diff", ...diffFlags, "--raw", "--no-renames", "--no-abbrev", "-z", before, after, "--", scope,
				]));
				const remaining = new Map((await deltas(committed, await snapshotTree())).map((delta) => [delta.path, delta]));
				const matchedRecords = new Map<string, DialogueRecord>();
				// Walk exact file versions back from the worktree, stopping at HEAD rather than reviving older edits.
				for (const { record, final, files } of candidates.reverse().sort((a, b) => b.record.created - a.record.created)) {
					if (!remaining.size) break;
					if (!files.some((file) => remaining.has(file.path))) continue;
					const byPath = new Map(files.map((file) => [file.path, file]));
					const matched: DialogueFile[] = [];
					const recorded = await deltas(record.base, final).catch((error: unknown) => {
						if (missingObject(error)) return [];
						throw error;
					});
					for (const delta of recorded) {
						const current = remaining.get(delta.path);
						const file = byPath.get(delta.path);
						if (!current || !file || !sameBlob(current.after, delta.after)) continue;
						matched.push(file);
						if (sameBlob(current.before, delta.before)) remaining.delete(delta.path);
						else current.after = delta.before;
					}
					if (matched.length) matchedRecords.set(record.key, { ...record, files: matched,
						additions: matched.reduce((sum, file) => sum + (file.additions ?? 0), 0),
						deletions: matched.reduce((sum, file) => sum + (file.deletions ?? 0), 0),
					});
				}
				return { records: records.flatMap(({ key }) => {
					const matched = matchedRecords.get(key);
					return matched ? [matched] : [];
				}), unattributed: remaining.size };
			}
			const summary = (r: DialogueRecord) => ({
				key: r.key, ...(r.title ? { title: r.title } : {}), ...(r.last === undefined ? {} : { last: r.last }),
				files: r.files ?? [], additions: r.additions ?? 0, deletions: r.deletions ?? 0,
				reverts: r.reverts ?? {}, status: attributionStatus(r), ...(r.aggregate ? { aggregate: true } : {}),
				...(aggregateReadOnly(r, state) ? { readOnly: true } : {}),
			});
			async function canRestoreFile(record: DialogueRecord, item: DialogueFile) {
				const current = await snapshotTree(item.path);
				const differs = async (tree: string) => (await run([
					"diff", ...diffFlags, "--name-only", "-z", tree, current, "--", item.path,
				])).length > 0;
				if (!await differs(record.base)) return false;
				if (await differs(record.final!)) throw Error(`当前文件内容已变化，无法安全撤回：${item.name}`);
				return true;
			}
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
			async function visibleRecords(filter: string) {
				const visible: DialogueRecord[] = [];
				for (const record of Object.values(state.records)) {
					if (record.scope === prefix && (!filter || record.key.startsWith(filter + ":")) && await canSeeDialogue(record.key)) visible.push(record);
				}
				return visible;
			}
			if (op === "dialogue-list") {
				if (text === "uncommitted") {
					const { records, unattributed } = await uncommittedRecords(await visibleRecords(""));
					return { results: records.filter((record) => !key || record.key.startsWith(key + ":")).map(summary), pending: [], unattributed };
				}
				const raw = await visibleRecords(key);
				// Only the exact per-conversation view summarizes descendants. Project-wide ownership remains unique.
				const records = key && key.split(":").length === 2 ? await Promise.all(raw.map((record) => aggregateRecord(record, state))) : raw;
				return {
					results: records.filter((r) => r.final !== undefined || attributionStatus(r) !== undefined || !!key && !!(r.delegation || r.parent)).map(summary),
					pending: records.filter((r) => r.final === undefined && !attributionStatus(r) && !r.delegation && !r.parent).map((r) => r.key),
				};
			}
			if (op === "dialogue-conversations") {
				const groups = new Map<string, Map<string, { turn: number; base: string; final: string; file: DialogueFile }[]>>();
				for (const record of (await uncommittedRecords(await visibleRecords(""))).records) {
					if (!record.final) continue;
					const cut = record.key.lastIndexOf(":");
					const identity = record.key.slice(0, cut);
					const turn = Number(record.key.slice(cut + 1));
					for (const file of record.files ?? []) {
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
				const own = state.records[key];
				if (own?.scope !== prefix || !await canSeeDialogue(key)) return null;
				const record = await aggregateRecord(own, state);
				return record.final || attributionStatus(record) || record.delegation || record.parent ? summary(record) : null;
			}
			if (!await canSeeDialogue(key)) throw Error("找不到这段对话的更改快照");
			if (op === "dialogue-baseline") {
				let record = state.records[key];
				if (!record) {
					const title = text.trim().slice(0, 500);
					record = { key, scope: prefix, base: await snapshotTree(), created: Date.now(), ...(title ? { title } : {}) };
					await saveRecord(file, state, record);
					let started = legacyBaselines.get(cacheKey);
					if (!started) legacyBaselines.set(cacheKey, started = new Set());
					started.add(key);
				}
				return { tracked: record.scope === prefix };
			}
			if (op === "dialogue-finish") {
				const record = state.records[key];
				if (!record || record.scope !== prefix) return null;
				if (!record.final) {
					const started = legacyBaselines.get(cacheKey);
					if (!started?.has(key)) return null;
					const final = await snapshotTree();
					Object.assign(record, { final, ...await dialogueChanges(record.base, final) });
					await saveRecord(file, state, record);
					started.delete(key);
					if (!started.size) legacyBaselines.delete(cacheKey);
				}
				return summary(record);
			}
			const own = state.records[key];
			if (!own || own.scope !== prefix) throw Error("找不到这段对话的更改快照");
			if (dialogueRevert && aggregateReadOnly(own, state))
				throw Error("汇总差异只读，请在实际产生更改的子对话中撤回");
			const record = dialogueRevert ? own : await aggregateRecord(own, state);
			if (!record.final) throw Error("找不到这段对话的更改快照");
			if (dialogueRevert) {
				if (trackingByRepo.get(cacheKey)?.idle === false) throw Error("项目仍有工具正在追踪，请等待其结束后撤回");
				if (record.active || record.status) throw Error("追踪未完整完成，无法安全撤回");
				const reverts = record.reverts ??= {};
				if (!reverts.all) {
					if (op === "dialogue-revert-all") {
						const eligible = [];
						for (const item of record.files ?? []) if (await canRestoreFile(record, item)) eligible.push(item);
						for (const item of eligible) await restoreFile(record, item);
						reverts.all = true;
					} else if (op === "dialogue-revert-file") {
						const item = record.files?.find((file) => file.path === text);
						if (!item) throw Error("该文件不在此对话的更改中");
						if (!reverts.files?.includes(item.path)) {
							if (await canRestoreFile(record, item)) await restoreFile(record, item);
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
