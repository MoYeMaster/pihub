import { type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
  type ConversationView, type EntryRecord, createPortal, useAction, useHeld,
} from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useMemo, useState } from "react";
import { formatChatTokens, type ReplyOutput, replyOutput } from "./chat-output.ts";
import { HoverTip } from "./tooltip.tsx";

type Target = { id: EntryRecord["id"]; element: HTMLElement };
const number = new Intl.NumberFormat();

export function useMessageTargets(root: HTMLElement) {
  const [targets, setTargets] = useState<Target[]>([]);
  useEffect(() => {
    const collect = () => {
      const next: Target[] = [];
      for (const row of root.querySelectorAll<HTMLElement>('[data-row-key][data-scroll-anchor^="entry:"]')) {
        const id = Number(row.dataset.scrollAnchor?.slice("entry:".length)) as EntryRecord["id"];
        if (!Number.isSafeInteger(id) || id < 1) continue;
        const answer = row.querySelector<HTMLElement>('[data-transcript-answer="final"]');
        if (answer) next.push({ id, element: answer });
      }
      setTargets((previous) => previous.length === next.length && previous.every((target, i) =>
        target.id === next[i]?.id && target.element === next[i]?.element
      ) ? previous : next);
    };
    const observer = new MutationObserver(collect);
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-scroll-anchor", "data-transcript-answer"] });
    collect();
    return () => observer.disconnect();
  }, [root]);
  return targets;
}

/** The conversation's own `pi.usage` ledger (every conversation's spend summed by Pi Roam: models and tools). */
function ledgerTotal(view: ConversationView | null | undefined): number | undefined {
  const doc = view?.docs?.["pi.usage"] as
    | {
        models?: Record<string, { totalTokens?: number; input?: number; output?: number; cacheRead?: number; cacheWrite?: number }>;
        tools?: Record<string, { totalTokens?: number; input?: number; output?: number; cacheRead?: number; cacheWrite?: number }>;
      }
    | undefined;
  if (!doc) return undefined;
  let total = 0;
  let any = false;
  for (const bucket of [doc.models, doc.tools]) {
    for (const usage of Object.values(bucket ?? {})) {
      if (!usage) continue;
      const input = (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
      const computed = input + (usage.output ?? 0);
      total += Math.max(usage.totalTokens ?? 0, computed);
      any = true;
    }
  }
  return any ? total : undefined;
}

function TokenLabel({ usage, total }: { usage: ReplyOutput; total?: number }) {
  const partial = usage.measured < usage.calls;
  return (
    <HoverTip text={
      <div className="forge-ui-token-tip">
        <div>{usage.measured === 0 ? "模型未报告本轮用量" : `本轮消耗 · ${usage.calls} 次模型调用${partial ? "，部分调用未报告用量" : ""}`}</div>
        {usage.measured > 0 ? (
          <div>输入 {number.format(usage.input)}（含缓存 {number.format(usage.cache)}） · 输出 {number.format(usage.output)}</div>
        ) : null}
        {total !== undefined ? <div>会话累计 {number.format(total)} tokens（pi.usage）</div> : null}
      </div>
    }>
      <div className="forge-ui-message-tokens" data-forge-token-kind="assistant">
        {usage.measured ? `${partial ? "≥ " : ""}${formatChatTokens(usage.tokens)}` : "—"} tokens
      </div>
    </HoverTip>
  );
}

export function ChatTokenLabels({ root, session }: { root: HTMLElement; session: SessionId }) {
  const targets = useMessageTargets(root);
  const main = useMainConversation(session);
  const conversation = main.kind === "ready" ? main.main : undefined;
  const hold = useHeld(AgentConversation, conversation ? { session, conversation } : undefined, ["view"] as const);
  const feed = hold.kind === "ready" ? hold.held.can.read : undefined;
  const view = hold.kind === "ready" ? hold.held.data.view as ConversationView | null : undefined;
  const entries = view?.entries;
  const hasEarlier = view?.before !== undefined;
  const total = useMemo(() => ledgerTotal(view), [view]);
  const current = useMemo(() => new Map(targets.map(({ id }) => [
    id, entries ? replyOutput(entries, id, hasEarlier) : undefined,
  ])), [entries, hasEarlier, targets]);
  const [archive, setArchive] = useState<{ feed: typeof feed; items: Map<EntryRecord["id"], ReplyOutput | null> }>();
  const older = archive?.feed === feed ? archive?.items : undefined;
  const { overlap } = useAction(feed);
  useEffect(() => {
    if (!feed || !entries) return;
    const ids = [...new Set(targets.map(({ id }) => id))]
      .filter((id) => !current.get(id) && !older?.has(id) && id <= (entries.at(-1)?.id ?? 0))
      .sort((left, right) => right - left);
    if (!ids.length) return;
    const abort = new AbortController();
    void overlap(async (ctx) => {
      const loaded = new Map<EntryRecord["id"], ReplyOutput | null>();
      const context = withAbortSignal(abort.signal, ctx);
      for (const id of ids) {
        // Entries always ascending by id; pages fetched descending are reversed before use.
        let windowEntries: readonly EntryRecord[] = entries;
        let earlier = hasEarlier;
        if (!windowEntries.some((entry) => entry.id === id)) {
          const page = await feed.entries({ maxEntry: id, order: "descending", limit: 100 }, context);
          const items = page.items as readonly EntryRecord[];
          windowEntries = [...items].reverse();
          earlier = page.more;
        }
        let usage = windowEntries.some((entry) => entry.id === id) ? replyOutput(windowEntries, id, earlier) : undefined;
        while (!usage && earlier && windowEntries.length > 0) {
          const oldest = windowEntries[0]!.id;
          if (oldest <= 1) break;
          const page = await feed.entries({ maxEntry: (oldest - 1) as EntryRecord["id"], order: "descending", limit: 100 }, context);
          const items = page.items as readonly EntryRecord[];
          if (!items.length) break;
          windowEntries = [[...items].reverse(), windowEntries].flat();
          earlier = page.more;
          usage = replyOutput(windowEntries, id, earlier);
        }
        loaded.set(id, usage ?? null);
      }
      return loaded;
    }).then((result) => {
      if (abort.signal.aborted || result.kind !== "done") return;
      setArchive((previous) => ({
        feed, items: new Map([...(previous?.feed === feed ? previous.items : []), ...result.value]),
      }));
    });
    return () => abort.abort();
  }, [current, entries, feed, hasEarlier, older, overlap, targets]);

  return targets.map(({ element, id }) => {
    const usage = current.get(id) ?? older?.get(id);
    return usage ? createPortal(<TokenLabel usage={usage} total={total} />, element, String(id)) : null;
  });
}
