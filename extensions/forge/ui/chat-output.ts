import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";

const thousands = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3, useGrouping: false });
const millions = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, useGrouping: false });

export function formatChatTokens(tokens: number): string {
  return tokens >= 1_000_000 ? `${millions.format(tokens / 1_000_000)}M` : `${thousands.format(tokens / 1_000)}k`;
}

/** What the model calls that led to one finished reply spent: full tokens (prompt with cache, and output). */
export type ReplyOutput = {
  tokens: number;
  input: number;
  output: number;
  cache: number;
  calls: number;
  measured: number;
};

type Counter = ReplyOutput;

const assistants = (entry: EntryRecord) => (entry.model ?? []).filter((message) => message.role === "assistant");

function add(counter: Counter, usage: unknown) {
  if (!usage || typeof usage !== "object") return;
  const u = usage as {
    input?: unknown; output?: unknown; cacheRead?: unknown; cacheWrite?: unknown; totalTokens?: unknown;
  };
  const output = typeof u.output === "number" && Number.isFinite(u.output) ? u.output : undefined;
  const input = (typeof u.input === "number" ? u.input : 0) + (typeof u.cacheRead === "number" ? u.cacheRead : 0) + (typeof u.cacheWrite === "number" ? u.cacheWrite : 0);
  const cache = (typeof u.cacheRead === "number" ? u.cacheRead : 0) + (typeof u.cacheWrite === "number" ? u.cacheWrite : 0);
  const reported = typeof u.totalTokens === "number" && Number.isFinite(u.totalTokens) ? u.totalTokens : 0;
  const total = Math.max(reported, input + (output ?? 0));
  counter.input += input;
  counter.output += output ?? 0;
  counter.cache += cache;
  counter.tokens += total;
  if (output !== undefined) counter.measured++;
}

/** Sum every model call that led to the finished reply `id`, including calls that only thought or issued tools. */
export function replyOutput(entries: readonly EntryRecord[], id: EntryRecord["id"], hasEarlier: boolean): ReplyOutput | undefined {
  const end = entries.findIndex((entry) => entry.id === id);
  const final = entries[end];
  if (!final || assistants(final).length === 0) return undefined;
  const usage: Counter = { tokens: 0, input: 0, output: 0, cache: 0, calls: 0, measured: 0 };
  let inputAtBoundary: EntryRecord["byTaskId"];
  for (let index = end; index >= 0; index--) {
    const entry = entries[index]!;
    const messages = assistants(entry);
    const message = messages[0];
    if (index < end) {
      if (entry.kind === "pi.reset") return usage;
      if (entry.model?.some((part) => part.role === "user")) {
        if (entry.byTaskId === undefined || (inputAtBoundary !== undefined && inputAtBoundary !== entry.byTaskId)) return usage;
        inputAtBoundary = entry.byTaskId;
      }
      if (message) {
        if (message.stopReason === "stop" || message.stopReason === "length" || message.stopReason === "aborted") return usage;
        // A tool round hands off to a new generation task. A steer written at that boundary belongs to the older task.
        if (inputAtBoundary !== undefined && (message.stopReason !== "toolUse" || inputAtBoundary !== entry.byTaskId)) return usage;
        inputAtBoundary = undefined;
      }
    }
    for (const each of messages) {
      usage.calls++;
      add(usage, each.usage);
    }
  }
  return hasEarlier ? undefined : usage;
}
