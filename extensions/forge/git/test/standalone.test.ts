// The two public Git entry points share a real project and work with no Forge UI source.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { owner, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Kind, ProjectGit, type Input } from "../contract.ts";

it("serves native Git things and ProjectGit without Forge UI", async (test) => {
	// The source folder is called git; omit Roam's homonymous Chord folder for this case.
	const server = await testServer({ plugins: [fileURLToPath(new URL("../", import.meta.url))], leaveOut: ["git", "ssh"] }, context);
	test.after(() => server.close(context));
	const person = await owner(server, context);
	await writeFile(join(server.home, "sample.txt"), "not staged\n");
	const { workspace, thing, location } = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const by = { kind: "person", person: person.person } as const;
		const { workspace } = await makeWorkspace(things, Project, {
			workspace: pi, name: "Git project", input: { folder: server.home }, by,
		}, ctx);
		const { thing } = await makeThing(things, Kind, { workspace, name: "Git", input: {}, by }, ctx);
		const { location } = await nearestDefaults(workspace, ctx);
		assert.equal(location?.kind, "folder");
		return { workspace, thing, location: location.location };
	}, context);
	const client = await server.client(person, context);
	await client.root(async (ctx) => {
		const query: Input = { op: "status", path: "", text: "", version: "" };
		const panel = await ctx.get(Kind.contract, { workspace, thing });
		const project = await ctx.get(ProjectGit, { workspace, ...location });
		const read = withTicks(panel, "read");
		const write = withTicks(panel, "write");
		assert.ok(read && write);
		assert.deepEqual(JSON.parse(await read.query(query, ctx)), { root: location.folder, empty: true, writable: true });
		assert.deepEqual(JSON.parse(await project.query(query, ctx)), { root: location.folder, empty: true, writable: true });
		assert.deepEqual(JSON.parse(await write.apply({ ...query, op: "init" }, ctx)), { ok: true, writable: true });
		const status = JSON.parse(await project.query(query, ctx));
		assert.deepEqual(status.files, [{ file: "sample.txt", index: "?", tree: "?" }]);
		assert.deepEqual(JSON.parse(await read.query(query, ctx)), status);
		assert.deepEqual(JSON.parse(await project.apply({ ...query, op: "stage", path: "sample.txt", version: status.token }, ctx)),
			{ ok: true, writable: true });
		assert.deepEqual(JSON.parse(await read.query(query, ctx)).files, [{ file: "sample.txt", index: "A", tree: " " }]);
	}, context);
	assert.deepEqual(server.errors, []);
});
