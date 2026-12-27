// Reads the native conversation history without repeating entries at inclusive page boundaries.
import type { EntriesPage, EntriesQuery } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { type Row, summarize } from "./records.ts";

/** Requests the latest page first; Roam returns that page in oldest-first order. */
export async function readHistory(
	entries: (query: EntriesQuery) => Promise<EntriesPage>,
	active: () => boolean,
): Promise<Row[]> {
	const rows: Row[] = [];
	let maxEntry: EntriesQuery["maxEntry"];
	while (active()) {
		const page = await entries({ limit: 100, order: "descending", maxEntry });
		if (!active()) break;
		// EntriesPage deliberately leaves items unknown; the server projects Durable's EntryRecord with images as refs.
		const batch = page.items as EntryRecord[];
		const first = batch[0]?.id;
		if (maxEntry !== undefined && batch.some((entry) => entry.id > maxEntry!)) throw Error("会话分页异常");
		for (let i = batch.length - 1; i >= 0; i--) rows.push(summarize(batch[i]));
		if (!page.more) return rows;
		if (first === undefined || first <= 1) throw Error("会话分页异常");
		// Roam's maxEntry is inclusive; stop just before the oldest entry on this page.
		maxEntry = (first - 1) as EntryRecord["id"];
	}
	return rows;
}
