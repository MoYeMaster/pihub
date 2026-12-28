// The two public Git entry points share a real project and work with no Forge UI source.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, watch, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, TEST_MODEL_PROVIDER, testHarness, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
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

it("records native writes from a session worker after an answer or a stop, without a browser", async (test) => {
	const plugin = fileURLToPath(new URL("../", import.meta.url));
	const server = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER], leaveOut: ["git", "ssh"] }, context);
	let harness: Awaited<ReturnType<typeof testHarness>> | undefined;
	test.after(async () => {
		try { await harness?.close(context); } finally { await server.close(context); }
	});
	const person = await owner(server, context);
	const by = { kind: "person", person: person.person } as const;
	const location = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const { workspace } = await makeWorkspace(things, Project, { workspace: pi, name: "Git location", input: { folder: server.home }, by }, ctx);
		const { location } = await nearestDefaults(workspace, ctx);
		assert.equal(location?.kind, "folder");
		const defaults = await ctx.get(OneThing, { kind: SessionDefaultsKind.name });
		const thing = ids.thing(await until(defaults.thing, (id) => id !== "", within("defaults", ctx)), SessionDefaultsKind);
		const ref = await ctx.get(SessionDefaultsKind.contract, { workspace: pi, thing });
		const edit = withTicks(ref, "edit");
		assert.ok(edit);
		await edit.setFields({ location }, ctx);
		return location.location;
	}, context);
	execFileSync("git", ["init", "--quiet"], { cwd: location.folder });
	const builtIn = (name: string) => fileURLToPath(new URL(`../../../../apps/roam/plugins/${name}/`, import.meta.url));
	harness = await testHarness(server, { plugins: [plugin, builtIn("tools"), builtIn("environments")], location }, context);
	const metadata = join(location.folder, ".git", "forge-ui-dialogues.json");
	const saved = () => {
		const changes = watch(join(location.folder, ".git"), { signal: AbortSignal.timeout(15_000) });
		const waiting = (async () => {
			for await (const change of changes) if (change.filename === "forge-ui-dialogues.json") return;
		})();
		void waiting.catch(() => {});
		return waiting;
	};
	const firstSave = saved();
	harness.respond([
		fauxAssistantMessage([fauxToolCall("write", { path: "native.txt", content: "native write\n" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("done")]),
	]);
	assert.equal((await harness.ask("Track a native write", context)).status, "done");
	assert.deepEqual(harness.results().map(({ tool, isError }) => [tool, isError]), [["write", false]]);
	await firstSave;
	const summaries = async () => {
		const state = JSON.parse(await readFile(metadata, "utf8")) as { records: Record<string, { title: string; additions: number }> };
		return Object.values(state.records).map(({ title, additions }) => [title, additions]);
	};
	assert.deepEqual(await summaries(), [["Track a native write", 1]]);

	const secondSave = saved();
	const answering = Promise.withResolvers<void>();
	harness.respond([
		fauxAssistantMessage([fauxToolCall("write", { path: "stopped.txt", content: "before stop\n" })], { stopReason: "toolUse" }),
		async (_messages, options) => {
			const signal = options?.signal;
			assert.ok(signal);
			answering.resolve();
			if (!signal.aborted) await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
			return fauxAssistantMessage([], { stopReason: "aborted" });
		},
	]);
	const pending = harness.ask("Track an interrupted run", context);
	void pending.catch(() => {});
	const root = await (await harness.harness(context)).durable.root(context);
	await answering.promise;
	await root.abort(context);
	assert.equal((await pending).status, "unanswered");
	await secondSave;
	const expected = [["Track a native write", 1], ["Track an interrupted run", 1]];
	assert.deepEqual(await summaries(), expected);
	const client = await server.client(person, context);
	const visible = await client.root(async (ctx) => {
		const git = await ctx.get(ProjectGit, { workspace: harness!.workspace, ...location });
		const list = JSON.parse(await git.query({ op: "dialogue-list", path: "", text: "", version: "" }, ctx)) as {
			results: { title: string; additions: number }[];
		};
		return list.results.map(({ title, additions }) => [title, additions]);
	}, context);
	assert.deepEqual(visible, expected);
	assert.deepEqual(harness.errors, []);
	assert.deepEqual(server.errors, []);
});
