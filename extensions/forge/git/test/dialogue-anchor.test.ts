import assert from "node:assert/strict";
import { test } from "node:test";
import { dialogueAnchor } from "../dialogue-anchor.ts";

test("interrupted run with a hidden tool result anchors to its activity, not the next prompt", () => {
	const prompt = { key: "prompt", anchor: "entry:10" };
	const activity = { key: "act:prompt", anchor: "run:script" };
	const next = { key: "next", anchor: "entry:15" };
	const ids = new Map([["script", 11]]);
	assert.equal(dialogueAnchor([prompt, activity, next], ids, 10, 14), activity);
	assert.equal(dialogueAnchor([next], ids, 10, 14), undefined);
});

test("a subagent run needs no visible prompt to anchor to a nested call or its stop marker", () => {
	const nested = { key: "n:script/c1", anchor: "n:script/c1" };
	const stop = { key: "stop:24", anchor: "stop:24" };
	const ids = new Map([["script", 21]]);
	assert.equal(dialogueAnchor([nested], ids, 20, 23), nested);
	assert.equal(dialogueAnchor([nested, stop], ids, 20, 24), stop);
});
