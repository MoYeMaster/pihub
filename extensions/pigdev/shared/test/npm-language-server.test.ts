// Checks cache selection and on-demand behavior without running npm.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { npmProviders } from "../npm-language-server.ts";

it("resolves without installing and never launches a project-local executable", async (test) => {
	const previous = process.env.FORGE_EDITOR_AUTO_INSTALL;
	process.env.FORGE_EDITOR_AUTO_INSTALL = "0";
	test.after(() => {
		if (previous === undefined) delete process.env.FORGE_EDITOR_AUTO_INSTALL;
		else process.env.FORGE_EDITOR_AUTO_INSTALL = previous;
	});
	const root = await mkdtemp(join(tmpdir(), "pigdev-tools-"));
	test.after(() => rm(root, { recursive: true, force: true }));
	const dataDir = join(root, "data");
	const workspacePath = join(root, "project");
	const name = "test-tool";
	const workspaceModules = join(workspacePath, "node_modules", name);
	await mkdir(workspaceModules, { recursive: true });
	await writeFile(join(workspaceModules, "start.js"), "");
	const modules = join(dataDir, "forge-editor", name, "node_modules");
	const cachedCli = join(modules, name, "start.js");
	const tool = {
		cache: name,
		packages: ["test-tool@1.0.0"],
		permissions: "workspace-read" as const,
		servers: (modules: string) => [
			{ languageId: "example", extensions: ["txt"], cli: join(modules, name, "start.js") },
		],
	};
	const input = { workspacePath, path: join(workspacePath, "doc.txt") };
	const lifetime = new AbortController();
	const signal = new AbortController().signal;
	const [provider] = npmProviders(dataDir, lifetime.signal, tool);
	const missing = await provider?.resolve(input, signal);
	assert.equal(missing?.rootPath, workspacePath);
	await assert.rejects(async () => missing.launch(signal), /automatic language server installation is disabled/);
	await assert.rejects(async () => missing.launch(signal), /retry in a minute/);

	await mkdir(join(modules, name), { recursive: true });
	await writeFile(cachedCli, "");
	const [reloaded] = npmProviders(dataDir, lifetime.signal, tool);
	const present = await reloaded?.resolve(input, signal);
	assert.ok(present);
	const launch = await present.launch(signal);
	assert.equal(launch.transport, "stdio");
	assert.equal(launch.command, process.execPath);
	assert.deepEqual(launch.args?.slice(0, 3), [
		"--permission",
		`--allow-fs-read=${modules}`,
		`--allow-fs-read=${workspacePath}`,
	]);
	assert.deepEqual(launch.args?.slice(-2), [cachedCli, "--stdio"]);
	lifetime.abort();
	await assert.rejects(async () => present.launch(signal), { name: "AbortError" });
});
