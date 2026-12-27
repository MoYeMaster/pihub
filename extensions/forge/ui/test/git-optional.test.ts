// A full page proves optional Git presentation and native fallbacks across real plugin switches.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type PluginName } from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, ServerCommands, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { BROWSER_SKIP, DESKTOP, ids, openPage, owner, targetPath, type TestServer } from "@earendil-works/pi-roam/v1/testing";

const ui = fileURLToPath(new URL("../", import.meta.url));
const git = process.env.FORGE_GIT_TEST_PLUGIN;
const explorer = process.env.FORGE_EXPLORER_TEST_PLUGIN;
const createFile = 'button[aria-label="新建文件"]';
const files = '[data-forge-sidebar-section="forge.ui.files"]';
const row = `${files} .forge-ui-file-row`;
const preview = '.forge-ui-file-preview[aria-label="sample.txt"]';
const branch = '[aria-label^="切换 Git 分支："]';
const badge = `${files} [data-git-mark="added"]`;

it("opens and refreshes a project file with no Git plugin", { skip: BROWSER_SKIP, timeout: 20000 }, async (test) => {
	const { browser, path, open, sample } = await projectPage(test, []);
	await open(path);
	await browser.click(row);
	await browser.wait(`document.querySelector(${JSON.stringify(`${preview} pre`)})?.textContent === "first\\n"`);
	await writeFile(sample, "second\n");
	await browser.click(`${preview} button`);
	await browser.wait(`document.querySelector(${JSON.stringify(`${preview} pre`)})?.textContent === "second\\n"`);
	assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(branch)}) === null`), true);
	assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(badge)}) === null`), true);
});

it("keeps file browsing but withdraws writes when Explorer is switched off", {
	skip: BROWSER_SKIP || (!explorer && "set FORGE_EXPLORER_TEST_PLUGIN to a forge.explorer source directory"),
	timeout: 25000,
}, async (test) => {
	assert.ok(explorer);
	const { browser, server, path, open } = await projectPage(test, [explorer]);
	await open(path);
	await browser.wait(`document.querySelector(${JSON.stringify(`${createFile}:enabled`)}) !== null`);
	await switchPlugin(server, ids.plugin("forge.explorer"), false);
	await browser.wait(`document.querySelector(${JSON.stringify(`${createFile}:disabled`)}) !== null`);
	await browser.click(row);
	await browser.wait(`document.querySelector(${JSON.stringify(`${preview} pre`)})?.textContent === "first\\n"`);
});

it("composes Git contributions without coupling either plugin's switch", {
	skip: BROWSER_SKIP || (!git && "set FORGE_GIT_TEST_PLUGIN to a forge.git source directory"),
	timeout: 25000,
}, async (test) => {
	assert.ok(git);
	const { browser, server, path, open } = await projectPage(test, [git]);
	execFileSync("git", ["init", "--initial-branch=main"], { cwd: server.home });
	await open(path);
	await browser.wait(`document.querySelector(${JSON.stringify(branch)}) !== null && document.querySelector(${JSON.stringify(badge)}) !== null`);
	await browser.click('[aria-label="切换侧栏工具"]');
	const menu = '[role="menu"][data-open] [role="menuitem"]';
	const gitItem = `[...document.querySelectorAll(${JSON.stringify(menu)})].find((item) => item.textContent.trim() === "Git 管理")`;
	await browser.wait(`${gitItem} !== undefined`);
	const itemId = await browser.evaluate<string>(`${gitItem}.id`);
	await browser.click(`[id=${JSON.stringify(itemId)}]`);
	await browser.wait(`document.querySelector('[data-forge-sidebar-section="forge.git.sidebar"]:not([hidden])') !== null`);

	await switchPlugin(server, ids.plugin("forge.git"), false);
	await browser.wait(`document.querySelector(${JSON.stringify(`${files}:not([hidden]) .forge-ui-file-row`)}) !== null && document.querySelector(${JSON.stringify(branch)}) === null`);
	await browser.click(row);
	await browser.wait(`document.querySelector(${JSON.stringify(`${preview} pre`)})?.textContent === "first\\n"`);

	await switchPlugin(server, ids.plugin("forge.git"), true);
	await browser.wait(`document.querySelector(${JSON.stringify(branch)}) !== null`);
	await switchPlugin(server, ids.plugin("forge.ui"), false);
	await browser.wait(`document.querySelector('[data-coding-rail]:not(.forge-ui-rail)') !== null`);
	assert.equal(await browser.evaluate("document.querySelector('.forge-ui-rail') === null"), true);
});

async function projectPage(test: TestContext, otherPlugins: readonly string[]) {
	const page = await openPage({
		plugins: [], as: owner, viewport: DESKTOP, leaveOut: ["ssh"],
		ownServer: "uses a project folder that belongs to this server and may switch plugins",
	}, context);
	test.after(async () => {
		await page.close(context);
		assert.deepEqual(page.server.errors, []);
		assert.deepEqual(page.server.pageErrors, []);
	});
	const install = (await page.server.host.registry(ServerCommands, context)).value.get("plugin-install");
	assert.ok(install);
	for (const source of [ui, ...otherPlugins]) {
		const result = await install.run(context, { kind: "source", source, turnOn: [] });
		assert.ok(result && typeof result === "object" && "kind" in result && result.kind === "installed", JSON.stringify(result));
	}
	const sample = join(page.server.home, "sample.txt");
	await writeFile(sample, "first\n");
	const path = await page.server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const { workspace } = await makeWorkspace(things, Project, {
			workspace: pi, name: "Git optional", input: { folder: page.server.home }, by: { kind: "person", person: page.as.person },
		}, ctx);
		return targetPath([pi, workspace], { kind: "workspace", workspace }, { kind: "app", app: CodingApp });
	}, context);
	await page.browser.call("Page.addScriptToEvaluateOnNewDocument", { source: `
		window.forgeLoadFailures = [];
		const report = console.error;
		console.error = (...args) => {
			if (args[0] === "chord page:" && args[1]?.kind === "plugins")
				window.forgeLoadFailures.push(...args[1].failed.map(({ plugin, error }) => ({ plugin, error: String(error) })));
			report(...args);
		};
	` });
	return { ...page, path, sample, async open(address: string) {
		await page.open(address);
		await page.browser.wait("window.forgeLoadFailures.length > 0 || document.querySelector('.forge-ui-rail') !== null");
		assert.deepEqual(await page.browser.evaluate("window.forgeLoadFailures"), []);
	} };
}

async function switchPlugin(server: TestServer, name: PluginName, on: boolean) {
	const { plugins } = (await server.host.registry(ServerRuntime, context)).value;
	const answer = await plugins.change({ kind: "switch", request: { plugins: [name], on } }, context);
	assert.equal(answer.kind, "delivered", JSON.stringify(answer));
}
