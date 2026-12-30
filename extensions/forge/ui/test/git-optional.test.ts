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

it("places the tab strip directly below the title bar", { skip: BROWSER_SKIP, timeout: 20000 }, async (test) => {
	const { browser, path, open } = await projectPage(test, []);
	await open(path);
	const gap = await browser.evaluate<number>(`(() => { const title = document.querySelector('[data-title-bar]').getBoundingClientRect(); const screen = document.querySelector('[data-coding-start], [data-coding-project]').getBoundingClientRect(); return Math.round(screen.top - title.bottom); })()`);
	assert.equal(gap, 0);
});

it("drags items and groups freely in the project items tree", { skip: BROWSER_SKIP, timeout: 30000 }, async (test) => {
	const { browser, server, as, project, path, open } = await projectPage(test, []);
	await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		for (const name of ["Alpha item", "Beta item"]) {
			await makeWorkspace(things, SessionWorkspace, {
				workspace: project, name, input: {}, by: { kind: "person", person: as.person },
			}, ctx);
		}
	}, context);
	await open(path);
	for (const name of ["Group A", "Group B"]) {
		await browser.click('button[aria-label="新建组"]');
		await browser.type('.forge-ui-inline-name input', name);
		await browser.enter();
		await browser.wait(`[...document.querySelectorAll('.forge-ui-rail-folder-line button span')].some((item) => item.textContent === ${JSON.stringify(name)})`);
	}
	await browser.wait(`[...document.querySelectorAll('a[data-coding-row]')].filter((item) => /Alpha item|Beta item/.test(item.textContent)).length === 2`);
	const keyOf = async (name: string) => browser.evaluate<string>(`[...document.querySelectorAll('[data-forge-rail-node]')].find((item) => item.textContent.includes(${JSON.stringify(name)})).dataset.forgeRailNode`);
	const beta = await keyOf("Beta item");
	const groupA = await keyOf("Group A");
	const groupB = await keyOf("Group B");
	const node = (key: string) => `document.querySelector('[data-forge-rail-node=${JSON.stringify(key)}]')`;
	const drag = (from: string, to: string, ratio: number) => browser.evaluate(`(() => {
		const source = ${node(from)};
		const target = ${node(to)};
		const box = target.getBoundingClientRect();
		const data = new DataTransfer();
		const point = { bubbles: true, cancelable: true, clientX: box.left + box.width / 2, clientY: box.top + box.height * ${ratio}, dataTransfer: data };
		source.dispatchEvent(new DragEvent('dragstart', point));
		target.dispatchEvent(new DragEvent('dragover', point));
		target.dispatchEvent(new DragEvent('drop', point));
		source.dispatchEvent(new DragEvent('dragend', point));
		return true;
	})()`);
	await drag(beta, groupB, 0.9);
	await browser.wait(`${node(beta)}.getBoundingClientRect().top > ${node(groupB)}.getBoundingClientRect().top`);
	await drag(beta, groupA, 0.1);
	await browser.wait(`${node(beta)}.getBoundingClientRect().top < ${node(groupA)}.getBoundingClientRect().top`);
	await drag(groupB, groupA, 0.5);
	await browser.wait(`${node(groupA)}.closest('[data-forge-rail-folder]').contains(${node(groupB)}.closest('[data-forge-rail-folder]'))`);
	await drag(groupB, groupA, 0.1);
	await browser.wait(`(() => { const a = ${node(groupA)}.closest('[data-forge-rail-folder]'); const b = ${node(groupB)}.closest('[data-forge-rail-folder]'); return !a.contains(b) && b.getBoundingClientRect().top < a.getBoundingClientRect().top; })()`);
});

it("organizes project items as a freely nested tree", { skip: BROWSER_SKIP, timeout: 30000 }, async (test) => {
	const { browser, server, as, project, path, open } = await projectPage(test, []);
	await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		for (const name of ["Alpha item", "Beta item", "Gamma item", "Delta item"]) {
			await makeWorkspace(things, SessionWorkspace, {
				workspace: project, name, input: {}, by: { kind: "person", person: as.person },
			}, ctx);
		}
	}, context);
	await open(path);
	await browser.wait(`[...document.querySelectorAll('a[data-coding-row]')].filter((item) => /Alpha item|Beta item|Gamma item|Delta item/.test(item.textContent)).length === 4`);
	const keyOf = async (name: string) => browser.evaluate<string>(`[...document.querySelectorAll('[data-forge-rail-node]')].find((item) => item.textContent.includes(${JSON.stringify(name)})).dataset.forgeRailNode`);
	const alpha = await keyOf("Alpha item");
	const beta = await keyOf("Beta item");
	const gamma = await keyOf("Gamma item");
	const delta = await keyOf("Delta item");
	const quote = (value: string) => JSON.stringify(value);
	const line = (key: string) => `document.querySelector('[data-forge-rail-node=${quote(key)}]')`;
	const box = (key: string) => `${line(key)}.closest('.forge-ui-rail-item')`;
	const item = (key: string) => `[data-forge-rail-item-node=${quote(key)}]`;
	let dragged = alpha;
	const dragStart = async (key: string) => {
		dragged = key;
		await browser.evaluate(`(() => {
			const source = ${line(key)};
			source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
			return true;
		})()`);
	};
	const dragOver = (key: string, ratio: number, target = line(key)) => browser.evaluate(`(() => {
		const target = ${target};
		const bounds = target.getBoundingClientRect();
		target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true,
			clientX: bounds.left + bounds.width / 2, clientY: bounds.top + bounds.height * ${ratio}, dataTransfer: new DataTransfer() }));
		return true;
	})()`);
	const dragDrop = (key: string, ratio: number, target = line(key)) => browser.evaluate(`(() => {
		const target = ${target};
		const bounds = target.getBoundingClientRect();
		const point = { bubbles: true, cancelable: true, clientX: bounds.left + bounds.width / 2,
			clientY: bounds.top + bounds.height * ${ratio}, dataTransfer: new DataTransfer() };
		target.dispatchEvent(new DragEvent('drop', point));
		const source = ${line(dragged)};
		source.dispatchEvent(new DragEvent('dragend', point));
		return true;
	})()`);
	const drag = async (from: string, to: string, ratio: number) => {
		await dragStart(from);
		await dragOver(to, ratio);
		await dragDrop(to, ratio);
	};
	const dragToRoot = async (from: string) => {
		await dragStart(from);
		await browser.evaluate(`(() => {
			const source = ${line(from)};
			const root = document.querySelector('[data-forge-rail-container="root"]');
			const bounds = root.getBoundingClientRect();
			const point = { bubbles: true, cancelable: true, clientX: bounds.left + 8, clientY: bounds.bottom - 2, dataTransfer: new DataTransfer() };
			root.dispatchEvent(new DragEvent('dragover', point));
			root.dispatchEvent(new DragEvent('drop', point));
			source.dispatchEvent(new DragEvent('dragend', point));
			return true;
		})()`);
	};

	await dragStart(beta);
	await dragOver(alpha, 0.1);
	await browser.wait(`${line(alpha)}.dataset.forgeDrop === "before" && getComputedStyle(${line(alpha)}).boxShadow !== "none"`);
	await dragOver(alpha, 0.5);
	await browser.wait(`${line(alpha)}.dataset.forgeDrop === "inside" && getComputedStyle(${line(alpha)}).backgroundColor !== "rgba(0, 0, 0, 0)"`);
	await dragDrop(alpha, 0.5);
	await browser.wait(`${box(alpha)}.contains(${line(beta)}) && ${line(alpha)}.querySelector('.forge-ui-rail-item-toggle').getAttribute('aria-expanded') === 'true'`);

	await drag(gamma, alpha, 0.5);
	await browser.wait(`${box(alpha)}.contains(${line(gamma)})`);
	await drag(gamma, beta, 0.1);
	await browser.wait(`(() => { const a = ${box(alpha)}; const b = ${line(beta)}; const g = ${line(gamma)}; return a.contains(g) && g.getBoundingClientRect().top < b.getBoundingClientRect().top; })()`);

	await drag(beta, gamma, 0.5);
	await browser.wait(`${box(gamma)}.contains(${line(beta)}) && ${box(alpha)}.contains(${box(gamma)})`);
	await dragStart(alpha);
	await dragOver(beta, 0.5);
	await browser.wait(`${line(beta)}.dataset.forgeDrop === undefined`);
	await dragDrop(beta, 0.5);
	await browser.wait(`!${box(beta)}.contains(${line(alpha)}) && ${box(gamma)}.contains(${line(beta)})`);

	await drag(alpha, delta, 0.5);
	await browser.wait(`${box(delta)}.contains(${box(alpha)}) && ${box(alpha)}.contains(${box(gamma)}) && ${box(gamma)}.contains(${box(beta)})`);
	await dragToRoot(alpha);
	await browser.wait(`(() => { const root = document.querySelector('[data-forge-rail-container="root"]'); const a = ${box(alpha)}; return root.contains(a) && ![...root.querySelectorAll('.forge-ui-rail-item')].some((item) => item !== a && item.contains(a)) && ${box(alpha)}.contains(${box(gamma)}) && ${box(gamma)}.contains(${box(beta)}); })()`);

	await browser.click(`${item(alpha)} .forge-ui-rail-item-line > .forge-ui-rail-item-toggle`);
	await browser.wait(`document.querySelector('[data-forge-rail-container=${quote(alpha)}]').hidden && ${line(alpha)}.querySelector('.forge-ui-rail-item-toggle').getAttribute('aria-expanded') === 'false'`);
	await browser.reload();
	await browser.wait(`${box(alpha)}.contains(${box(gamma)}) && ${box(gamma)}.contains(${box(beta)}) && document.querySelector('[data-forge-rail-container=${quote(alpha)}]').hidden`);
	await browser.click(`${item(alpha)} .forge-ui-rail-item-line > .forge-ui-rail-item-toggle`);
	await browser.wait(`!document.querySelector('[data-forge-rail-container=${quote(alpha)}]').hidden`);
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

it("reveals an existing file tab instead of duplicating it in the fullscreen zone", { skip: BROWSER_SKIP, timeout: 20000 }, async (test) => {
	const { browser, path, open } = await projectPage(test, []);
	await open(path);
	await openFiles(browser);
	await browser.click(row);
	const tab = '.forge-ui-tab button[role="tab"]';
	await browser.wait(`document.querySelector('[data-zone="workspace"] ${tab}[aria-selected="true"]')?.textContent === "sample.txt"`);
	await browser.click('[data-zone="session"] button[aria-label="全屏该标签页"]');
	await browser.wait(`document.querySelector('.forge-ui-start-dock[data-zoom="session"]') !== null`);
	await browser.click(row);
	await browser.wait(`document.querySelector('.forge-ui-start-dock[data-zoom="workspace"]') !== null`);
	assert.equal(await browser.evaluate(`[...document.querySelectorAll('${tab}')].filter((button) => button.textContent === "sample.txt").length`), 1);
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

it("puts Save beside the tools after the project tabs and the editor directly below them", { skip: BROWSER_SKIP, timeout: 35000 }, async (test) => {
	const { browser, path, open, sample } = await projectPage(test, [editorSuite]);
	await open(path);
	await openFiles(browser);
	await browser.click(row);
	const save = '[data-zone="workspace"] .forge-ui-editor-save-slot button:has(svg):not([aria-haspopup])';
	const code = `document.querySelector(${JSON.stringify(`${preview} [data-forge-editor]`)})?.shadowRoot?.querySelector('.cm-editor')`;
	await browser.wait(`document.querySelector(${JSON.stringify(save)}) !== null && Boolean(${code})`);
	assert.deepEqual(await browser.evaluate(`(() => {
		const save = document.querySelector(${JSON.stringify(save)});
		const bar = save.closest('.forge-ui-start-tabs');
		const tab = bar.querySelector('[role="tab"][aria-selected="true"]');
		const editor = ${code}.getRootNode().host.parentElement.querySelector("[data-forge-editor-breadcrumb]");
		return [save.closest(".forge-ui-tab-toolbar") !== null && save.getBoundingClientRect().left >= tab.getBoundingClientRect().right,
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

	const trigger = `${gitPanel} button[aria-label="切换视图"]`;
	await browser.wait(`document.querySelector(${JSON.stringify(trigger)}) !== null`);
	await browser.click(trigger);
	const menu = '.forge-ui-popup[aria-label="切换视图"][data-open]';
	await browser.wait(`document.querySelectorAll('${menu} input:checked').length === 3`);
	await browser.click(`${menu} input`);
	await browser.wait(`document.querySelectorAll('${menu} input:checked').length === 2`);
	await browser.escape();
	await browser.wait(`document.querySelector('${menu}') === null`);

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
