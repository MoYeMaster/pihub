// A real Roam holds the editor as a project owner, stages its save, and detects a stale disk revision.

import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { owner, testServer } from "@earendil-works/pi-roam/v1/testing";
import { EditorFiles } from "../contract.ts";

it("saves a local project file only when its disk revision still matches", async (test) => {
	const server = await testServer(
		{ plugins: [fileURLToPath(new URL("../../../", import.meta.url))], leaveOut: ["ssh"] },
		context,
	);
	test.after(() => server.close(context));
	const person = await owner(server, context);
	const folder = join(server.home, "project");
	await mkdir(folder);
	const path = join(folder, "file.txt");
	const outside = join(server.home, "outside.txt");
	await writeFile(path, "first\r\n");
	await writeFile(outside, "outside");
	const params = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const { workspace } = await makeWorkspace(
			things,
			Project,
			{
				workspace: await things.pi({}, ctx),
				name: "Editor project",
				input: { folder },
				by: { kind: "person", person: person.person },
			},
			ctx,
		);
		const { location } = await nearestDefaults(workspace, ctx);
		assert.equal(location?.kind, "folder");
		return { workspace, machine: location.location.machine };
	}, context);
	const client = await server.client(person, context);
	await client.root(async (ctx) => {
		const editor = await ctx.get(EditorFiles, params);
		const base = await editor.read({ path }, ctx);
		assert.equal(base.kind, "file");
		assert.equal(base.text, "first\r\n");
		await assert.rejects(editor.read({ path: outside }, ctx), /outside the project/);
		await writeFile(path, "external\n");
		const refused = await editor.write({ path, text: "edited\r\n", revision: base.revision }, ctx);
		assert.equal(refused.kind, "conflict");
		assert.equal(refused.current.kind, "file");
		assert.equal(refused.current.text, "external\n");
		assert.equal(await readFile(path, "utf8"), "external\n");
		const saved = await editor.write({ path, text: "edited\r\n", revision: refused.current.revision }, ctx);
		assert.equal(saved.kind, "saved");
		assert.deepEqual(await editor.read({ path }, ctx), {
			kind: "file",
			text: "edited\r\n",
			revision: saved.revision,
		});
		await rm(path);
		assert.deepEqual(await editor.write({ path, text: "next", revision: saved.revision }, ctx), {
			kind: "conflict",
			current: { kind: "missing" },
		});
		const recreated = await editor.write({ path, text: "next", revision: null }, ctx);
		assert.equal(recreated.kind, "saved");
		assert.equal(await readFile(path, "utf8"), "next");
	}, context);
	assert.deepEqual(server.errors, []);
});
