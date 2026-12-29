// The hover card keeps 5h reset countdowns in hours and minutes while other windows keep their units.
import assert from "node:assert/strict";
import { it } from "node:test";
import { quotaResetText } from "../quota-reset.ts";

it("formats 5h reset countdowns as hours and minutes", () => {
	const now = Date.parse("2026-01-01T00:00:00Z");
	const reset = (ms: number) => new Date(now + ms).toISOString();
	assert.equal(quotaResetText("5h", reset(35 * 60_000), now), "35min后重置");
	assert.equal(quotaResetText("5h", reset(60 * 60_000), now), "1h0min后重置");
	assert.equal(quotaResetText("5h", reset((2 * 60 + 5) * 60_000), now), "2h5min后重置");
	assert.equal(quotaResetText("5h", reset(59 * 60_000), now), "59min后重置");
	assert.equal(quotaResetText("5h", reset(1000), now), "1min后重置");
	assert.equal(quotaResetText("5h", reset(0), now), "即将重置");
	assert.equal(quotaResetText("5h", undefined, now), "");
});

it("keeps counting down from the same reset deadline without a quota refresh", () => {
	const now = Date.parse("2026-01-01T00:00:00Z");
	const reset = new Date(now + 65 * 60_000).toISOString();
	assert.equal(quotaResetText("5h", reset, now), "1h5min后重置");
	assert.equal(quotaResetText("5h", reset, now + 5 * 60_000), "1h0min后重置");
	assert.equal(quotaResetText("5h", reset, now + 6 * 60_000), "59min后重置");
	assert.equal(quotaResetText("5h", reset, now + 65 * 60_000), "即将重置");
});

it("keeps the other quota reset countdowns unchanged", () => {
	const now = Date.parse("2026-01-01T00:00:00Z");
	const reset = (ms: number) => new Date(now + ms).toISOString();
	assert.equal(quotaResetText("周额度", reset(6 * 86400000 + 14 * 3600000 + 30_000), now), "6d14h后重置");
	assert.equal(quotaResetText("周额度", reset(35 * 60_000), now), "35min后重置");
	assert.equal(quotaResetText("自定义", reset(2 * 3600000 + 30_000), now), "2h后重置");
});
