// A Forge subagent pane uses the native per-conversation address, never a shared side-pane key.
import assert from "node:assert/strict";
import { it } from "node:test";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { groupOf } from "@earendil-works/pi-roam/v1/web/layout";
import { revealKey, SubagentPane } from "@earendil-works/pi-roam/v1/web/subagents";
import { codingRoute } from "../plugins/coding/app-route.ts";
import {
	type AreaView,
	closeViews,
	FRESH_AREA,
	openView,
	paneOfView,
	parseAreaGrid,
	TRANSCRIPT,
	withFocused,
} from "../plugins/coding/area-grid.ts";

it("keeps a distinct pane identity for each subagent through route parsing, switching, close and restore", () => {
	const session = ids.session("s1");
	const first = ids.conversation("7");
	const second = ids.conversation("8");
	const view = (conversation: typeof first): AreaView => {
		const route = codingRoute.parse(["~side", SubagentPane.part, conversation]);
		assert.ok(route?.value.kind === "side");
		return { kind: "part", part: route.value.part, tabs: "each", piece: route.inner };
	};
	const a = view(first);
	const b = view(second);
	const paneA = paneOfView(a);
	const paneB = paneOfView(b);
	assert.equal(paneA, "side:pi.subagents.pane/7");
	assert.equal(paneB, "side:pi.subagents.pane/8");
	assert.notEqual(revealKey(session, first), revealKey(session, second));
	assert.notEqual(revealKey(session, first), revealKey(ids.session("s2"), first));
	const opening = { focus: true, focusedGroup: undefined } as const;
	const both = openView(openView(FRESH_AREA, a, opening), b, opening);
	assert.deepEqual(both.views[paneA], a);
	assert.deepEqual(both.views[paneB], b);
	assert.equal(groupOf(both.tree, paneB)?.active, paneB);
	const switched = withFocused(both, { kind: "view", view: a });
	assert.equal(groupOf(switched.tree, paneA)?.active, paneA);
	assert.deepEqual(switched.views[paneB], b);
	const main = withFocused(switched, { kind: "transcript" });
	assert.equal(groupOf(main.tree, TRANSCRIPT)?.active, TRANSCRIPT);
	const stored = parseAreaGrid(JSON.parse(JSON.stringify(main)));
	assert.ok(stored);
	assert.deepEqual(stored.views[paneA], a);
	assert.deepEqual(stored.views[paneB], b);
	const { grid: closed } = closeViews(stored, [paneA], TRANSCRIPT);
	assert.equal(closed.views[paneA], undefined);
	assert.deepEqual(closed.views[paneB], b);
	const reopened = openView(closed, a, opening);
	assert.deepEqual(reopened.views[paneA], a);
	assert.deepEqual(reopened.views[paneB], b);
	// Wrong conversation under an old tab key is dropped, not silently displayed with the old title.
	const corrupted = parseAreaGrid({ ...reopened, views: { ...reopened.views, [paneA]: b } });
	assert.equal(corrupted?.views[paneA], undefined);
	assert.deepEqual(corrupted?.views[paneB], b);
});
