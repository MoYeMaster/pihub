// Session summaries include artifacts and tool paths, but zero-priced measurements remain unknown.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { summarize, totals } from "../records.ts";

it("extracts tool paths and retains unknown pricing", () => {
	const row = summarize({
		id: 1 as EntryRecord["id"],
		conversationId: 1 as EntryRecord["conversationId"],
		kind: "test.message",
		data: { filePath: "x.md" },
		model: [
			{
				role: "assistant",
				api: "openai-responses",
				timestamp: 10,
				model: "m",
				provider: "openai",
				responseId: "r",
				stopReason: "toolUse",
				usage: {
					input: 1,
					output: 2,
					cacheRead: 4,
					cacheWrite: 8,
					totalTokens: 15,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
				},
				content: [{ type: "toolCall", id: "call", name: "read", arguments: { path: "test.ts" } }],
			},
		],
	});
	assert.deepEqual(row.files, ["x.md", "test.ts"]);
	assert.deepEqual(row.tools, ["read"]);
	assert.equal(row.usage[0].usd, null);
	assert.deepEqual(totals(row.usage), { tokens: 15, cache: 12, cost: 0, priced: 0 });
});
