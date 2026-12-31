// Maps a tracked run to its visible transcript rows, even when its last entry is a hidden tool result.
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";

type Row = { readonly anchor: string | undefined; readonly key: string };

/** Indexes the committed entries represented by compact activity rows and expanded tool rows. */
export function dialogueAnchorEntries(entries: readonly EntryRecord[]) {
	const ids = new Map<string, number>();
	const ambiguous = new Set<string>();
	const add = (key: string, id: number) => {
		const previous = ids.get(key);
		if (previous !== undefined && previous !== id) {
			ids.delete(key);
			ambiguous.add(key);
		} else if (!ambiguous.has(key)) ids.set(key, id);
	};
	for (const entry of entries) {
		for (const message of entry.model ?? []) {
			if (message.role !== "assistant") continue;
			add(`t:${message.timestamp}`, entry.id);
			add(`w:${message.timestamp}`, entry.id);
			for (const part of message.content) {
				if (part.type === "toolCall") add(part.id, entry.id);
			}
		}
	}
	// Roam also draws a result whose call is outside the loaded history window. Prefer the call's own
	// entry when loaded; only use its result as the anchor when that call was not present.
	const calls = new Set(ids.keys());
	for (const entry of entries) for (const message of entry.model ?? []) {
		if (message.role === "toolResult" && !calls.has(message.toolCallId)) add(message.toolCallId, entry.id);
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

export type TranscriptRegion = { readonly conversation: ConversationKey; readonly element: HTMLElement };
export type ChangeTarget = { readonly id: EntryRecord["id"]; readonly element: HTMLElement };
export type ChangeRow = Row & { readonly element: HTMLElement };
export type ChangeTargets = { readonly entries: readonly ChangeTarget[]; readonly rows: readonly ChangeRow[] };

/** A presentation owns its outer transcripts, not a nested transcript which may belong to another pane. */
export function transcriptRegions(root: HTMLElement): TranscriptRegion[] {
	const regions = new Map<ConversationKey, HTMLElement>();
	for (const element of root.querySelectorAll<HTMLElement>("[data-transcript]")) {
		const key = element.dataset.transcript;
		if (!key || !/^[1-9][0-9]*$/.test(key)) continue; // DOM attributes are the external boundary.
		const containing = element.parentElement?.closest("[data-transcript]");
		if (containing && root.contains(containing)) continue;
		const owner = element.closest(".forge-ui-chat-presentation");
		if (owner && owner !== root && root.contains(owner)) continue;
		const conversation = key as ConversationKey;
		if (!regions.has(conversation)) regions.set(conversation, element);
	}
	return [...regions].map(([conversation, element]) => ({ conversation, element }));
}

/** Restrict every candidate to the exact transcript element, even if another pane repeats the same conversation key. */
export function dialogueTargets(transcript: HTMLElement): ChangeTargets {
	const found = new Map<EntryRecord["id"], { element: HTMLElement; rank: number }>();
	const rows: ChangeRow[] = [];
	const add = (id: EntryRecord["id"], element: HTMLElement, rank: number) => {
		if (!Number.isSafeInteger(id) || id < 1) return;
		const previous = found.get(id);
		if (!previous || previous.rank < rank) found.set(id, { element, rank });
	};
	for (const row of transcript.querySelectorAll<HTMLElement>("[data-row-key]")) {
		if (row.closest("[data-transcript]") !== transcript) continue;
		const anchor = row.dataset.scrollAnchor;
		const key = row.dataset.rowKey ?? "";
		rows.push({ key, anchor, element: row });
		const answer = row.querySelector<HTMLElement>('[data-transcript-answer="final"]');
		if (answer?.closest("[data-transcript]") === transcript && anchor?.startsWith("entry:"))
			add(Number(anchor.slice("entry:".length)) as EntryRecord["id"], answer, 3);
		const direct = /^(?:stop|fail|th):(\d+)$/.exec(key);
		if (direct) add(Number(direct[1]) as EntryRecord["id"], row, key.startsWith("th:") ? 2 : 4);
	}
	return { entries: [...found].map(([id, { element }]) => ({ id, element })), rows };
}

/** Only mount on an answer or an explicit interruption, never a prompt, generic row or transcript footer. */
export function dialoguePlacements<T extends { key: string; last?: number; status?: string }>(identity: string, records: readonly T[],
	transcript: HTMLElement, targets: ChangeTargets, ids: ReadonlyMap<string, number>, live?: { first?: number; timestamp?: number }) {
	const current = (element: HTMLElement) => transcript.contains(element) && element.closest("[data-transcript]") === transcript;
	const rows = targets.rows.filter((row) => current(row.element));
	const answers = targets.entries.filter(({ element }) => current(element) && element.dataset.transcriptAnswer === "final");
	return records.flatMap((summary) => {
		if (!summary.key.startsWith(identity + ":")) return [];
		const first = Number(summary.key.slice(identity.length + 1));
		const last = summary.last;
		if (!Number.isSafeInteger(first) || first < 1 || (last !== undefined && (!Number.isSafeInteger(last) || last < first))) return [];
		let element: HTMLElement | undefined;
		if (last !== undefined) {
			// After-answer tasks can make the last entry later than the final answer.
			element = answers.findLast((answer) => answer.id > first && answer.id <= last)?.element;
			if (!element && summary.status === "interrupted") {
				element = dialogueAnchor(rows.filter((row) => !row.anchor?.startsWith("entry:")), ids, first, last)?.element;
			}
		} else if (first === live?.first) {
			const streaming = rows.find((row) => row.anchor === `a:${live.timestamp}`);
			const answer = streaming?.element.querySelector<HTMLElement>("[data-transcript-answer]");
			if (answer && current(answer)) element = answer;
		} else {
			// Reload can lose the worker's end hook. Require the prompt and its answer in the same
			// mounted turn. Stop at another input, a history gap, a stop or a failure.
			const start = rows.findIndex((row) => row.anchor === `entry:${first}`);
			for (let i = start + 1; start >= 0 && i < rows.length; i++) {
				const row = rows[i]!;
				if (/^(?:stop|fail|gap|edge|reset|handoff)(?::|$)/.test(row.key)) break;
				if (!row.anchor?.startsWith("entry:")) continue;
				const answer = row.element.querySelector<HTMLElement>("[data-transcript-answer]");
				if (!answer || !current(answer)) break;
				if (answer.dataset.transcriptAnswer === "final") {
					element = answer;
					break;
				}
			}
		}
		return [{ summary, element }];
	});
}
