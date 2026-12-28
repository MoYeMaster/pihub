// Exercises the four Forge release-scope plugins through Roam's real source commands and authenticated API.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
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
import { Kind as Sessions } from "../../../extensions/forge/sessions/contract.ts";
import { UsageQuota, UsageStats } from "../../../extensions/forge/usage/contract.ts";
import { ControlPlugins } from "../plugins/control/contract.ts";

const root = fileURLToPath(new URL("../../../extensions/forge/", import.meta.url));
const plugins = ["git", "sessions", "ui", "usage"] as const;
type Plugin = (typeof plugins)[number];

type SourceAnswer = {
	readonly kind: string;
	readonly failed: boolean;
	readonly restartNeeded?: boolean;
	readonly lines: string[];
};

for (const plugin of plugins) {
	it(`forge.${plugin} installs alone, switches, survives restart and can be reinstalled`, async (t) => {
		let server = await testPi();
		t.after(() => server.close(context));
		await install(server, plugin);
		assert.equal((await forgeRows(server)).length, 1, "no other Forge source was required");
		await state(server, plugin, "loaded");
		await switchPlugin(server, plugin, false);
		await state(server, plugin, "off");
		server = await server.restart(context);
		await state(server, plugin, "off");
		await switchPlugin(server, plugin, true);
		await state(server, plugin, "loaded");
		server = await removeSource(server, plugin);
		assert.deepEqual(await forgeRows(server), [], "source removal unpublishes the plugin");
		await install(server, plugin);
		await state(server, plugin, "loaded");
	});
}

it("calls Git, Usage and Sessions with Forge UI off and keeps the session panel through restart and reinstall", async (t) => {
	let server = await testPi();
	t.after(() => server.close(context));
	for (const plugin of plugins) await install(server, plugin);
	for (const plugin of plugins) await state(server, plugin, "loaded");
	await switchPlugin(server, "ui", false);
	for (const plugin of plugins) await state(server, plugin, plugin === "ui" ? "off" : "loaded");

	const person = await owner(server, context);
	const by = { kind: "person", person: person.person } as const;
	const { workspace, ids } = await server.host.root(async (ctx) => {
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
		const args = { workspace, by, input: {} };
		const ids = {
			git: (await makeThing(things, Git, { ...args, name: "Git" }, ctx)).thing,
			sessions: (await makeThing(things, Sessions, { ...args, name: "Sessions" }, ctx)).thing,
		};
		return { workspace, ids };
	}, context);
	const client = await server.client(person, context);
	const request = { path: "", text: "", version: "" };
	const git = withTicks(await client.get(Git.contract, { workspace, thing: ids.git }, context), "write");
	assert.ok(git);
	assert.equal(JSON.parse(await git.query({ ...request, op: "status" }, context)).empty, true);
	await git.apply({ ...request, op: "init" }, context);
	assert.notEqual(JSON.parse(await git.query({ ...request, op: "status" }, context)).empty, true);
	const sessions = withTicks(await client.get(Sessions.contract, { workspace, thing: ids.sessions }, context), "read");
	assert.ok(sessions);
	assert.equal(JSON.parse(await sessions.disk({}, context)).removed, 0);
	const usage = await client.get(UsageStats, {}, context);
	assert.ok(Array.isArray(JSON.parse(await usage.scan({}, context)).sessions));
	const quota = await client.get(UsageQuota, {}, context);
	assert.equal(typeof JSON.parse(await quota.check({ kind: "unknown", name: "Unknown" }, context)).error, "string");

	server = await server.restart(context);
	await state(server, "ui", "off");
	const reopened = await server.client(await owner(server, context), context);
	const persisted = withTicks(
		await reopened.get(Sessions.contract, { workspace, thing: ids.sessions }, context),
		"read",
	);
	assert.ok(persisted);
	assert.equal(await persisted.scope({}, context), workspace);

	server = await removeSource(server, "sessions");
	assert.ok(!(await forgeRows(server)).some(({ name }) => name === "forge.sessions"));
	await install(server, "sessions");
	const reinstalled = await server.client(await owner(server, context), context);
	const restored = withTicks(
		await reinstalled.get(Sessions.contract, { workspace, thing: ids.sessions }, context),
		"read",
	);
	assert.ok(restored);
	assert.equal(await restored.scope({}, context), workspace);
});

async function testPi(): Promise<TestServer> {
	// An explicit data directory exercises the live plugin roots rather than the runner's fixed test set.
	const dataDir = await mkdtemp(join(tmpdir(), "forge-lifecycle-"));
	try {
		return await testServer({ dataDir }, context);
	} catch (error) {
		await rm(dataDir, { recursive: true, force: true });
		throw error;
	}
}

async function install(server: TestServer, plugin: Plugin): Promise<void> {
	const result = await command<SourceAnswer>(server, "plugin-install", {
		kind: "source",
		source: join(root, plugin),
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

async function removeSource(server: TestServer, plugin: Plugin): Promise<TestServer> {
	const client = await server.client(await owner(server, context), context);
	const control = await client.get(ControlPlugins, {}, context, { follow: ["sources"] });
	const name = `forge.${plugin}`;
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

async function switchPlugin(server: TestServer, plugin: Plugin, on: boolean): Promise<void> {
	const result = await command<SwitchAnswer>(server, "plugin-switch", { plugins: [`forge.${plugin}`], on });
	assert.equal(result.ok, true, result.lines.join("\n"));
}

async function forgeRows(server: TestServer) {
	const listed = await command<PluginListAnswer>(server, "plugin-list", null);
	return listed.plugins.filter(({ name }) => name.startsWith("forge."));
}

async function state(server: TestServer, plugin: Plugin, expected: "loaded" | "off"): Promise<void> {
	const row = (await forgeRows(server)).find(({ name }) => name === `forge.${plugin}`);
	assert.equal(row?.state, expected, JSON.stringify(row));
}

async function command<T>(server: TestServer, name: string, args: JsonValue): Promise<T> {
	const command = (await server.host.registry(ServerCommands, context)).value.get(name);
	assert.ok(command, name);
	// Roam's owner command registry has JSON replies; the caller checks the fields of the named command.
	return (await command.run(context, args)) as T;
}
