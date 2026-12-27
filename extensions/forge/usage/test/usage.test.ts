// Cross-session duplicate responses count once, while quota snapshots admit only recognized fields and ranges.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { Sample } from "../types.ts";
import { byDay, parseQuota, unique } from "../usage.ts";

it("deduplicates response ids by provider and model but keeps unidentifiable usage", () => {
	const usage: Sample = { at: 10, id: "r", provider: "p", model: "m", input: 1, output: 2, cache: 12, usd: null };
	const samples = [
		usage,
		{ ...usage },
		{ ...usage, provider: "other", usd: 0.12 },
		{ ...usage, id: "" },
		{ ...usage, id: "" },
	];
	const days = byDay(unique(samples));
	assert.deepEqual(
		days.map(({ day: _day, ...summary }) => summary),
		[{ tokens: 60, cache: 48, cost: 0.12, priced: 1, count: 4 }],
	);
});

it("omits unrelated quota fields and rejects invalid percentages and amounts", () => {
	assert.deepEqual(parseQuota({ balance_infos: [{ currency: "CNY", total_balance: "4.5", other: "omit" }] }), [
		{ label: "余额", remaining: 4.5, unit: "CNY" },
	]);
	assert.equal(parseQuota({ data: { total_credits: 8, total_usage: 3 } })[0].remaining, 5);
	const window = { limit_window_seconds: 18000, used_percent: 40, reset_at: 1800000000 };
	const rate_limit = { primary_window: window, secondary_window: { ...window, limit_window_seconds: 604800 } };
	assert.deepEqual(
		parseQuota({ rate_limit }).map(({ label, remaining }) => [label, remaining]),
		[
			["5h", 60],
			["周额度", 60],
		],
	);
	for (const invalid of [
		{},
		{ windows: [{ remaining: "", label: "a", unit: "x" }] },
		{ rate_limit: { primary_window: { used_percent: 112 } } },
	]) {
		assert.throws(() => parseQuota(invalid));
	}
});
