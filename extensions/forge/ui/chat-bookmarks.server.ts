// Durable bookmark writes and exact legacy backups. Only the signed-in person's rows are exposed.
import { createHash } from "node:crypto";
import {
  allow, and, arr, constant, deny, eq, type FacetHost, json, method, obj, PersonId,
  type PiRoamPrincipal, queries, query, str,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { callerKey, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { legacyBookmarkEntries } from "./chat-bookmarks-legacy.ts";
import { BookmarkChange, BookmarkEntry, BookmarkScope, ChatBookmarks, LegacyBookmarkRecord } from "./chat-bookmarks.ts";
import { ui } from "./plugin.ts";

const Scope = { person: PersonId, ...BookmarkScope };
const Key = obj(Scope);
const Columns = { ...Scope, conversation: str<ConversationKey>() };
const Entries = arr(BookmarkEntry);

const Rows = ui.table("chat-bookmark-rows", {
  version: 1,
  columns: { ...Columns, saved: json(Entries, { version: 1 }), removed: json(Entries, { version: 1 }) },
  key: ["person", "session", "conversation"],
});

const Backups = ui.table("chat-bookmark-backups", {
  version: 1,
  columns: { ...Columns, digest: str(), raw: str() },
  key: ["person", "session", "conversation", "digest"],
});

const Store = ui.local("chat-bookmark-store", {
  version: 1,
  params: {},
  members: {
    entries: queries(obj({ saved: Entries }), { at: Key }),
    set: method(obj({ key: Key, change: BookmarkChange })),
    importLegacy: method(obj({ key: Key, record: LegacyBookmarkRecord })),
  },
});

const EMPTY: number[] = [];

/** Serves live bookmark state and writes for people with Read on the session. */
export function serveChatBookmarks(host: FacetHost<PiRoamPrincipal>): void {
  host.serve(Store, (_params, self) => {
    const rows = self.table(Rows);
    const backups = self.table(Backups);
    return {
      entries: self.queries(rows, { reads: ["saved"], map: ({ saved }) => ({ saved }) }, {
        // The entire primary key: at most one row for this person and conversation.
        at: ({ person, session, conversation }) => query(Rows).where((row) =>
          and(eq(row.person, person), eq(row.session, session), eq(row.conversation, conversation))),
      }),
      set: ({ key, change: { entry, saved } }, ctx) => self.tx(async (tx) => {
        const before = await tx.get(rows, key);
        const kept = before?.saved ?? EMPTY;
        const removed = before?.removed ?? EMPTY;
        if (saved ? kept.includes(entry) : removed.includes(entry)) return null;
        tx.put(rows, {
          ...key,
          saved: saved ? [...kept, entry] : kept.filter((id) => id !== entry),
          // A later import from another device must not undo a person's removal.
          removed: saved ? removed.filter((id) => id !== entry) : [...removed, entry],
        });
        return null;
      }, ctx),
      importLegacy: async ({ key, record: { raw } }, ctx) => {
        const digest = createHash("sha256").update(raw, "utf16le").digest("hex");
        const backup = { ...key, digest };
        // Separate commit: even if parsing, merging or the connection fails, the original is already durable.
        await self.tx(async (tx) => {
          if (await tx.get(backups, backup) === undefined) tx.put(backups, { ...backup, raw });
        }, ctx);
        const legacy = legacyBookmarkEntries(raw);
        if (legacy.length === 0) return null;
        return self.tx(async (tx) => {
          const before = await tx.get(rows, key);
          const kept = before?.saved ?? EMPTY;
          const removed = before?.removed ?? EMPTY;
          const seen = new Set([...kept, ...removed]);
          const added = legacy.filter((entry) => {
            if (seen.has(entry)) return false;
            seen.add(entry);
            return true;
          });
          if (added.length > 0) tx.put(rows, { ...key, saved: [...kept, ...added], removed });
          return null;
        }, ctx);
      },
    };
  });
  host.serve(ChatBookmarks, (scope, _principal, { person }, self) => {
    const key = { ...scope, person };
    const store = self.get(Store, {});
    const entries = self.liveQuery(store.entries.at, key, { first: 1 });
    return {
      entries: self.derive([entries], ([{ rows }]) => rows[0]?.saved ?? EMPTY),
      set: (change, ctx) => store.set({ key, change }, ctx),
      importLegacy: (record, ctx) => store.importLegacy({ key, record }, ctx),
    };
  }, {
    admit: ({ session }, principal, self) => {
      if (principal.kind !== "person") return constant(deny("forge.ui: only a person has chat bookmarks"));
      const { person } = principal;
      const access = self.get(SessionAccess, { session, callerKey: callerKey(principal) }).answer;
      return self.derive([access], ([answer]) => answer?.ticks.includes("read")
        ? allow({ person }) : deny("forge.ui: no read access to this session"));
    },
  });
}
