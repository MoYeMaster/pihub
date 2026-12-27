import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { BoardKind } from "../contract.ts";
import { projectPlugin } from "../plugin.ts";
import server from "../server.ts";

let k: KindServer<typeof BoardKind>;
beforeEach(async () => {
	k = await kindServer(
		{ name: projectPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		BoardKind,
		context,
	);
});
afterEach(() => k.close());
it("participant CRUD, concurrent edits and validation", async () => {
	const user = await k.person("Ann");
	const board = await k.thingIn(k.pi);
	await k.role(k.pi, board, { kind: "person", person: user.person }, "participant");
	await k.holding(user, k.pi, board, async (ref, ctx) => {
		await ref.add!({ title: " 任务 ", stage: 0, priority: 3 }, ctx);
		await until(ref.board!, (v) => v.tasks.length === 1, within("task", ctx));
		const task = (await ref.list!({}, ctx)).tasks[0];
		assert.equal(task.title, "任务");
		await ref.change!({ ...task, stage: 2, details: "## Notes", canvas: "/at/w/abc/t/def" }, ctx);
		await assert.rejects(ref.change!({ ...task, stage: 1 }, ctx));
		await assert.rejects(ref.remove!({ id: task.id, revision: task.revision }, ctx));
		await assert.rejects(ref.add!({ title: " ", stage: 0, priority: 1 }, ctx));
		const latest = (await ref.list!({}, ctx)).tasks[0];
		assert.equal(latest.stage, 2);
		assert.equal(latest.details, "## Notes");
		await assert.rejects(ref.change!({ ...latest, session: "https://example.com" }, ctx));
		await ref.remove!({ id: latest.id, revision: latest.revision }, ctx);
		assert.deepEqual((await ref.list!({}, ctx)).tasks, []);
	});
});
it("viewer has no mutation methods", async () => {
	const user = await k.person("Bob");
	const board = await k.thingIn(k.pi);
	await k.role(k.pi, board, { kind: "person", person: user.person }, "viewer");
	await k.holding(user, k.pi, board, async (ref, ctx) => {
		assert.equal(ref.add, undefined);
		assert.equal(ref.change, undefined);
		assert.equal(ref.remove, undefined);
		assert.deepEqual((await ref.list!({}, ctx)).tasks, []);
	});
});
