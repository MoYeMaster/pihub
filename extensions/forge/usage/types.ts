// What the server's usage scan answers and the page reads: shared by `stats.ts` (server) and the panel (page).

/** One model call, as recorded in a conversation entry (an assistant message with usage). */
export type Sample = {
	at: number;
	provider: string;
	model: string;
	input: number;
	output: number;
	cache: number;
	usd: number | null;
	/** The provider's response id (empty: none), used to count a repeated record once. */
	id: string;
};

/** One row of a conversation's `pi.usage` ledger: a model (`provider/model`) or a tool. */
export type LedgerRow = {
	provider: string;
	model: string;
	tool: boolean;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	totalTokens: number;
	cost: number;
};

/** A place the usage window can pick: Pi's root ("全局") or a project below it. */
export type PlaceInfo = { id: string; name: string; kind: "root" | "project" };

/** One session's usage as the server read it from the session worker's store (read-only; no worker started). */
export type SessionInfo = {
	id: string;
	name: string;
	/** Its place: the root's id ("全局") or a project's; empty when its parent is neither. */
	place: string;
	samples: Sample[];
	ledger: LedgerRow[];
	/** Whether this answer is what the persistent cache held (its store did not change since it was read). */
	cached: boolean;
	problem?: string;
};

/** What one scan cost on the server, in ms: the workspace tree, the session stores, the cache, and the whole call. */
export type ScanTimings = {
	tree: number;
	read: number;
	cache: number;
	total: number;
	sessionsRead: number;
	sessionsCached: number;
};

/**
 * The answer of `UsageStats.scan` (JSON): every place, every session's usage and timings. `more`: the scan stopped at
 * its time budget before all changed sessions were read; the page calls again to go on (the cache keeps the progress).
 */
export type ScanAnswer = {
	at: number;
	places: PlaceInfo[];
	sessions: SessionInfo[];
	more: boolean;
	timings: ScanTimings;
};
