// Pure tests for paging the Sessions entries API, which returns each page oldest first.
import assert from "node:assert/strict";
import { it } from "node:test";
import { readRows } from "../records.ts";

it("uses the oldest entry of each page as the next exclusive boundary", async () => {
	const queries: unknown[] = [];
	const rows = await readRows(async (query) => {
		queries.push(query);
		const ids = query.maxEntry === undefined ? [6, 8, 9] : [2, 4];
		return { items: ids.map((id) => ({ id, kind: "test" })), more: query.maxEntry === undefined };
	}, () => true);
	assert.deepEqual(queries, [
		{ limit: 100, order: "descending" },
		{ limit: 100, order: "descending", maxEntry: 5 },
	]);
	assert.deepEqual(rows.map(({ id }) => id), [6, 8, 9, 2, 4]);
});

it("rejects an empty page that claims to have older entries", async () => {
	await assert.rejects(readRows(async () => ({ items: [], more: true }), () => true), /会话分页异常/);
});
