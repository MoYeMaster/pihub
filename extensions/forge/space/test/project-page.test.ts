// A full page checks that both independent Things appear in the Forge project tree and open as tabs.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { BROWSER_SKIP, DESKTOP, openPage, owner, targetPath } from "@earendil-works/pi-roam/v1/testing";
import { Canvas } from "../canvas.ts";
import { BoardKind } from "../contract.ts";

it(
	"opens the board and canvas independently from Forge project items",
	{ skip: BROWSER_SKIP, timeout: 40_000 },
	async (test) => {
		const page = await openPage(
			{
				plugins: [
					fileURLToPath(new URL("../", import.meta.url)),
					fileURLToPath(new URL("../../ui/", import.meta.url)),
				],
				as: owner,
				viewport: DESKTOP,
				colorScheme: "dark",
				leaveOut: ["ssh"],
			},
			context,
		);
		test.after(() => page.close(context));
		const { path, board, canvas } = await page.server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const by = { kind: "person" as const, person: page.as.person };
			const { workspace } = await makeWorkspace(
				things,
				Project,
				{ workspace: pi, name: "Space test", input: { folder: page.server.home }, by },
				ctx,
			);
			const { thing: board } = await makeThing(
				things,
				BoardKind,
				{ workspace, name: "Release tasks", input: {}, by },
				ctx,
			);
			const { thing: canvas } = await makeThing(
				things,
				Canvas,
				{ workspace, name: "Release resources", input: {}, by },
				ctx,
			);
			return {
				board,
				canvas,
				path: targetPath([pi, workspace], { kind: "workspace", workspace }, { kind: "app", app: CodingApp }),
			};
		}, context);
		await page.open(path);
		const at = (id: string) => `[data-forge-rail-node="thing:${id}"]`;
		await page.browser.wait(
			`document.querySelector(${JSON.stringify(at(board))}) !== null && document.querySelector(${JSON.stringify(at(canvas))}) !== null`,
		);
		await page.browser.click('.forge-ui-new-row button[aria-label="新建"]');
		await page.browser.wait(
			`document.querySelector('[role="menuitem"][data-coding-new-entry="forge.space.board"]') !== null && document.querySelector('[role="menuitem"][data-coding-new-entry="forge.space.canvas"]') !== null`,
		);
		await page.browser.escape();
		assert.equal(
			await page.browser.evaluate(
				`document.querySelector(${JSON.stringify(`${at(board)} [data-space-icon="board"]`)}) !== null && document.querySelector(${JSON.stringify(`${at(canvas)} [data-space-icon="graph"]`)}) !== null`,
			),
			true,
		);
		await page.browser.click(`${at(board)} a`);
		await page.browser.wait(
			`document.querySelector('[data-forge-project-tab="thing"] [aria-label="项目看板"]') !== null`,
		);
		await page.browser.type('[aria-label="任务标题"]', "Publish the release");
		await page.browser.enter();
		await page.browser.wait(
			`[...document.querySelectorAll('[aria-label="项目看板"] article')].some((card) => card.textContent.includes('Publish the release'))`,
		);
		await page.browser.click(`${at(canvas)} a`);
		await page.browser.wait(`document.querySelector('[data-forge-project-tab="thing"] [data-viewport]') !== null`);
		assert.equal(
			await page.browser.evaluate(`(() => {
			const viewport = document.querySelector('[data-forge-project-tab="thing"] [data-viewport]');
			const surface = document.querySelector('.forge-ui-dock-surface[data-zone="workspace"]');
			return viewport !== null && surface !== null && getComputedStyle(viewport).backgroundColor === getComputedStyle(surface).backgroundColor;
		})()`),
			true,
		);
		assert.deepEqual(
			await page.browser.evaluate(
				`Array.from(document.querySelectorAll('.forge-ui-tab button[role="tab"] span'), (tab) => tab.textContent).filter((label) => label.startsWith('Release')).sort()`,
			),
			["Release resources", "Release tasks"],
		);
		const origin = await page.browser.box("[data-viewport]");
		const x = origin.x + 53;
		const y = origin.y + 79;
		await page.browser.evaluate(
			`document.querySelector('[data-viewport]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, button: 2, clientX: ${x}, clientY: ${y} }))`,
		);
		await page.browser.click('[aria-label="添加资源节点"] > button:first-of-type');
		await page.browser.wait(`document.querySelector('[data-node]') !== null`);
		const card = await page.browser.box("[data-node]");
		assert.ok(Math.abs(card.x - x) < 1 && Math.abs(card.y - y) < 1);
		assert.equal(await page.browser.evaluate(`document.querySelector('[aria-label="节点详情"]')`), null);
		await page.browser.click('button[aria-label="撤销画布操作"]');
		await page.browser.wait(`document.querySelector('[data-node]') === null`);
		await page.browser.click('button[aria-label="重做画布操作"]');
		await page.browser.wait(`document.querySelector('[data-node]') !== null`);
		const grip = '[data-node] button[title="文本"]';
		const handle = await page.browser.box(grip);
		await page.browser.drag(grip, handle.x + handle.width / 2 + 44, handle.y + handle.height / 2 + 36);
		await page.browser.wait(`document.querySelector('[data-node]').getBoundingClientRect().x > ${card.x + 25}`);
		await page.browser.click('button[aria-label="编辑 文本"]');
		await page.browser.type('textarea[aria-label="文本节点"]', "Release notes");
		await page.browser.click('[aria-label="节点详情"] button[type="submit"]');
		await page.browser.wait(`document.querySelector('[data-node]')?.textContent.includes('Release notes') === true`);
		await page.browser.click('button[aria-label="添加节点"]');
		await page.browser.click('[aria-label="添加资源节点"] > button:first-of-type');
		await page.browser.click('button[aria-label="编辑 文本"]');
		await page.browser.type('textarea[aria-label="文本节点"]', "Game brief");
		await page.browser.click('[aria-label="节点详情"] button[type="submit"]');
		await page.browser.wait(`document.querySelectorAll('[data-node]').length === 2`);
		await page.browser.click('button[aria-label="从 Release notes 连线"]');
		await page.browser.click('button[aria-label="连接到 Game brief"]');
		await page.browser.wait(`document.querySelectorAll('[data-connection]').length === 1`);
		await page.browser.click('button[aria-label="撤销画布操作"]');
		await page.browser.wait(
			`document.querySelectorAll('[data-connection]').length === 0 && document.querySelectorAll('[data-node]').length === 2`,
		);
		const assetX = origin.x + 23;
		const assetY = origin.y + 13;
		await page.browser.evaluate(
			`document.querySelector('[data-viewport]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, button: 2, clientX: ${assetX}, clientY: ${assetY} }))`,
		);
		await page.browser.evaluate(
			`Array.from(document.querySelectorAll('[aria-label="添加资源节点"] button')).find(button => button.textContent === '图片').click()`,
		);
		const asset = '[data-node][data-kind="图片"]';
		await page.browser.wait(`document.querySelector(${JSON.stringify(asset)}) !== null`);
		const placed = await page.browser.box(asset);
		assert.ok(Math.abs(placed.x - assetX) < 1 && Math.abs(placed.y - assetY) < 1);
		assert.equal(await page.browser.evaluate(`document.querySelector('[aria-label="节点详情"]') === null`), true);
		const assetGrip = `${asset} button[title="图片"]`;
		const assetHandle = await page.browser.box(assetGrip);
		await page.browser.drag(
			assetGrip,
			assetHandle.x + assetHandle.width / 2 + 36,
			assetHandle.y + assetHandle.height / 2 + 13,
		);
		await page.browser.wait(
			`document.querySelector(${JSON.stringify(asset)}).getBoundingClientRect().x > ${placed.x + 24}`,
		);
		await page.browser.click(`${asset} button[aria-label="编辑 图片"]`);
		assert.equal(
			await page.browser.evaluate(
				`Array.from(document.querySelectorAll('[aria-label="节点详情"] button')).some(button => button.textContent === '选择文件')`,
			),
			true,
		);
		await page.browser.click('[aria-label="节点详情"] button[type="submit"] + button');
		await page.browser.evaluate(`Array.from(document.querySelectorAll('[aria-label="资源画布"] footer button')).find(button => button.textContent.trim() === '移除节点').click()`);
		await page.browser.wait(`document.querySelector('.forge-ui-confirm[data-open]') !== null`);
		await page.browser.escape();
		await page.browser.wait(`document.querySelector('.forge-ui-confirm') === null`);
		assert.equal(await page.browser.evaluate(`document.querySelector(${JSON.stringify(asset)}) !== null`), true);
		const deleteKey = { key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 };
		await page.browser.call("Input.dispatchKeyEvent", { ...deleteKey, type: "rawKeyDown" });
		await page.browser.call("Input.dispatchKeyEvent", { ...deleteKey, type: "keyUp" });
		await page.browser.wait(`document.querySelector(${JSON.stringify(asset)}) === null`);
		await page.browser.click('button[aria-label="撤销画布操作"]');
		await page.browser.wait(`document.querySelector(${JSON.stringify(asset)}) !== null`);
		assert.deepEqual(page.browser.errors, []);
	},
);
