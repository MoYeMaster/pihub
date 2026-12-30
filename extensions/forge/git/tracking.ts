// Attributes Git blob changes to tool calls without guessing ownership across overlapping calls.
import type { ToolEvent } from "./contract.ts";

export type TrackedEvent = { event: ToolEvent; file: string };
type Blob = { mode: string; oid: string };
export type Delta = { path: string; before: Blob; after: Blob };
type Change = Delta & { start: number; end: number };
type Run = { changes: Map<string, Change>; uncertain: Set<string>; incomplete: boolean };
type Call = { owner: string; scope: string; path: string; base?: string; start: number; excluded: Set<string>; ambiguous: boolean };

export class ToolChanges {
	private readonly calls = new Map<string, Call>();
	private readonly runs = new Map<string, Run>();
	private sequence = 0;

	/** No tool or run still owns a snapshot. */
	get idle() { return this.runs.size === 0; }

	has(owner: string, scope: string) {
		return this.runs.has(`${owner}:${scope}`);
	}

	/** A delegation identifies a run but is not itself a worktree mutation. */
	register(owner: string, scope: string) {
		const key = `${owner}:${scope}`;
		if (!this.runs.has(key)) this.runs.set(key, { changes: new Map(), uncertain: new Set(), incomplete: false });
	}

	/** Registers a captured baseline before letting the tool run. */
	begin(owner: string, task: number, scope: string, path: string, base?: string) {
		const id = `${owner}:${task}`;
		if (this.calls.has(id)) return;
		const call: Call = { owner, scope, path, base, start: ++this.sequence, excluded: new Set(), ambiguous: false };
		for (const other of this.calls.values()) {
			if (other.owner === owner && other.scope === scope) continue;
			if (path && other.path) {
				if (path === other.path) call.ambiguous = other.ambiguous = true;
			} else if (path) {
				call.ambiguous = true;
				if (path.startsWith(other.scope)) other.excluded.add(path);
			} else if (other.path) {
				other.ambiguous = true;
				if (other.path.startsWith(scope)) call.excluded.add(other.path);
			} else {
				call.ambiguous = other.ambiguous = true;
			}
		}
		this.calls.set(id, call);
		this.register(owner, scope);
	}

	/** Attributes only the files whose ownership was unambiguous throughout the tool call. */
	async end(owner: string, task: number, capture: (base: string, path: string, checkUnchanged: boolean) => Promise<Delta[]>) {
		const id = `${owner}:${task}`;
		const call = this.calls.get(id);
		if (!call) return;
		this.calls.delete(id);
		const run = this.runs.get(`${owner}:${call.scope}`)!;
		if (call.ambiguous || !call.base) {
			run.incomplete = true;
			return;
		}
		const end = ++this.sequence;
		const previousAtPath = run.changes.get(call.path);
		const checkUnchanged = previousAtPath !== undefined && call.start < previousAtPath.end;
		let deltas: Delta[];
		try {
			deltas = await capture(call.base, call.path, checkUnchanged);
		} catch {
			run.incomplete = true;
			return;
		}
		for (const delta of deltas) {
			if (call.excluded.has(delta.path) || run.uncertain.has(delta.path)) {
				run.incomplete = true;
				continue;
			}
			const previous = run.changes.get(delta.path);
			if (!previous) run.changes.set(delta.path, { ...delta, start: call.start, end });
			else if (call.start < previous.end || sameBlob(previous.after, delta.before)) {
				if (call.start < previous.start) { previous.before = delta.before; previous.start = call.start; }
				previous.after = delta.after;
				previous.end = end;
			} else {
				// The file changed outside this run between calls. A combined undo would erase that change too.
				run.changes.delete(delta.path);
				run.uncertain.add(delta.path);
				run.incomplete = true;
			}
		}
	}

	/** Reads proven changes, optionally closing a run without taking a late snapshot. */
	progress(owner: string, scope: string, phase: "active" | "end") {
		const key = `${owner}:${scope}`;
		const run = this.runs.get(key);
		if (!run) return;
		if (phase === "end") {
			for (const [id, call] of this.calls) {
				if (call.owner !== owner || call.scope !== scope) continue;
				run.incomplete = true;
				this.calls.delete(id);
			}
			this.runs.delete(key);
		}
		return { incomplete: run.incomplete, deltas: [...run.changes.values()].filter((change) => !sameBlob(change.before, change.after)) };
	}
}

/** Compares file versions, including a path absent from both trees. */
export function sameBlob(a: Blob, b: Blob) {
	return a.mode === b.mode && (a.mode === "000000" || a.oid === b.oid);
}

/** Parses Git's NUL-delimited raw records; snapshots disable rename detection. */
export function rawDeltas(raw: string): Delta[] {
	const fields = raw.split("\0");
	const deltas: Delta[] = [];
	for (let i = 0; i + 1 < fields.length; i += 2) {
		const [beforeMode, afterMode, beforeOid, afterOid] = fields[i]!.slice(1).split(" ");
		deltas.push({ path: fields[i + 1]!, before: { mode: beforeMode!, oid: beforeOid! }, after: { mode: afterMode!, oid: afterOid! } });
	}
	return deltas;
}

/** Merge only uniquely connected blob versions. Never bridge unrelated edits or count duplicate copies. */
export function mergeRunDeltas(runs: readonly Delta[][]) {
	const byPath = new Map<string, Delta[]>();
	for (const run of runs) for (const delta of run) {
		let versions = byPath.get(delta.path);
		if (!versions) byPath.set(delta.path, versions = []);
		versions.push(delta);
	}
	const deltas: Delta[] = [];
	let incomplete = false;
	for (const [path, versions] of byPath) {
		if (versions.length === 1) { deltas.push(versions[0]!); continue; }
		// Find the only chain start, regardless of which conversation started first.
		const starts = versions.filter((delta) => !versions.some((other) => other !== delta && sameBlob(other.after, delta.before)));
		if (starts.length !== 1) { incomplete = true; continue; }
		const first = starts[0]!;
		const remaining = new Set(versions);
		remaining.delete(first);
		let last = first;
		while (remaining.size) {
			const next = [...remaining].filter((delta) => sameBlob(delta.before, last.after));
			if (next.length !== 1) break;
			last = next[0]!;
			remaining.delete(last);
		}
		if (remaining.size) { incomplete = true; continue; }
		if (!sameBlob(first.before, last.after)) deltas.push({ path, before: first.before, after: last.after });
	}
	return { deltas, incomplete };
}
