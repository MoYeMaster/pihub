import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { kindServer } from "@earendil-works/pi-roam/v1/testing";
import { Canvas, type Node } from "../canvas.ts";
import { applyGraph } from "../graph-state.ts";
import { boardRows } from "../legacy.ts";
import { spacePlugin } from "../plugin.ts";
import server from "../server.ts";

it("canvas refuses lost updates, retains attachments and supports erasing just a node", async () => {
	const k = await kindServer(
		{ name: spacePlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		Canvas,
		ctx,
	);
	try {
		const user = await k.person("Ann"),
			thing = await k.thingIn(k.pi);
		await k.role(k.pi, thing, { kind: "person", person: user.person }, "participant");
		await k.holding(user, k.pi, thing, async (ref, c) => {
			const node: Node = {
				id: "a",
				revision: 1,
				kind: "图片",
				body: "/test.png",
				machine: "test",
				points: [],
				x: 0,
				y: 0,
			};
			await ref.put!(node, c);
			await ref.put!({ ...node, revision: 2, x: 100 }, c);
			await assert.rejects(ref.put!({ ...node, revision: 2, x: 92 }, c));
			await assert.rejects(ref.erase!({ id: "a", revision: 1 }, c));
			const scene = await ref.list!({}, c);
			assert.equal(scene.nodes[0].x, 100);
			assert.equal(scene.nodes[0].body, "/test.png");
			const edge = { from: "a", to: "b" };
			await assert.rejects(ref.connect!(edge, c));
			await ref.put!({ ...node, id: "b" }, c);
			await assert.rejects(ref.connect!({ from: "a", to: "a" }, c));
			await ref.connect!(edge, c);
			await ref.connect!({ from: "b", to: "a" }, c);
			assert.deepEqual((await ref.list!({}, c)).edges, [edge]);
			await ref.disconnect!({ from: edge.to, to: edge.from }, c);
			assert.deepEqual((await ref.list!({}, c)).edges, []);
			await ref.connect!(edge, c);
			await ref.erase!({ id: "b", revision: 1 }, c);
			assert.deepEqual((await ref.list!({}, c)).edges, []);
			await ref.erase!({ id: "a", revision: 2 }, c);
			assert.deepEqual((await ref.list!({}, c)).nodes, []);
		});
	} finally {
		await k.close();
	}
});
it("board import preserves stages and refuses invalid states", () => {
	assert.equal(boardRows([{ title: "Plan", stage: 1 }], [])[0].stage, 1);
	assert.throws(() => boardRows([{ title: "Plan", stage: 4 }], []));
});

it("grouped updates are atomic and linked nodes cannot be erased by undo", async () => {
	const k = await kindServer(
		{ name: spacePlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		Canvas,
		ctx,
	);
	try {
		const user = await k.person("Organizer");
		const thing = await k.thingIn(k.pi);
		await k.role(k.pi, thing, { kind: "person", person: user.person }, "participant");
		await k.holding(user, k.pi, thing, async (ref, c) => {
			const a: Node = { id: "a", revision: 1, x: 0, y: 0, kind: "便签", body: "First", machine: "", points: [] };
			const b: Node = { ...a, id: "b", body: "Second" };
			await ref.put!(a, c);
			await ref.put!(b, c);
			const a2: Node = { ...a, revision: 2, group: "g", x: 100, w: 400, h: 300 };
			const b2: Node = { ...b, revision: 2, group: "g", x: 220 };
			await assert.rejects(ref.updateNodes!({ nodes: [a2, b] }, c));
			assert.deepEqual((await ref.list!({}, c)).nodes, [a, b]);
			await ref.updateNodes!({ nodes: [a2, b2] }, c);
			await ref.connect!({ from: "a", to: "b" }, c);
			await assert.rejects(ref.erase!({ id: "a", revision: 2, expectedEdges: [] }, c));
			assert.deepEqual(await ref.list!({}, c), { nodes: [a2, b2], edges: [{ from: "a", to: "b" }] });
			const links = [{ from: "a", to: "b" }];
			await ref.erase!({ id: "a", revision: 2, expectedEdges: links }, c);
			assert.deepEqual(await ref.list!({}, c), { nodes: [b2], edges: [] });
			const restored = { ...a2, revision: 3 };
			await assert.rejects(ref.restore!({ node: restored, edges: [...links, { from: "a", to: "missing" }] }, c));
			assert.deepEqual(await ref.list!({}, c), { nodes: [b2], edges: [] });
			await ref.restore!({ node: restored, edges: links }, c);
			assert.deepEqual(await ref.list!({}, c), { nodes: [b2, restored], edges: links });
		});
	} finally {
		await k.close();
	}
});

it("preserves archived drawing records but refuses new strokes", async () => {
	const { node, archived } = sampleGraph();
	assert.throws(
		() =>
			applyGraph(archived, { kind: "write", mode: "upsert", nodes: [{ ...archived.nodes[0], id: "new-stroke" }] }),
		/does not create drawing strokes/,
	);
	assert.deepEqual(applyGraph(archived, { kind: "write", mode: "upsert", nodes: [node] }), {
		nodes: [...archived.nodes, node],
		edges: [],
	});
});

function sampleGraph() {
	const node: Node = { kind: "文本", id: "notes", body: "Plan", machine: "", points: [], x: 8, y: 8, revision: 1 };
	const archived = {
		nodes: [{ ...node, kind: "笔画" as const, id: "old", body: "", points: [0, 0, 8, 8] }],
		edges: [],
	};
	return { node, archived };
}
