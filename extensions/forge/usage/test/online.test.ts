// Vendor requests send only to the fixed HTTPS destination and never put the supplied key in the quota answer.
import assert from "node:assert/strict";
import { it } from "node:test";
import { online } from "../online.ts";

it("rejects redirects and does not echo the vendor key or unrelated response data", async () => {
	const key = "unit-test-key";
	let calls = 0;
	const request: typeof fetch = async (url, opts) => {
		calls++;
		assert.equal(url, "https://openrouter.ai/api/v1/credits");
		assert.equal(opts?.redirect, "error");
		assert.equal(new Headers(opts?.headers).get("Authorization"), `Bearer ${key}`);
		return Response.json({ data: { total_credits: 9, total_usage: 4 }, other: key });
	};
	const answer = await online("openrouter", key, request);
	assert.deepEqual(answer.list, [{ label: "积分", remaining: 5, limit: 9, unit: "USD" }]);
	assert.equal(JSON.stringify(answer).includes(key), false);
	assert.ok((await online("deepseek", "", request)).error);
	assert.ok((await online("https://example.com", key, request)).error);
	assert.equal(calls, 1);
});
