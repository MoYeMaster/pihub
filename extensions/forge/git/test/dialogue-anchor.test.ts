import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { dialogueAnchor, dialogueAnchorEntries, dialoguePlacements, dialogueTargets, transcriptRegions } from "../dialogue-anchor.ts";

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

test("a repeated timestamp or tool ID does not attach a card to another run's activity", () => {
	const entries = [11, 21].map((id): EntryRecord => ({
		id: id as EntryRecord["id"],
		conversationId: 1 as EntryRecord["conversationId"],
		kind: "pi.assistant",
		model: [{ ...fauxAssistantMessage([fauxToolCall("write", {}, { id: "reused" })]), timestamp: 100 }],
	}));
	const ids = dialogueAnchorEntries(entries);
	const rows = [{ key: "timestamp", anchor: "run:t:100" }, { key: "tool", anchor: "n:reused/c1" }];
	assert.equal(dialogueAnchor(rows, ids, 20, 25), undefined);
});


test("a result still anchors its run when the corresponding tool call has been paged out", () => {
	const result: EntryRecord = {
		id: 24 as EntryRecord["id"], conversationId: 2 as EntryRecord["conversationId"], kind: "pi.tool-result",
		model: [{ role: "toolResult", toolCallId: "child-write", toolName: "write", content: [], isError: false, timestamp: 100 }],
	};
	const activity = { key: "activity", anchor: "run:child-write" };
	assert.equal(dialogueAnchor([activity], dialogueAnchorEntries([result]), 20, 24), activity);
});

test("scope cards to exact parent or child transcript; unmounted historical anchors survive for that transcript's footer", () => {
	const dom = new JSDOM(`<main class="forge-ui-chat-presentation">
		<section data-transcript="1"><div data-row-key="parent" data-scroll-anchor="entry:10"><div data-transcript-answer="final"></div></div>
			<section data-transcript="2"><div data-row-key="child" data-scroll-anchor="entry:20"><div data-transcript-answer="final"></div></div></section>
			<section data-transcript="1"><div data-row-key="duplicate" data-scroll-anchor="entry:15"><div data-transcript-answer="final"></div></div></section>
		</section></main>`);
	try {
		const root = dom.window.document.querySelector<HTMLElement>("main")!;
		const parent = root.querySelector<HTMLElement>('[data-transcript="1"]')!;
		const child = root.querySelector<HTMLElement>('[data-transcript="2"]')!;
		assert.deepEqual(transcriptRegions(root).map(({ conversation }) => conversation), ["1"]);
		const records = [{ key: "session:1:5", last: 10 }, { key: "session:1:11", last: 15 }, { key: "session:2:16", last: 20 }];
		const parentTargets = dialogueTargets(parent);
		const plan = dialoguePlacements("session:1", records, parent, parentTargets, new Map());
		assert.deepEqual(plan.map(({ summary, element }) => [summary.key, element?.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey]), [["session:1:5", "parent"], ["session:1:11", undefined]]);
		const childTargets = dialogueTargets(child);
		assert.deepEqual(dialoguePlacements("session:2", records, child, childTargets, new Map()).map(({ summary, element }) => [summary.key, element?.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey]), [["session:2:16", "child"]]);
		const parentRow = parent.querySelector<HTMLElement>('[data-row-key="parent"]')!;
		parentRow.remove();
		// A mutation may remove a row before React has received the updated target set; do not mount into the detached node.
		assert.deepEqual(dialoguePlacements("session:1", records, parent, parentTargets, new Map()).map(({ element }) => element), [undefined, undefined]);
		parent.prepend(parentRow);
		assert.equal(dialoguePlacements("session:1", records, parent, dialogueTargets(parent), new Map())[0]?.element, parentRow.firstElementChild);
	} finally { dom.window.close(); }
});
