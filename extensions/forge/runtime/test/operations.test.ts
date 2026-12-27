// Pure Runtime dispatch tests: scope and authorization without starting commands.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { execute } from "../operations.ts";

const request = { path: "", text: "", version: "" };
const scope = "forge.runtime:pi:project:person";
const host: Parameters<typeof execute>[0] = {
	platform: "posix",
	env: { exec: async () => assert.fail("unexpected command") },
	terminals: {
		list: async (name) => {
			assert.equal(name, scope);
			return [];
		},
		open: async () => assert.fail("unexpected open"),
		attach: async () => assert.fail("unexpected attach"),
		close: async () => assert.fail("unexpected close"),
	},
};

it("reports only kept terminals in the request scope", async () => {
	const status = await execute(host, "/project", { ...request, op: "status" }, false, BACKGROUND_CONTEXT, scope, true, false, []);
	assert.deepEqual(status, { root: "/project", platform: "posix", owner: false, local: true, available: true, jobs: [] });
});

it("refuses non-owner process sampling even without a terminal service", async () => {
	await assert.rejects(
		execute({ ...host, terminals: undefined }, "/project", { ...request, op: "processes" }, false, BACKGROUND_CONTEXT, scope, true, false, []),
		/仅限实例所有者/,
	);
});
