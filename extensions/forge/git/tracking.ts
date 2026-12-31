// Attributes file changes to tool calls without guessing ownership across overlapping calls.
import type { ToolEvent } from "./contract.ts";

export type TrackedEvent = { event: ToolEvent; file: string; others?: string[] };
export type Delta = { path: string; before: string; after: string };
type Change = Delta & { start: number; end: number };
type Run = { changes: Map<string, Change>; uncertain: Set<string>; incomplete: boolean };
type Call = { owner: string; scope: string; path: string; base?: string; start: number; ambiguous: boolean };

/** Dependency locks are managed by package managers, not part of a dialogue diff. */
export function dependencyLock(path: string) {
	return /(?:^|[\\/])(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/i.test(path);
}

export class ToolChanges {
	private readonly calls = new Map<string, Call>();
	private readonly runs = new Map<string, Run>();
	private sequence = 0;

	/** No tool or run still owns an edit window. */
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
		const id = `${owner}:${task}:${path}`;
		if (this.calls.has(id)) return;
		const call: Call = { owner, scope, path, base, start: ++this.sequence, ambiguous: false };
		for (const other of this.calls.values()) {
			if (other.owner === owner && other.scope === scope) continue;
			if (path === other.path) call.ambiguous = other.ambiguous = true;
		}
		this.calls.set(id, call);
		this.register(owner, scope);
	}

	/** Attributes only the files whose ownership was unambiguous throughout the tool call. */
	async end(owner: string, task: number, capture: (path: string, before: string) => Promise<string>) {
		for (const [id, call] of this.calls) {
			if (!id.startsWith(`${owner}:${task}:`)) continue;
			this.calls.delete(id);
			await this.finish(call, capture);
		}
	}

	private async finish(call: Call, capture: (path: string, before: string) => Promise<string>) {
		const owner = call.owner;
		const run = this.runs.get(`${owner}:${call.scope}`)!;
		if (call.ambiguous || !call.base) {
			run.incomplete = true;
			return;
		}
		const end = ++this.sequence;
		const previousAtPath = run.changes.get(call.path);
		const checkUnchanged = previousAtPath !== undefined && call.start < previousAtPath.end;
		let after: string;
		try { after = await capture(call.path, call.base); } catch { run.incomplete = true; return; }
		if (after === call.base && !checkUnchanged) return;
		const delta = { path: call.path, before: call.base, after };
		if (run.uncertain.has(delta.path)) return;
		const previous = run.changes.get(delta.path);
		if (!previous) run.changes.set(delta.path, { ...delta, start: call.start, end });
		else if (call.start < previous.end || previous.after === delta.before) {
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

	/** Reads proven changes, optionally closing a run without reading the file again. */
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
		return { incomplete: run.incomplete, deltas: [...run.changes.values()].filter((change) => change.before !== change.after) };
	}
}

/** Merge only uniquely connected file versions. Never bridge unrelated edits or count duplicate copies. */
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
		const starts = versions.filter((delta) => !versions.some((other) => other !== delta && other.after === delta.before));
		if (starts.length !== 1) { incomplete = true; continue; }
		const first = starts[0]!;
		const remaining = new Set(versions);
		remaining.delete(first);
		let last = first;
		while (remaining.size) {
			const next = [...remaining].filter((delta) => delta.before === last.after);
			if (next.length !== 1) break;
			last = next[0]!;
			remaining.delete(last);
		}
		if (remaining.size) { incomplete = true; continue; }
		if (first.before !== last.after) deltas.push({ path, before: first.before, after: last.after });
	}
	return { deltas, incomplete };
}
