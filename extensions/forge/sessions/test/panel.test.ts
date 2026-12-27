// The full coding app opens the installed panel, creates a native session and scans instance storage as owner.
import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { BROWSER_SKIP, DESKTOP, openPage, owner, person } from "@earendil-works/pi-roam/v1/testing";
import { Kind } from "../contract.ts";

it("creates a native session and inventories storage from its installed view", { skip: BROWSER_SKIP }, async (t) => {
	const temp = await mkdtemp(join(tmpdir(), "forge-panel-"));
	t.after(() => rm(temp, { recursive: true, force: true }));
	// The test harness keys its plugin links by folder basename; the built-in already occupies `sessions`.
	const plugin = join(temp, "forge-sessions");
	await cp(fileURLToPath(new URL("../", import.meta.url)), plugin, {
		recursive: true,
		filter: (path) => !/[\\/]node_modules$/.test(path),
	});
	const page = await openPage({ plugins: [plugin], as: owner, viewport: DESKTOP, leaveOut: ["ssh"] }, context);
	try {
		const { workspace, thing } = await page.server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const workspace = await things.pi({}, ctx);
			const { thing } = await makeThing(
				things,
				Kind,
				{ workspace, name: "Session manager", input: {}, by: { kind: "system", as: "owner" } },
				ctx,
			);
			return { workspace, thing };
		}, context);
		const editor = await person(page.server, { name: "Editor", in: [workspace], role: "editor" }, context);
		const client = await page.server.client(editor, context);
		const held = await client.get(Kind.contract, { workspace, thing }, context);
		assert.ok(held.disk && held.clean, "the editor has the panel ticks, but is not the instance owner");
		await assert.rejects(held.disk({}, context), /仅限实例所有者/);
		await assert.rejects(held.clean({}, context), /仅限实例所有者/);

		await page.open(`/w/${workspace}/t/${thing}?app=pi.coding.app`);
		const { browser } = page;
		const name = 'input[placeholder="新会话名称"]';
		await browser.wait(`document.querySelector(${JSON.stringify(name)}) !== null`);
		await browser.type(name, "Headless session");
		const button = "main button";
		await browser.evaluate(
			`[...document.querySelectorAll('${button}')].find((b) => b.textContent.trim() === '创建会话').click()`,
		);
		await browser.wait(
			`document.querySelector('aside button[aria-pressed="true"]')?.textContent.includes('Headless session')`,
		);
		await browser.evaluate(
			`[...document.querySelectorAll('summary')].find((s) => s.textContent.trim() === '实例存储管理').click()`,
		);
		await browser.evaluate(
			`[...document.querySelectorAll('${button}')].find((b) => b.textContent.trim() === '扫描存储').click()`,
		);
		await browser.wait(`document.querySelector('main')?.textContent.includes('服务数据库与索引')`);
		assert.deepEqual(page.server.errors, []);
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(context);
	}
});
