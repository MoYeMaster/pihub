import { type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import {
  createPortal, type ConversationView, type EntryRecord, ErrorLine, useAction, useHeld, useMe,
} from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { TranscriptEntryLink } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useMemo, useRef, useState } from "react";
import { readLegacyBookmarks } from "./chat-bookmarks-legacy.ts";
import { ChatBookmarks } from "./chat-bookmarks.ts";
import { HoverTip } from "./tooltip.tsx";
import { RegionContextMenu } from "./context-menu.tsx";

type EntryId = EntryRecord["id"];
type Excerpt = { id: EntryId; kind: "prompt" | "reply" | "reset"; text: string };
type Turn = { id: EntryId; prompt: string; reply?: string };
const BOOKMARK_READ = ["entries"] as const;

function excerpts(entries: readonly EntryRecord[]): Excerpt[] {
  return entries.flatMap((entry): Excerpt[] => {
    const id = entry.id;
    if (entry.kind === "pi.reset") return [{ id, kind: "reset", text: "" }];
    if (ChatEntry.is(entry)) return [{ id, kind: "prompt", text: snippet(entry.data.said) }];
    if (entry.kind === INPUT_ENTRY || entry.kind === "pi.user") {
      const message = entry.model?.find((part) => part.role === "user");
      const content = message?.content;
      const said = Array.isArray(content) && entry.kind === INPUT_ENTRY ? saidParts(content, entry) : content;
      const text = typeof said === "string" ? said
        : said?.flatMap((part) => part.type === "text" ? [part.text] : []).join(" ") ?? "";
      return [{ id, kind: "prompt", text: snippet(text) || "附件或引用" }];
    }
    if (entry.kind !== "pi.assistant") return [];
    const message = entry.model?.find((part) => part.role === "assistant");
    if (!message || message.content.some((part) => part.type === "toolCall")) return [];
    const text = snippet(message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join(" "));
    return text ? [{ id, kind: "reply", text }] : [];
  });
}

function snippet(value: string) {
  return value.trim().replace(/^(?:#{1,6}\s+|>\s+)/gm, "")
    .replace(/(\*\*|__|`)([^\n]+?)\1/g, "$2").replace(/\s+/g, " ").slice(0, 320);
}

function turnsOf(items: readonly Excerpt[]) {
  const turns: Turn[] = [];
  let current: Turn | undefined;
  for (const item of items) {
    if (item.kind === "prompt") {
      current = { id: item.id, prompt: item.text };
      turns.push(current);
    } else if (item.kind === "reset") current = undefined;
    else if (current) current.reply = item.text;
  }
  return turns;
}

function useTimeline(session: SessionId) {
  const main = useMainConversation(session);
  const conversation = main.kind === "ready" ? main.main : undefined;
  const hold = useHeld(AgentConversation, conversation ? { session, conversation } : undefined, ["view"] as const);
  const feed = hold.kind === "ready" ? hold.held.can.read : undefined;
  const view = hold.kind === "ready" ? hold.held.data.view as ConversationView | null : undefined;
  const before = view?.before;
  const { overlap } = useAction(feed);
  const [archive, setArchive] = useState<{ feed: typeof feed; through: EntryId; items: Excerpt[] }>();
  const older = archive?.feed === feed ? archive : undefined;
  useEffect(() => {
    if (!feed || before === undefined || (older && older.through >= before)) return;
    const abort = new AbortController();
    void overlap(async (ctx) => {
      const context = withAbortSignal(abort.signal, ctx);
      const items: Excerpt[] = [];
      const minEntry = ((older?.through ?? 0) + 1) as EntryId;
      let maxEntry = before;
      while (!abort.signal.aborted && maxEntry >= minEntry) {
        const page = await feed.entries({ minEntry, maxEntry, order: "descending", limit: 100 }, context);
        const entries = page.items as readonly EntryRecord[];
        items.push(...excerpts(entries));
        if (!page.more || !entries.length) break;
        maxEntry = (entries[0]!.id - 1) as EntryId;
      }
      return [...(older?.items ?? []), ...items].sort((left, right) => left.id - right.id);
    }).then((result) => {
      if (!abort.signal.aborted && result.kind === "done") setArchive({ feed, through: before, items: result.value });
    });
    return () => abort.abort();
  }, [feed, before, older, overlap]);
  const entries = view?.entries;
  const turns = useMemo(() => turnsOf([
    ...(older?.items.filter(({ id }) => before !== undefined && id <= before) ?? []),
    ...excerpts(entries ?? []),
  ]), [before, entries, older]);
  return { conversation, turns };
}

export function ChatTimeline({ root, session }: { root: HTMLElement; session: SessionId }) {
  const { conversation, turns } = useTimeline(session);
  const [region, setRegion] = useState<HTMLElement | null>(null);
  const [visibleTurns, setVisibleTurns] = useState<readonly EntryId[]>([]);
  const bookmarkHold = useHeld(ChatBookmarks, conversation ? { session, conversation } : undefined, BOOKMARK_READ);
  const bookmarkRef = bookmarkHold.kind === "ready" ? bookmarkHold.held.plain : undefined;
  const entries = bookmarkHold.kind === "ready" ? bookmarkHold.held.data.entries : undefined;
  const bookmarks = useMemo(() => new Set(entries), [entries]);
  const me = useMe();
  const person = me?.kind === "person" ? me.person : undefined;
  const { overlap: importLegacy, error: importError } = useAction(bookmarkRef);
  const { overlap: changeBookmark, error: bookmarkError } = useAction(bookmarkRef);
  const rail = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!person || !conversation || !bookmarkRef) return;
    const raw = readLegacyBookmarks(person, session, conversation);
    if (raw !== null) void importLegacy((ctx) => bookmarkRef.importLegacy({ raw }, ctx));
  }, [person, session, conversation, bookmarkRef, importLegacy]);

  useEffect(() => {
    if (!conversation) return;
    const find = () => setRegion(root.querySelector<HTMLElement>(`[data-transcript="${CSS.escape(conversation)}"]`));
    const observer = new MutationObserver(find);
    observer.observe(root, { childList: true, subtree: true });
    find();
    return () => observer.disconnect();
  }, [root, conversation]);

  const scroller = region?.querySelector<HTMLElement>("[data-transcript-scroller]");
  useEffect(() => {
    if (!scroller || !turns.length) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const top = scroller.getBoundingClientRect().top + scroller.clientTop;
      const bottom = top + scroller.clientHeight;
      const visible = new Set<EntryId>();
      let turnIndex = -1;
      for (const row of scroller.querySelectorAll<HTMLElement>("[data-row-key]")) {
        const bounds = row.getBoundingClientRect();
        if (bounds.top >= bottom) break;
        const anchor = row.dataset.scrollAnchor;
        if (anchor?.startsWith("entry:")) {
          const id = Number(anchor.slice(6));
          while (turnIndex + 1 < turns.length && turns[turnIndex + 1]!.id <= id) turnIndex++;
        }
        const turn = turns[turnIndex];
        if (turn && bounds.height > 0 && bounds.bottom > top) visible.add(turn.id);
      }
      const next = Array.from(visible);
      setVisibleTurns((current) =>
        current.length === next.length && current.every((id, index) => id === next[index]) ? current : next
      );
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(read); };
    const rows = scroller.querySelector("[data-selectable]") ?? scroller;
    const observer = new ResizeObserver(schedule);
    observer.observe(scroller);
    observer.observe(rows);
    const mutations = new MutationObserver(schedule);
    mutations.observe(rows, { childList: true });
    scroller.addEventListener("scroll", schedule, { passive: true });
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      mutations.disconnect();
      scroller.removeEventListener("scroll", schedule);
    };
  }, [scroller, turns]);

  useEffect(() => {
    const nav = rail.current;
    if (!nav || nav.scrollHeight <= nav.clientHeight) return;
    const markers = nav.querySelectorAll<HTMLElement>("[data-visible-turn]");
    const first = markers[0];
    const last = markers[markers.length - 1];
    if (!first || !last) return;
    const bottom = last.offsetTop + last.offsetHeight;
    if (first.offsetTop < nav.scrollTop || bottom - first.offsetTop > nav.clientHeight) nav.scrollTop = first.offsetTop;
    else if (bottom > nav.scrollTop + nav.clientHeight) nav.scrollTop = bottom - nav.clientHeight;
  }, [visibleTurns, turns]);

  if (!region || !scroller || !conversation || region.dataset.transcript !== conversation || !turns.length) return null;
  return createPortal(
    <nav className="forge-ui-message-map" aria-label="聊天时间轴" data-forge-menu-area="chat-timeline" ref={rail}>
      <ErrorLine text={bookmarkError ?? importError} />
      {turns.map(({ id, prompt, reply }, index) => {
        const saved = bookmarks.has(id);
        const visible = visibleTurns.includes(id);
        const preview = (
          <span className="forge-ui-message-preview">
            <strong>{prompt}</strong>
            {reply && <span>{reply}</span>}
            {saved && <small>已标记</small>}
          </span>
        );
        return (
          <TranscriptEntryLink key={id} session={session} conversation={conversation} entry={id}>
            {(href) => (
                <RegionContextMenu className="forge-ui-message-tick"
                  target={{ area: "chat-marker", id: String(id), name: prompt, session, conversation }}
                  items={bookmarkRef ? [{ id: "bookmark", title: saved ? "取消标记" : "标记这轮对话",
                    run: async () => { await changeBookmark((ctx) => bookmarkRef.set({ entry: id, saved: !saved }, ctx)); } }] : []}>
                  <HoverTip text={preview} side="inline-end">
                    <a href={href} className="forge-ui-message-marker" data-bookmarked={saved || undefined}
                      data-visible-turn={visible || undefined}
                      aria-label={`第 ${index + 1} 轮 · ${prompt.slice(0, 80)}${saved ? " · 已标记" : ""}`}
                      aria-current={visibleTurns[0] === id ? "location" : undefined}
                      onClick={(event) => {
                        if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        const row = scroller.querySelector<HTMLElement>(`[data-row-key][data-scroll-anchor="entry:${id}"]`);
                        if (!row) return;
                        event.preventDefault();
                        const top = scroller.scrollTop + row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
                        scroller.scrollTo({ top, behavior: "instant" });
                      }} />
                  </HoverTip>
                </RegionContextMenu>
            )}
          </TranscriptEntryLink>
        );
      })}
    </nav>,
    region,
  );
}
