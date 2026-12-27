import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { kindServer } from "@earendil-works/pi-roam/v1/testing";
import { Canvas, type Node } from "../canvas.ts";
import { csvRows } from "../csv.ts";
import { boardRows, nodesOf } from "../legacy.ts";
import { projectPlugin } from "../plugin.ts";
import server from "../server.ts";

it("canvas refuses lost updates, retains attachments and supports erasing just a node", async () => {
	const k = await kindServer(
		{ name: projectPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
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
				body: "test.png",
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
			assert.equal(scene.nodes[0].body, "test.png");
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
it("legacy canvas import validates coordinates and skips existing objects", () => {
	const old = [
		{ id: "a", type: "text", text: "Hello", x: 45, y: 60 },
		{ id: "b", type: "pen", points: "2,3 4,5", x: 0, y: 0 },
	];
	const rows = nodesOf(old, []);
	assert.deepEqual(rows[1].points, [2, 3, 4, 5]);
	assert.deepEqual(nodesOf(old, rows), []);
	assert.throws(() => nodesOf([{ ...old[1], points: "bad" }], []));
});
it("board import preserves stages and refuses invalid states", () => {
	assert.equal(boardRows([{ title: "Plan", stage: 1 }], [])[0].stage, 1);
	assert.throws(() => boardRows([{ title: "Plan", stage: 4 }], []));
});
it("CSV handles quotes and Chinese text", () => assert.deepEqual(csvRows('名称,"文字,字段"'), [["名称", "文字,字段"]]));
