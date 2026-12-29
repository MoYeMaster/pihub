import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchCache } from "../patch-cache.ts";

test("shares an in-flight patch and reuses its successful result", async () => {
	const cache = new PatchCache();
	const pending = Promise.withResolvers<string>();
	const first = cache.read("patch", () => pending.promise);
	const other = cache.read("patch", () => assert.fail("duplicate Git read"));
	assert.equal(first, other);
	pending.resolve("patch text");
	assert.equal(await other, "patch text");
	assert.equal(await cache.read("patch", () => assert.fail("cached Git read")), "patch text");
});

test("a failed patch does not poison manual retry or a different file", async () => {
	const cache = new PatchCache();
	await assert.rejects(cache.read("a", async () => { throw Error("timeout"); }), /timeout/);
	assert.equal(await cache.read("b", async () => "other file"), "other file");
	assert.equal(await cache.read("a", async () => "retry succeeded"), "retry succeeded");
});
