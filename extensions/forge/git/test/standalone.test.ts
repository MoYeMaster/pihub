// The two public Git entry points share a real project and work with no Forge UI source.
import assert from "node:assert/strict";
import { mkdir, readFile, watch, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import type { FauxResponseFactory } from "@earendil-works/pi-ai";
import { BACKGROUND_CONTEXT as context, awaitWithContext, withAbortSignal, withTicks, Workspace } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Kind, ProjectGit, type Input } from "../contract.ts";
import { journalDirectory } from "../journal.ts";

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
	let server = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER], leaveOut: ["git", "ssh"] }, context);
	let harness: Awaited<ReturnType<typeof testHarness>> | undefined;
	test.after(async () => {
		try { await harness?.close(context); } finally { await server.close(context); }
	});
	const person = await owner(server, context);
	const by = { kind: "person", person: person.person } as const;
	const { location, workspace, pi } = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const { workspace } = await makeWorkspace(things, Project, { workspace: pi, name: "Git location", input: { folder: server.home }, by }, ctx);
		const { location } = await nearestDefaults(workspace, ctx);
		assert.equal(location?.kind, "folder");
		return { location: location.location, workspace, pi };
	}, context);
	const builtIn = (name: string) => fileURLToPath(new URL(`../../../../apps/roam/plugins/${name}/`, import.meta.url));
	harness = await testHarness(server, { plugins: [plugin, builtIn("tools"), builtIn("environments"), builtIn("subagents")], location, settings: "agent thing" }, context);
	// A project worker reads inherited defaults from its session, not directly from the parent project.
	const session = harness.workspace;
	const client = await server.client(person, context);
	await client.root(async (ctx) => {
		const home = withTicks(await ctx.get(Workspace, { workspace: pi }), "move");
		assert.ok(home);
		await home.moveWorkspace({ workspace: session, to: workspace }, ctx);
	}, context);
	const directory = journalDirectory(server.dataDir, location.machine, location.folder);
	await mkdir(directory, { recursive: true });
	const metadata = join(directory, "records.json");
	const saved = (title: string) => {
		const changes = watch(directory, { signal: AbortSignal.timeout(15_000) });
		const waiting = (async () => {
			for await (const change of changes) {
				if (change.filename !== "records.json") continue;
				const state = JSON.parse(await readFile(metadata, "utf8")) as { records: Record<string, { title: string; active?: true }> };
				if (Object.values(state.records).some((record) => record.title === title && !record.active)) return;
			}
		})();
		void waiting.catch(() => {});
		return waiting;
	};
	const firstSave = saved("Track a native write");
	harness.respond([
		fauxAssistantMessage([fauxToolCall("bash", { command: "node -e \"require('fs').writeFileSync('generated.txt', 'generated')\"" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxToolCall("bash", { command: "echo direct > direct.txt" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxToolCall("write", { path: "nested/package-lock.json", content: "{}\n" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxToolCall("write", { path: "native.txt", content: "native write\n" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("done")]),
	]);
	await client.root(async (ctx) => {
		const git = await ctx.get(ProjectGit, { workspace, ...location });
		const list = { op: "dialogue-list", path: "", text: "", version: "" };
		assert.deepEqual(JSON.parse(await git.query(list, ctx)).results, []);
		const changed = Promise.withResolvers<boolean>();
		const bounded = withAbortSignal(AbortSignal.timeout(15_000), ctx);
		const sub = await git.changed.on(({ value }) => changed.resolve(value), bounded);
		try {
			assert.equal((await harness!.ask("Track a native write", context)).status, "done");
			assert.equal(await awaitWithContext(changed.promise, bounded), true);
			const turn = JSON.parse(await git.query({ ...list, path: `${session}:1` }, ctx)).results[0];
			assert.equal(turn.title, "Track a native write");
			assert.ok(turn.last > Number(turn.key.split(":")[2]));
			const changes = JSON.parse(await git.query({ ...list, text: "uncommitted" }, ctx));
			assert.equal(changes.results[0]?.key, turn.key);
			assert.equal(changes.conversations[0]?.additions, 2);
			assert.deepEqual(turn.files.map(({ path }: { path: string }) => path).sort(), ["direct.txt", "native.txt"]);
			const patch = JSON.parse(await git.query({ ...list, op: "dialogue-patch", path: turn.key, text: "native.txt" }, ctx));
			assert.equal(patch.kind, "ready");
			assert.match(patch.output, /\+native write/);
		} finally { sub.stop(); }
	}, context);
	assert.deepEqual(harness.results().map(({ tool, isError }) => [tool, isError]), [["bash", false], ["bash", false], ["write", false], ["write", false]]);
	await firstSave;
	const summaries = async () => {
		const state = JSON.parse(await readFile(metadata, "utf8")) as { records: Record<string, { title: string; additions: number }> };
		return Object.values(state.records).map(({ title, additions }) => [title, additions]);
	};
	assert.deepEqual(await summaries(), [["Track a native write", 2]]);

	const secondSave = saved("Track an interrupted run");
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
	const expected = [["Track a native write", 2], ["Track an interrupted run", 1]];
	assert.deepEqual(await summaries(), expected);
	const visible = await client.root(async (ctx) => {
		const git = await ctx.get(ProjectGit, { workspace, ...location });
		const list = JSON.parse(await git.query({ op: "dialogue-list", path: "", text: "", version: "" }, ctx)) as {
			results: { title: string; additions: number; status?: string }[];
		};
		return list.results.map(({ title, additions, status }) => [title, additions, status]);
	}, context);
	assert.deepEqual(visible, [["Track a native write", 2, undefined], ["Track an interrupted run", 1, "interrupted"]]);
	assert.deepEqual(harness.errors, []);
	assert.deepEqual(server.errors, []);

	await client.root(async (ctx) => {
		const git = await ctx.get(ProjectGit, { workspace, ...location });
		const list = { op: "dialogue-list", path: "", text: "", version: "" };
		await git.query(list, ctx);
		const parentSaved = saved("Write and delegate");
		const childSaved = saved("Write a child file");
		const bounded = withAbortSignal(AbortSignal.timeout(20_000), ctx);
		const respond: FauxResponseFactory = (request) => {
			const last = request.messages.at(-1);
			const content = last?.content;
			const text = typeof content === "string" ? content : content?.flatMap((part) => part.type === "text" ? [part.text] : []).join(" ");
			if (last?.role === "user" && text?.includes("Write a child file")) return fauxAssistantMessage([
				fauxToolCall("write", { path: "child.txt", content: "child write\n" }),
			], { stopReason: "toolUse" });
			if (last?.role === "user" && text?.includes("Write and delegate")) return fauxAssistantMessage([
				fauxToolCall("write", { path: "parent.txt", content: "parent write\n" }),
				fauxToolCall("codemode", { code: 'return await tools.pi__subagents__tools__spawn({ name: "helper", task: "Write a child file", wait: true });' }),
			], { stopReason: "toolUse" });
			return fauxAssistantMessage([fauxText("done")]);
		};
		harness!.respond(Array.from({ length: 12 }, () => respond));
		{
			assert.equal((await harness!.ask("Write and delegate", bounded)).status, "done");
			const tool = harness!.results().find(({ tool }) => tool === "codemode");
			assert.ok(tool && !tool.isError, JSON.stringify(harness!.results()));
			await awaitWithContext(Promise.all([parentSaved, childSaved]), bounded);
			const { results } = JSON.parse(await git.query(list, ctx)) as { results: { key: string; files: { name: string }[] }[] };
			const main = results.find((record) => record.files.some(({ name }) => name === "parent.txt"));
			const child = results.find((record) => record.files.some(({ name }) => name === "child.txt"));
			assert.deepEqual(main?.files.map(({ name }) => name), ["parent.txt"]);
			assert.deepEqual(child?.files.map(({ name }) => name), ["child.txt"]);
			assert.notEqual(main!.key.split(":")[1], child!.key.split(":")[1]);
			const parentView = JSON.parse(await git.query({ ...list, path: `${session}:1` }, ctx)).results.find((record: { key: string }) => record.key === main!.key);
			assert.deepEqual(parentView?.files.map(({ name }: { name: string }) => name).sort(), ["child.txt", "parent.txt"]);
			assert.equal(parentView.aggregate, true);
		}
	}, context);
	await harness.close(context);
	harness = undefined;
	server = await server.restart(context);
	const reopened = await server.client(person, context);
	await reopened.root(async (ctx) => {
		const git = await ctx.get(ProjectGit, { workspace, ...location });
		const list = JSON.parse(await git.query({ op: "dialogue-list", path: "", text: "", version: "" }, ctx)) as {
			results: { key: string; title: string }[];
		};
		const record = list.results.find(({ title }) => title === "Track a native write");
		assert.ok(record);
		const patch = JSON.parse(await git.query({ op: "dialogue-patch", path: record.key, text: "native.txt", version: "" }, ctx)) as {
			kind: string; output: string;
		};
		assert.equal(patch.kind, "ready");
		assert.match(patch.output, /\+native write/);
	}, context);
	assert.deepEqual(server.errors, []);
});
