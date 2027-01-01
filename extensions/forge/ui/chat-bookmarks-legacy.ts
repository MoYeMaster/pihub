// The old page-slot record: copy it verbatim and interpret only version 1's bookmark IDs.
import type { PersonId, SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";

export function readLegacyBookmarks(person: PersonId, session: SessionId, conversation: ConversationKey): string | null {
  try {
    // Even reading via usePageSlot rewrites the record (normalizing value and refreshing lastUse).
    // This migration alone reads the retired slot directly, without ever setting or removing it.
    return window.localStorage.getItem(`pi.page-slot:${person}:forge.ui.chat-timeline-bookmarks:${JSON.stringify([session, conversation])}`);
  } catch {
    return null;
  }
}

export function legacyBookmarkEntries(raw: string): readonly number[] {
  try {
    const record: unknown = JSON.parse(raw);
    if (record === null || typeof record !== "object" || !("version" in record) || record.version !== 1 ||
      !("lastUse" in record) || typeof record.lastUse !== "number" || !("value" in record) || !Array.isArray(record.value)) return [];
    return record.value.filter((entry: unknown): entry is number =>
      typeof entry === "number" && Number.isSafeInteger(entry) && entry > 0);
  } catch {
    return [];
  }
}
