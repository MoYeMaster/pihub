// Exercises the current Forge and Pigdev sources through Roam's real source commands and authenticated API.
import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type JsonValue, until, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	makeThing,
	makeWorkspace,
	OneThing,
	type PluginListAnswer,
	ServerCommands,
	type SwitchAnswer,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { owner, type TestServer, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Kind as Git } from "../../../extensions/forge/git/contract.ts";
import { UsageQuota, UsageStats } from "../../../extensions/forge/usage/contract.ts";
import { ControlPlugins } from "../plugins/control/contract.ts";

const root = fileURLToPath(new URL("../../../extensions/", import.meta.url));
const standalone = ["explorer", "git", "space", "ui", "usage"].map((plugin) => ({
	name: `forge.${plugin}`,
	source: join("forge", plugin),
}));
const editor = "forge.editor";
const languages = ["godotscript", "html-css", "javascript-typescript", "json", "yaml"].map((name) => `pigdev.${name}`);

type SourceAnswer = {
	readonly kind: string;
	readonly failed: boolean;
	readonly restartNeeded?: boolean;
	readonly lines: string[];
};

for (const { name, source } of standalone) {
	it(`${name} installs alone, switches, survives restart and can be reinstalled`, async (t) => {
		let server = await testServer({}, context);
		t.after(() => server.close(context));
		await install(server, source);
		assert.equal((await forgeRows(server)).length, 1, "no other Forge source was required");
		await state(server, name, "loaded");
		await switchPlugin(server, name, false);
		await state(server, name, "off");
		server = await server.restart(context);
		await state(server, name, "off");
		await switchPlugin(server, name, true);
		await state(server, name, "loaded");
		server = await removeSource(server, name);
		assert.deepEqual(await forgeRows(server), [], "source removal unpublishes the plugin");
		await install(server, source);
		await state(server, name, "loaded");
	});
}

it("installs the Editor source and switches each Pigdev language independently across a restart", async (t) => {
	let server = await testServer({}, context);
	t.after(() => server.close(context));
	await install(server, ".");
	assert.deepEqual((await forgeRows(server)).map(({ name }) => name).sort(), [editor, ...languages].sort());
	for (const name of [editor, ...languages]) await state(server, name, "loaded");
	for (const name of languages) {
		await switchPlugin(server, name, false);
		await state(server, name, "off");
		await state(server, editor, "loaded");
	}
	await switchPlugin(server, editor, false);
	server = await server.restart(context);
	for (const name of [editor, ...languages]) await state(server, name, "off");
	for (const name of [editor, ...languages]) {
		await switchPlugin(server, name, true);
		await state(server, name, "loaded");
	}
	server = await removeSource(server, editor);
	assert.deepEqual(await forgeRows(server), []);
	await install(server, ".");
	for (const name of [editor, ...languages]) await state(server, name, "loaded");
});

it("calls Git and Usage with Forge UI off and keeps Git state through restart and reinstall", async (t) => {
	let server = await testServer({}, context);
	t.after(() => server.close(context));
	for (const { source } of standalone) await install(server, source);
	for (const { name } of standalone) await state(server, name, "loaded");
	await switchPlugin(server, "forge.ui", false);
	for (const { name } of standalone) await state(server, name, name === "forge.ui" ? "off" : "loaded");

	const person = await owner(server, context);
	const by = { kind: "person", person: person.person } as const;
	const { workspace, thing } = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const device = await ctx.get(OneThing, { kind: ThisDevice.name });
		// OneThing was read for the This Device kind, which implements Machine.
		const machine = (await until(device.thing, (id) => id !== "", within("This device is ready", ctx))) as MachineId;
		const { workspace } = await makeWorkspace(
			things,
			Project,
			{
				workspace: await things.pi({}, ctx),
				name: "Headless project",
				by,
				input: { machine, folder: server.home },
			},
			ctx,
		);
		const { thing } = await makeThing(things, Git, { workspace, by, input: {}, name: "Git" }, ctx);
		return { workspace, thing };
	}, context);
	const client = await server.client(person, context);
	const request = { path: "", text: "", version: "" };
	const git = withTicks(await client.get(Git.contract, { workspace, thing }, context), "write");
	assert.ok(git);
	assert.equal(JSON.parse(await git.query({ ...request, op: "status" }, context)).empty, true);
	await git.apply({ ...request, op: "init" }, context);
	assert.notEqual(JSON.parse(await git.query({ ...request, op: "status" }, context)).empty, true);
	const usage = await client.get(UsageStats, {}, context);
	assert.ok(Array.isArray(JSON.parse(await usage.scan({}, context)).sessions));
	const quota = await client.get(UsageQuota, {}, context);
	assert.equal(typeof JSON.parse(await quota.check({ kind: "unknown", name: "Unknown" }, context)).error, "string");

	server = await server.restart(context);
	await state(server, "forge.ui", "off");

	async function assertGitPersists() {
		const client = await server.client(await owner(server, context), context);
		const held = withTicks(await client.get(Git.contract, { workspace, thing }, context), "read");
		assert.ok(held);
		assert.notEqual(JSON.parse(await held.query({ ...request, op: "status" }, context)).empty, true);
	}
	await assertGitPersists();
	server = await removeSource(server, "forge.git");
	assert.ok(!(await forgeRows(server)).some(({ name }) => name === "forge.git"));
	await install(server, join("forge", "git"));
	await assertGitPersists();
});

async function install(server: TestServer, source: string): Promise<void> {
	const result = await command<SourceAnswer>(server, "plugin-install", {
		kind: "source",
		source: join(root, source),
		turnOn: [],
	});
	assert.equal(
		result.kind,
		"installed",
		[...result.lines, ...server.errors.flatMap((error) => (error.kind === "sources" ? [error.error] : []))].join(
			"\n",
		),
	);
	assert.equal(result.failed, false, result.lines.join("\n"));
}

async function removeSource(server: TestServer, name: string): Promise<TestServer> {
	const client = await server.client(await owner(server, context), context);
	const control = await client.get(ControlPlugins, {}, context, { follow: ["sources"] });
	const { rows } = await until(
		control.sources,
		(list) => list.rows.some((row) => row.plugins.some((declared) => declared === name)),
		within(`source for ${name} observed`, context),
	);
	const found = rows.find((row) => row.plugins.some((declared) => declared === name));
	assert.ok(found);
	const result = await command<SourceAnswer>(server, "plugin-remove", { source: found.source });
	assert.equal(result.kind, "changed", result.lines.join("\n"));
	// Roam defers removal of live Windows junctions until a restart.
	if (result.restartNeeded === true) return server.restart(context);
	assert.equal(result.failed, false, result.lines.join("\n"));
	return server;
}

async function switchPlugin(server: TestServer, name: string, on: boolean): Promise<void> {
	const result = await command<SwitchAnswer>(server, "plugin-switch", { plugins: [name], on });
	assert.equal(result.ok, true, result.lines.join("\n"));
}

async function forgeRows(server: TestServer) {
	const listed = await command<PluginListAnswer>(server, "plugin-list", null);
	return listed.plugins.filter(({ name }) => name.startsWith("forge.") || name.startsWith("pigdev."));
}

async function state(server: TestServer, name: string, expected: "loaded" | "off"): Promise<void> {
	const row = (await forgeRows(server)).find((row) => row.name === name);
	assert.equal(row?.state, expected, JSON.stringify(row));
}

async function command<T>(server: TestServer, name: string, args: JsonValue): Promise<T> {
	const command = (await server.host.registry(ServerCommands, context)).value.get(name);
	assert.ok(command, name);
	// Roam's owner command registry has JSON replies; the caller checks the fields of the named command.
	return (await command.run(context, args)) as T;
}
