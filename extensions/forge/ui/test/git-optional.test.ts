// A full page proves the sidebar's native views and optional Git presentation across real plugin switches.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type PluginName } from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { makeWorkspace, ServerCommands, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { BROWSER_SKIP, type Browser, DESKTOP, ids, openPage, owner, targetPath, type TestServer } from "@earendil-works/pi-roam/v1/testing";

const ui = fileURLToPath(new URL("../", import.meta.url));
const editorSuite = fileURLToPath(new URL("../../../", import.meta.url));
const git = process.env.FORGE_GIT_TEST_PLUGIN;
const explorer = process.env.FORGE_EXPLORER_TEST_PLUGIN;
const createFile = 'button[aria-label="新建文件"]';
const files = '[data-forge-sidebar-section="forge.ui.files"]';
const row = `${files} .forge-ui-file-row`;
const preview = '.forge-ui-file-preview[aria-label="sample.txt"]';
const branch = '[aria-label^="切换 Git 分支："]';
const badge = `${files} [data-git-mark="added"]`;
const activity = (id: string) => `[data-forge-activity="${id}"]`;
const panel = (id: string) => `[data-forge-activity-panel="${id}"]:not([hidden])`;
const nativePlugins = `${panel("plugins")} [data-chrome-plugins]`;

async function openFiles(browser: Browser) {
	await browser.click(activity("files"));
	await browser.wait(`document.querySelector('${panel("files")} ${row}') !== null`);
}

it("opens native plugin details in their activity pane without leaving the project", { skip: BROWSER_SKIP, timeout: 20000 }, async (test) => {
	const { browser, path, open } = await projectPage(test, []);
	await open(path);
	const address = await browser.evaluate("location.href");
	await browser.click(activity("plugins"));
	await browser.wait(`document.querySelector(${JSON.stringify(nativePlugins)}) !== null`);
	await browser.click(`${nativePlugins} a[href*="/plugin/forge.ui?"]`);
	await browser.wait(`document.querySelector('${panel("plugins")} [data-chrome-plugin-view]') !== null`);
	assert.equal(await browser.evaluate("location.href"), address);
	await browser.click(`${panel("plugins")} [data-chrome-plugin-up]`);
	await browser.wait(`document.querySelector(${JSON.stringify(nativePlugins)}) !== null`);
	await browser.click(activity("files"));
	await browser.wait(`document.querySelector('${panel("files")} ${row}') !== null`);
});

it("configures activity bar and shortcut card visibility in workspace layout settings", {
	skip: BROWSER_SKIP, timeout: 25000,
}, async (test) => {
	const { browser, path, open } = await projectPage(test, []);
	await open(path);
	await browser.click('.forge-ui-foot [aria-label="设置"]');
	await browser.wait(`[...document.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent.trim() === "工作台布局")`);
	await browser.evaluate(`([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.trim() === "工作台布局")?.click(), true)`);
	await browser.wait(`document.querySelector('[data-forge-activity-visibility="conversations"]') !== null`);
	await browser.click('[data-forge-activity-visibility="conversations"]');
	await browser.wait(`document.querySelector('[data-forge-activity="conversations"]') === null`);
	await browser.click('[data-forge-shortcut-visibility="pi.radius."]');
	await browser.click('.forge-ui-settings-frame [data-sheet-close]');
	await browser.wait(`document.querySelector('[data-forge-settings-page="layout"]') === null`);
	await browser.click('.forge-ui-settings-frame [data-sheet-close]');
	await browser.wait(`document.querySelector('[data-forge-settings-page]') === null`);
	await browser.click('.forge-ui-foot [aria-label="快捷条目"]');
	await browser.wait(`document.querySelector('.forge-ui-shortcut-card') !== null`);
	assert.equal(await browser.evaluate(`document.querySelector('.forge-ui-shortcut-card [data-forge-menu-area="shortcut-group"][data-forge-menu-id="pi.radius."]') === null`), true);
});

it("shows the project root heading without a collapse control", { skip: BROWSER_SKIP, timeout: 20000 }, async (test) => {
	const { browser, path, open } = await projectPage(test, []);
	await open(path);
	assert.equal(await browser.evaluate(`document.querySelector('[data-forge-activity-panel="items"] .forge-ui-rail-pane-title')?.textContent === "Git optional" && document.querySelector('[data-forge-activity-panel="items"] .forge-ui-rail-pane-toggle') === null`), true);
});

it("toggles the sidebar by pressing the active activity bar button again", { skip: BROWSER_SKIP, timeout: 20000 }, async (test) => {
	const { browser, path, open } = await projectPage(test, []);
	await open(path);
	await openFiles(browser);
	await browser.click(activity("files"));
	await browser.wait(`document.querySelector('[data-coding-sidebar][data-collapsed]') !== null`);
	await browser.click(activity("files"));
	await browser.wait(`document.querySelector('[data-coding-sidebar]:not([data-collapsed])') !== null && document.querySelector('${panel("files")} ${row}') !== null`);
});

it("keeps activity bar destinations usable while the sidebar is collapsed", { skip: BROWSER_SKIP, timeout: 20000 }, async (test) => {
	const { browser, path, open } = await projectPage(test, []);
	await open(path);
	const before = await browser.evaluate<number[]>(`(() => { const project = document.querySelector('button[aria-label="切换项目"]').getBoundingClientRect(); const activity = document.querySelector('[data-forge-activity="items"]').getBoundingClientRect(); return [Math.round(project.x), Math.round(activity.y)]; })()`);
	await browser.click('button[aria-label="收起侧边栏"]');
	await browser.wait(`document.querySelector('[data-coding-sidebar][data-collapsed] [data-forge-activity="files"]') !== null`);
	const after = await browser.evaluate<number[]>(`(() => { const project = document.querySelector('button[aria-label="切换项目"]').getBoundingClientRect(); const activity = document.querySelector('[data-forge-activity="items"]').getBoundingClientRect(); return [Math.round(project.x), Math.round(activity.y)]; })()`);
	assert.deepEqual(after, before);
	assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('[data-coding-sidebar][data-collapsed] [data-coding-compact-top]')).display === "none"`), true);
	assert.equal(await browser.evaluate(`document.querySelector('[data-title-bar] [data-coding-title]') === null`), true);
	assert.equal(await browser.evaluate(`(() => { const button = document.querySelector('[data-coding-sidebar][data-collapsed] [data-forge-activity="files"]'); const box = button.getBoundingClientRect(); const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2); return box.width > 0 && (hit === button || button.contains(hit)); })()`), true);
	await browser.click(activity("files"));
	await browser.wait(`document.querySelector('[data-coding-sidebar]:not([data-collapsed])') !== null && document.querySelector('${panel("files")} ${row}') !== null`);
});

it("shows a new session's actual name as its routed tab title", { skip: BROWSER_SKIP, timeout: 30000 }, async (test) => {
	const { browser, server, as, project, open } = await projectPage(test, []);
	const target = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const { workspace } = await makeWorkspace(things, SessionWorkspace, {
			workspace: project, name: "Named session", input: {}, by: { kind: "person", person: as.person },
		}, ctx);
		return targetPath([pi, project, workspace], { kind: "workspace", workspace }, { kind: "app", app: CodingApp });
	}, context);
	await open(target);
	await browser.wait(`document.querySelector('[data-zone="session"] .forge-ui-tab button[role="tab"] span')?.textContent === "Named session"`);
});

it("keeps fullscreen state after closing all tabs", { skip: BROWSER_SKIP, timeout: 20000 }, async (test) => {
	const { browser, path, open } = await projectPage(test, []);
	await open(path);
	await browser.click('button[aria-label="全屏该标签页"]');
	await browser.wait(`document.querySelector('.forge-ui-start-dock[data-zoom="session"]') !== null`);
	await browser.click('button[aria-label="关闭 聊天"]');
	await browser.wait(`document.querySelector('.forge-ui-start-dock[data-zoom="session"]') !== null && document.querySelector('.forge-ui-start-dock [role="tab"]') === null`);
	await browser.reload();
	await browser.wait(`document.querySelector('.forge-ui-start-dock[data-zoom="session"]') !== null`);
});

it("remembers a fullscreen tab after reloading", { skip: BROWSER_SKIP, timeout: 20000 }, async (test) => {
	const { browser, path, open } = await projectPage(test, []);
	await open(path);
	await browser.click('button[aria-label="全屏该标签页"]');
	await browser.wait(`document.querySelector('.forge-ui-start-dock[data-zoom="session"]') !== null`);
	await browser.reload();
	await browser.wait(`document.querySelector('.forge-ui-start-dock[data-zoom="session"]') !== null`);
});

it("opens file links in the visible fullscreen tab zone", { skip: BROWSER_SKIP, timeout: 20000 }, async (test) => {
	const { browser, path, open } = await projectPage(test, []);
	await open(path);
	await browser.click('button[aria-label="全屏该标签页"]');
	await browser.wait(`document.querySelector('.forge-ui-start-dock[data-zoom="session"]') !== null`);
	await openFiles(browser);
	await browser.click(row);
	await browser.wait(`document.querySelector('[data-zone="session"] .forge-ui-file-preview[aria-label="sample.txt"] pre')?.textContent === "first\\n"`);
	assert.equal(await browser.evaluate(`document.querySelector('[data-zone="workspace"] [data-forge-project-tab="file"]') === null`), true);
});

it("opens and refreshes a project file with no Git plugin", { skip: BROWSER_SKIP, timeout: 20000 }, async (test) => {
	const { browser, path, open, sample } = await projectPage(test, []);
	await open(path);
	await openFiles(browser);
	await browser.click(row);
	await browser.wait(`document.querySelector(${JSON.stringify(`${preview} pre`)})?.textContent === "first\\n"`);
	await writeFile(sample, "second\n");
	await browser.click(`${preview} button`);
	await browser.wait(`document.querySelector(${JSON.stringify(`${preview} pre`)})?.textContent === "second\\n"`);
	assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(branch)}) === null`), true);
	assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(badge)}) === null`), true);
});

it("puts Save before the project tabs and the code directly below them", { skip: BROWSER_SKIP, timeout: 35000 }, async (test) => {
	const { browser, path, open, sample } = await projectPage(test, [editorSuite]);
	await open(path);
	await openFiles(browser);
	await browser.click(row);
	const save = '[data-zone="workspace"] .forge-ui-editor-save-slot button';
	const code = `document.querySelector(${JSON.stringify(`${preview} [data-forge-editor]`)})?.shadowRoot?.querySelector('.cm-editor')`;
	await browser.wait(`document.querySelector(${JSON.stringify(save)}) !== null && Boolean(${code})`);
	assert.deepEqual(await browser.evaluate(`(() => {
		const save = document.querySelector(${JSON.stringify(save)});
		const bar = save.closest('.forge-ui-start-tabs');
		const tab = bar.querySelector('[role="tab"][aria-selected="true"]');
		const editor = ${code};
		return [save.getBoundingClientRect().right <= tab.getBoundingClientRect().left,
			Math.abs(tab.getBoundingClientRect().bottom - editor.getBoundingClientRect().top) < 1];
	})()`), [true, true]);
	await browser.evaluate(`(${code}).querySelector('.cm-content').focus()`);
	await browser.call("Input.insertText", { text: "edited " });
	await browser.wait(`!document.querySelector(${JSON.stringify(save)}).disabled`);
	await browser.click(save);
	await browser.wait(`document.querySelector(${JSON.stringify(save)}).disabled && !document.querySelector(${JSON.stringify(preview)}).querySelector('[data-forge-editor-dirty]')`);
	assert.match(await readFile(sample, "utf8"), /edited /);
});

it("keeps file browsing but withdraws writes when Explorer is switched off", {
	skip: BROWSER_SKIP || (!explorer && "set FORGE_EXPLORER_TEST_PLUGIN to a forge.explorer source directory"),
	timeout: 25000,
}, async (test) => {
	assert.ok(explorer);
	const { browser, server, path, open } = await projectPage(test, [explorer]);
	await open(path);
	await openFiles(browser);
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
	await openFiles(browser);
	await browser.wait(`document.querySelector(${JSON.stringify(branch)}) !== null && document.querySelector(${JSON.stringify(badge)}) !== null`);
	await browser.click(activity("git"));
	const gitPanel = `${panel("git")} [data-forge-sidebar-section="forge.git.sidebar"]`;
	await browser.wait(`document.querySelector(${JSON.stringify(gitPanel)}) !== null`);

	await switchPlugin(server, ids.plugin("forge.git"), false);
	await browser.wait(`document.querySelector(${JSON.stringify(gitPanel)}) === null && document.querySelector(${JSON.stringify(branch)}) === null`);
	await browser.click(activity("files"));
	await browser.wait(`document.querySelector(${JSON.stringify(`${panel("files")} ${row}`)}) !== null`);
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
	// The editor suite is a source rooted above Forge UI; Pi refuses an overlapping pair of sources.
	const uiSource = otherPlugins.includes(editorSuite) ? join(dirname(page.server.home), "forge-ui-source") : ui;
	if (uiSource !== ui) {
		await cp(ui, uiSource, { recursive: true, filter: (path) => !["test", "node_modules"].includes(basename(path)) });
	}
	for (const source of [uiSource, ...otherPlugins]) {
		const result = await install.run(context, { kind: "source", source, turnOn: [] });
		assert.ok(result && typeof result === "object" && "kind" in result && result.kind === "installed", JSON.stringify(result));
	}
	const sample = join(page.server.home, "sample.txt");
	await writeFile(sample, "first\n");
	const { path, root, project } = await page.server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const { workspace } = await makeWorkspace(things, Project, {
			workspace: pi, name: "Git optional", input: { folder: page.server.home }, by: { kind: "person", person: page.as.person },
		}, ctx);
		return { path: targetPath([pi, workspace], { kind: "workspace", workspace }, { kind: "app", app: CodingApp }), root: pi, project: workspace };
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
	return { ...page, path, root, project, sample, async open(address: string) {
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
