// The migrated Git-only cases from the Forge workbench checks.
import assert from "node:assert/strict";
import { it } from "node:test";
import { lanes } from "../lanes.ts";
import { changes, validRef } from "../operations.ts";

it("git paths and staged and unstaged states survive parsing", () => {
	assert.deepEqual(changes("MM a b\0?? 中文.md\0"), [
		{ index: "M", tree: "M", file: "a b" },
		{ index: "?", tree: "?", file: "中文.md" },
	]);
	for (const name of ["-D", "a..b", "ref:other"]) assert.throws(() => validRef(name));
	assert.equal(validRef("feature/文档"), "feature/文档");
});

it("a merge commit shows both parents", () => {
	const data = [["m", "a", "b"], ["a", "b"], ["b"]].map(([id, ...parents]) => ({
		id, parents, title: "", date: "", author: "", refs: "",
	}));
	assert.equal(lanes(data)[0].edges.length, 2);
});
