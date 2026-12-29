// Maps a tracked run to its visible transcript rows, even when its last entry is a hidden tool result.
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";

type Row = { readonly anchor: string | undefined; readonly key: string };

/** Indexes the committed entries represented by compact activity rows and expanded tool rows. */
export function dialogueAnchorEntries(entries: readonly EntryRecord[]) {
	const ids = new Map<string, number>();
	for (const entry of entries) {
		for (const message of entry.model ?? []) {
			if (message.role !== "assistant") continue;
			ids.set(`t:${message.timestamp}`, entry.id);
			ids.set(`w:${message.timestamp}`, entry.id);
			for (const part of message.content) {
				if (part.type === "toolCall") ids.set(part.id, entry.id);
			}
		}
	}
	return ids;
}

/** Picks the last mounted row in the recorded run, never a row belonging to a later run. */
export function dialogueAnchor<T extends Row>(rows: readonly T[], ids: ReadonlyMap<string, number>, first: number, last: number): T | undefined {
	return rows.findLast((row) => {
		const anchor = row.anchor ?? row.key;
		const entry = /^(?:entry|stop|fail|th):(\d+)$/.exec(anchor);
		const call = /^(?:run|s|c|r|rn|n):(.+)$/.exec(anchor);
		let id = entry ? Number(entry[1]) : undefined;
		if (call) {
			const step = call[1]!;
			id = ids.get(step) ?? (anchor.startsWith("n:") ? ids.get(step.replace(/\/c\d+$/, "")) : undefined);
		}
		return id !== undefined && id >= first && id <= last;
	});
}
