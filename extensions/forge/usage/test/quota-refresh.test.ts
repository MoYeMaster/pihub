// Active quota checks target only busy providers, with the next check paced by the shared cache.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { activeQuotaProviders, scheduleQuotaRefresh } from "../quota-refresh.ts";

it("selects busy providers by account ID, skipping idle runs and runs without a model", () => {
	const main: ModelChoice = {
		provider: "account-a" as ModelChoice["provider"],
		model: "m" as ModelChoice["model"],
		thinking: "off",
	};
	const busy = { kind: "busy" } as const;
	assert.deepEqual(
		[
			...activeQuotaProviders([
				{ model: main, run: busy },
				{ model: main, run: busy },
				{ model: { ...main, provider: "account-b" as ModelChoice["provider"] }, run: busy },
				{ model: { ...main, provider: "idle-account" as ModelChoice["provider"] }, run: { kind: "idle" } },
				{ model: null, run: busy },
			]),
		],
		[
			["account-a", "m"],
			["account-b", "m"],
		],
	);
});

it("checks a missing quota immediately, then waits one minute from the latest answer", (t) => {
	t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 120_000 });
	const refresh = t.mock.fn();
	scheduleQuotaRefresh(undefined, refresh);
	t.mock.timers.tick(0);
	assert.equal(refresh.mock.callCount(), 1);

	const cancel = scheduleQuotaRefresh(Date.now(), refresh);
	t.mock.timers.tick(30_000);
	cancel(); // A manual refresh has updated the cache and superseded this deadline.
	scheduleQuotaRefresh(Date.now(), refresh);
	t.mock.timers.tick(59_999);
	assert.equal(refresh.mock.callCount(), 1);
	t.mock.timers.tick(1);
	assert.equal(refresh.mock.callCount(), 2);
});

it("cancels a pending refresh when the provider is no longer active", (t) => {
	t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 120_000 });
	const refresh = t.mock.fn();
	const cancel = scheduleQuotaRefresh(Date.now(), refresh);
	cancel();
	t.mock.timers.tick(60_000);
	assert.equal(refresh.mock.callCount(), 0);
});
