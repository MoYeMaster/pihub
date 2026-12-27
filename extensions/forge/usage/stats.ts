// Usage statistics read on the server straight from Pi Roam's stores: the workspace tree from the server's store and
// each session's entries and `pi.usage` ledger from its worker's store (read-only; no session worker is started).
// What was read is kept in a cache file and updated incrementally: a store whose files did not change is not read
// again, and a changed store only reads the entries newer than the last one read.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { LedgerRow, PlaceInfo, Sample, ScanAnswer, ScanTimings, SessionInfo } from "./types.ts";

const CACHE_VERSION = 1;
/** How long one scan call may work (ms); past it the answer says `more` and the next call goes on. */
const SCAN_BUDGET_MS = 120;
/** Entries parsed per batch before the budget is checked again. */
const ENTRY_BATCH = 400;
/** SQL prefilter for entries that may hold an assistant usage: JSON is written without spaces. */
const USAGE_HINT = '"usage":{';

type CacheEntry = {
	/** The store files' signature (mtime and size) the samples were read at; empty while a read is unfinished. */
	sig: string;
	/** Whether the store was read up to its end at `sig`. */
	done: boolean;
	/** The highest entry id read so far. */
	maxEntry: number;
	samples: Sample[];
	ledger: LedgerRow[];
	at: number;
};
type CacheFile = { version: number; sessions: Record<string, CacheEntry> };
type Cache = { path: string; file: CacheFile; dirty: boolean };

/** One Pi per server process: its cache file, kept in memory between scans. */
let shared: Cache | undefined;

function round(ms: number) {
	return Math.round(ms * 10) / 10;
}

function cachePathOf(dataDir: string) {
	return join(dataDir, "cache", "forge.usage", "stats-v1.json");
}

function loadCache(dataDir: string): Cache {
	const path = cachePathOf(dataDir);
	if (shared?.path === path) return shared;
	let file: CacheFile = { version: CACHE_VERSION, sessions: {} };
	try {
		const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<CacheFile>;
		if (parsed && parsed.version === CACHE_VERSION && parsed.sessions && typeof parsed.sessions === "object") {
			const sessions: Record<string, CacheEntry> = {};
			for (const [id, raw] of Object.entries(parsed.sessions)) {
				const entry = raw as Partial<CacheEntry> | undefined;
				if (!entry || typeof entry !== "object") continue;
				sessions[id] = {
					sig: typeof entry.sig === "string" ? entry.sig : "",
					done: entry.done === true,
					maxEntry: typeof entry.maxEntry === "number" ? entry.maxEntry : 0,
					samples: Array.isArray(entry.samples) ? entry.samples : [],
					ledger: Array.isArray(entry.ledger) ? entry.ledger : [],
					at: typeof entry.at === "number" ? entry.at : 0,
				};
			}
			file = { version: CACHE_VERSION, sessions };
		}
	} catch {
		// no cache yet (or unreadable): a fresh one
	}
	shared = { path, file, dirty: false };
	return shared;
}

function saveCache(cache: Cache) {
	try {
		mkdirSync(dirname(cache.path), { recursive: true });
		const tmp = `${cache.path}.tmp`;
		writeFileSync(tmp, JSON.stringify(cache.file));
		renameSync(tmp, cache.path);
		cache.dirty = false;
	} catch {
		// keep it in memory
	}
}

/**
 * The store files' signature: a write by the session worker moves the mtime or the size of the db or its WAL. The
 * `-shm` file is left out: SQLite touches it on every open, ours included, while the data stays the same.
 */
function statSig(path: string): string {
	const db = statSync(path, { throwIfNoEntry: false });
	if (!db) return "";
	const wal = statSync(`${path}-wal`, { throwIfNoEntry: false });
	return `${db.mtimeMs}:${db.size}:${wal ? `${wal.mtimeMs}:${wal.size}` : "-"}`;
}

type WsRow = { workspace: string; kind: string; name: string; parent: string | null };
type TreeSession = { id: string; name: string; place: string };

/** The places (Pi's root as "全局", then projects below it, nested ones as "父 / 子") and every session with its place. */
function readTree(dataDir: string): { places: PlaceInfo[]; sessions: TreeSession[] } | undefined {
	let store: DatabaseSync | undefined;
	try {
		store = new DatabaseSync(join(dataDir, "server", "store.sqlite"), { readOnly: true });
		const rows = store
			.prepare(
				`select workspace, kind, name, parent from "pi.things.store:pi.things.workspaces" where archived = 0 order by madeAt`,
			)
			.all() as WsRow[];
		const root = rows.find((r) => r.kind === "pi.things.pi");
		if (!root) return { places: [], sessions: [] };
		const children = new Map<string, WsRow[]>();
		for (const r of rows) {
			const key = r.parent ?? "";
			const list = children.get(key);
			if (list) list.push(r);
			else children.set(key, [r]);
		}
		const places: PlaceInfo[] = [{ id: root.workspace, name: "全局", kind: "root" }];
		const walk = (id: string, prefix: string, depth: number) => {
			if (depth > 8) return;
			for (const r of children.get(id) ?? []) {
				if (r.kind !== "pi.coding.project") continue;
				const name = prefix ? `${prefix} / ${r.name}` : r.name;
				places.push({ id: r.workspace, name, kind: "project" });
				walk(r.workspace, name, depth + 1);
			}
		};
		walk(root.workspace, "", 0);
		const sessions: TreeSession[] = [];
		const seen = new Set<string>();
		const add = (r: WsRow) => {
			if (r.kind !== "pi.sessions.session" || seen.has(r.workspace)) return;
			seen.add(r.workspace);
			sessions.push({ id: r.workspace, name: r.name, place: r.parent ?? "" });
		};
		for (const place of places) for (const r of children.get(place.id) ?? []) add(r);
		// Sessions below a workspace that is neither Pi nor a project still count (under "全部"), with no place of ours.
		for (const r of rows) add(r);
		return { places, sessions };
	} catch {
		return undefined;
	} finally {
		try {
			store?.close();
		} catch {
			// ignore
		}
	}
}

const numberOr0 = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** Adds the samples one entry's record holds: every assistant message that reports usage. */
function collectSamples(record: unknown, out: Sample[]) {
	if (!record || typeof record !== "object") return;
	const model = (record as { model?: unknown }).model;
	if (!Array.isArray(model)) return;
	for (const item of model) {
		if (!item || typeof item !== "object") continue;
		const message = item as {
			role?: unknown;
			usage?: unknown;
			timestamp?: unknown;
			provider?: unknown;
			model?: unknown;
			responseId?: unknown;
		};
		if (message.role !== "assistant" || !message.usage || typeof message.usage !== "object") continue;
		const usage = message.usage as {
			input?: unknown;
			output?: unknown;
			cacheRead?: unknown;
			cacheWrite?: unknown;
			cost?: { total?: unknown };
		};
		const total = typeof usage.cost?.total === "number" ? usage.cost.total : 0;
		out.push({
			at: numberOr0(message.timestamp),
			provider: typeof message.provider === "string" ? message.provider : "",
			model: typeof message.model === "string" ? message.model : "",
			input: numberOr0(usage.input),
			output: numberOr0(usage.output),
			cache: numberOr0(usage.cacheRead) + numberOr0(usage.cacheWrite),
			usd: total > 0 ? total : null,
			id: typeof message.responseId === "string" ? message.responseId : "",
		});
	}
}

type UsageTotals = {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
	totalTokens?: number;
	cost?: { total?: number };
};
type UsageDoc = { models?: Record<string, UsageTotals>; tools?: Record<string, UsageTotals> };

/** The conversation's `pi.usage` documents: each live doc's newest base revision (Pi checkpoints every write). */
function readLedger(db: DatabaseSync): LedgerRow[] {
	const docs = db
		.prepare(
			`select d.namespace as ns, r.content as content from chord_documents d
			 join chord_revisions r on r.document_id = d.id and r.kind = 'base'
			 where d.kind = 'pi.usage' and d.retired_at is null
			 and r.seq = (select max(seq) from chord_revisions b where b.document_id = d.id and b.kind = 'base')`,
		)
		.all() as { ns: string; content: string }[];
	const rows: LedgerRow[] = [];
	const push = (usage: UsageTotals | undefined, provider: string, model: string, tool: boolean) => {
		if (!usage) return;
		const input = numberOr0(usage.input);
		const output = numberOr0(usage.output);
		const cacheRead = numberOr0(usage.cacheRead);
		const cacheWrite = numberOr0(usage.cacheWrite);
		rows.push({
			provider,
			model,
			tool,
			input,
			output,
			cacheRead,
			cacheWrite,
			totalTokens: Math.max(numberOr0(usage.totalTokens), input + output + cacheRead + cacheWrite),
			cost: typeof usage.cost?.total === "number" ? usage.cost.total : 0,
		});
	};
	for (const doc of docs) {
		let value: UsageDoc;
		try {
			value = JSON.parse(doc.content) as UsageDoc;
		} catch {
			continue;
		}
		for (const [key, usage] of Object.entries(value.models ?? {})) {
			const slash = key.indexOf("/");
			push(usage, slash > 0 ? key.slice(0, slash) : "", slash > 0 ? key.slice(slash + 1) : key, false);
		}
		for (const [key, usage] of Object.entries(value.tools ?? {})) push(usage, "工具", key, true);
	}
	return rows;
}

type ReadResult = { entry: CacheEntry; hit: boolean };

/** Reads one session's store from `prev`'s end (`maxEntry`) on; stops at `deadline` with `done: false` to go on later. */
function readSessionStore(path: string, prev: CacheEntry | undefined, sig: string, deadline: number): ReadResult {
	if (prev?.done && prev.sig === sig) return { entry: prev, hit: true };
	let samples = prev?.samples ?? [];
	let maxEntry = prev?.maxEntry ?? 0;
	let ledger = prev?.ledger ?? [];
	let db: DatabaseSync | undefined;
	try {
		db = new DatabaseSync(path, { readOnly: true });
		// A store whose ids went back (a recreated worker store) starts over.
		const row = db.prepare(`select max(id) as m from "pi.harness.durable:entries"`).get() as
			| { m: number | null }
			| undefined;
		if (maxEntry > (row?.m ?? 0)) {
			samples = [];
			maxEntry = 0;
			ledger = [];
		}
		const select = db.prepare(
			`select id, record from "pi.harness.durable:entries" where id > ? and instr(record, '${USAGE_HINT}') > 0 order by id limit ?`,
		);
		let partial = false;
		for (;;) {
			const rows = select.all(maxEntry, ENTRY_BATCH) as { id: number; record: string }[];
			if (rows.length === 0) break;
			for (const item of rows) {
				maxEntry = item.id;
				try {
					collectSamples(JSON.parse(item.record), samples);
				} catch {
					// an entry we cannot read is skipped
				}
			}
			if (rows.length < ENTRY_BATCH) break;
			if (performance.now() > deadline) {
				partial = true;
				break;
			}
		}
		if (!partial) ledger = readLedger(db);
		return {
			entry: { sig: partial ? "" : sig, done: !partial, maxEntry, samples, ledger, at: Date.now() },
			hit: false,
		};
	} finally {
		try {
			db?.close();
		} catch {
			// ignore
		}
	}
}

/** The usage of every session of this Pi, from the persistent cache where its store did not change. */
export function scanUsage(dataDir: string | undefined): ScanAnswer {
	const started = performance.now();
	const timings: ScanTimings = { tree: 0, read: 0, cache: 0, total: 0, sessionsRead: 0, sessionsCached: 0 };
	if (!dataDir) return { at: Date.now(), places: [], sessions: [], more: false, timings };
	const treeStart = performance.now();
	const tree = readTree(dataDir);
	timings.tree = round(performance.now() - treeStart);
	if (!tree) {
		timings.total = round(performance.now() - started);
		return { at: Date.now(), places: [], sessions: [], more: false, timings };
	}
	const cacheStart = performance.now();
	const cache = loadCache(dataDir);
	timings.cache = round(performance.now() - cacheStart);
	// The budget covers reading session stores; one session is always read, so every call makes progress.
	const deadline = performance.now() + SCAN_BUDGET_MS;
	const sessions: SessionInfo[] = [];
	let more = false;
	let dirty = false;
	let ranOut = false;
	let worked = false;
	for (const session of tree.sessions) {
		const prev = cache.file.sessions[session.id];
		const fallback = (problem?: string): SessionInfo => ({
			id: session.id,
			name: session.name,
			place: session.place,
			samples: prev?.samples ?? [],
			ledger: prev?.ledger ?? [],
			cached: prev !== undefined,
			...(problem ? { problem } : {}),
		});
		if (ranOut) {
			sessions.push(fallback());
			continue;
		}
		const storePath = join(dataDir, "workers", session.id, "store.sqlite");
		if (!existsSync(storePath)) {
			// a session whose worker never ran: nothing recorded yet
			sessions.push({
				id: session.id,
				name: session.name,
				place: session.place,
				samples: [],
				ledger: [],
				cached: true,
			});
			continue;
		}
		const sig = statSig(storePath);
		if (prev?.done && prev.sig === sig && sig) {
			timings.sessionsCached++;
			sessions.push(fallback());
			continue;
		}
		if (worked && performance.now() > deadline) {
			ranOut = true;
			more = true;
			sessions.push(fallback());
			continue;
		}
		const readStart = performance.now();
		worked = true;
		try {
			const result = readSessionStore(storePath, prev, sig, deadline);
			timings.read += performance.now() - readStart;
			if (result.hit) {
				timings.sessionsCached++;
				sessions.push(fallback());
			} else {
				timings.sessionsRead++;
				cache.file.sessions[session.id] = result.entry;
				dirty = true;
				sessions.push({
					id: session.id,
					name: session.name,
					place: session.place,
					samples: result.entry.samples,
					ledger: result.entry.ledger,
					cached: false,
				});
				if (!result.entry.done) {
					ranOut = true;
					more = true;
				}
			}
		} catch {
			timings.read += performance.now() - readStart;
			sessions.push(fallback("读取用量失败"));
		}
	}
	// Forget the sessions that are gone (deleted or archived).
	for (const id of Object.keys(cache.file.sessions)) {
		if (!tree.sessions.some((s) => s.id === id)) {
			delete cache.file.sessions[id];
			dirty = true;
		}
	}
	if (dirty) {
		const saveStart = performance.now();
		saveCache(cache);
		timings.cache += performance.now() - saveStart;
	}
	// If the budget was spent on the last changed session, check whether anything is left before saying `more`.
	if (more) {
		const unfinished = tree.sessions.some((s) => {
			const entry = cache.file.sessions[s.id];
			const path = join(dataDir, "workers", s.id, "store.sqlite");
			if (!existsSync(path)) return false;
			const sig = statSig(path);
			return !(entry?.done && entry.sig === sig);
		});
		more = unfinished;
	}
	timings.total = round(performance.now() - started);
	return { at: Date.now(), places: tree.places, sessions, more, timings };
}
