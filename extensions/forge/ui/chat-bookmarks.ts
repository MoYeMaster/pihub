// The signed-in person's live timeline bookmarks for one session and conversation.
import { arr, bool, int, method, obj, PersonId, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ui } from "./plugin.ts";

export const BookmarkScope = { session: SessionId, conversation: ConversationKey };
export const BookmarkEntry = int({ min: 1, max: Number.MAX_SAFE_INTEGER });
export const BookmarkChange = obj({ entry: BookmarkEntry, saved: bool() });
export const LegacyBookmarkRecord = obj({ raw: str() });

export const ChatBookmarks = ui.remote("chat-bookmarks", {
  version: 1,
  params: BookmarkScope,
  hostAddress: () => Server(),
  admission: obj({ person: PersonId }),
  state: { entries: arr(BookmarkEntry) },
  methods: { set: method(BookmarkChange), importLegacy: method(LegacyBookmarkRecord) },
});
