// The shortcut card's model providers group opens the report, not the project rail, and Back closes it.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, openPage, owner, person } from "@earendil-works/pi-roam/v1/testing";
import { UsageStats } from "../contract.ts";
import type { ScanAnswer } from "../types.ts";

it("opens the owner's report from the coding rail and closes it with Back", { skip: BROWSER_SKIP, timeout: 45000 }, async () => {
	const page = await openPage(
		{
			plugins: [
				fileURLToPath(new URL("../", import.meta.url)),
				fileURLToPath(new URL("../../ui/", import.meta.url)),
			],
			as: owner,
			viewport: DESKTOP,
			colorScheme: "light",
			leaveOut: ["ssh"],
		},
		context,
	);
	try {
		const client = await page.server.client(page.as, context);
		const stats = await client.get(UsageStats, {}, context);
		const answer = JSON.parse(await stats.scan({}, context)) as ScanAnswer;
		assert.deepEqual(
			answer.places.map((place) => [place.kind, place.name]),
			[["root", "全局"]],
		);
		const visitor = await page.server.client(await person(page.server, { name: "Visitor" }, context), context);
		await assert.rejects(visitor.get(UsageStats, {}, context, { readyTimeout: 2000 }), { code: "forbidden" });

		await page.open("/?app=pi.coding.app");
		const shortcut = '[aria-label="使用情况"]';
		const sheet = "[data-forge-usage-sheet]";
		const shortcutsButton = '[aria-label="快捷条目"]';
		const providersGroup = 'button.forge-ui-shortcut[aria-label="模型供应商"]';
		await page.browser.wait(`document.querySelector(${JSON.stringify(shortcutsButton)}) !== null`);
		assert.equal(await page.browser.evaluate(`document.querySelector(${JSON.stringify(shortcut)}) === null`), true);
		await page.browser.click(shortcutsButton);
		await page.browser.wait(`document.querySelector(${JSON.stringify(providersGroup)}) !== null`);
		await page.browser.click(providersGroup);
		await page.browser.wait(`document.querySelector(${JSON.stringify(shortcut)}) !== null`);
		await page.browser.click(shortcut);
		await page.browser.wait(`document.querySelector('${sheet}')?.textContent.includes('还没有可统计的会话')`);
		const cell = '[aria-label="用量热力图"] button[data-forge-custom]';
		const box = await page.browser.box(cell);
		assert.deepEqual([box.width, box.height], [12, 12]);
		await page.browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x + 6, y: box.y + 6 });
		await page.browser.wait(`document.querySelector('[data-forge-tooltip][data-open]')?.textContent === document.querySelector('${cell}').getAttribute('aria-label')`);
		await page.browser.click(cell);
		await page.browser.wait(`document.querySelector('${cell}').getAttribute('aria-pressed') === 'true'`);
		await page.browser.evaluate("history.back()");
		await page.browser.wait(`document.querySelector('${sheet}') === null`);
		assert.deepEqual(page.server.errors, []);
		assert.deepEqual(page.browser.errors, []);
	} finally {
		await page.close(context);
	}
});
