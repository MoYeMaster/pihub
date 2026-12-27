// A native descending query selects the newest window but returns items oldest first within it.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { EntriesQuery } from "@earendil-works/pi-roam/v1/sessions";
import { readHistory } from "../history.ts";

it("uses the oldest id for the next inclusive bound and lists each entry once", async () => {
	const bounds: EntriesQuery["maxEntry"][] = [];
	const rows = await readHistory(
		async (query) => {
			bounds.push(query.maxEntry);
			assert.equal(query.order, "descending");
			return {
				items: (query.maxEntry === undefined ? [8, 10, 11] : [1, 3, 7]).map((id) => ({ id, kind: "test.entry" })),
				more: query.maxEntry === undefined,
			};
		},
		() => true,
	);
	assert.deepEqual(bounds, [undefined, 7]);
	assert.deepEqual(
		rows.map((row) => row.id),
		[11, 10, 8, 7, 3, 1],
	);
});

it("stops after an in-flight request when the reader leaves", async () => {
	let active = true;
	const rows = await readHistory(
		async () => {
			active = false;
			return { items: [{ id: 8, kind: "test.entry" }], more: true };
		},
		() => active,
	);
	assert.deepEqual(rows, []);
});
