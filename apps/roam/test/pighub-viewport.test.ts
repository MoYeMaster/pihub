// Native desktop and phone layouts without external sources.
import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { BROWSER_SKIP, DESKTOP, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { codingWorld } from "./coding-world.ts";

for (const viewport of [PHONE, DESKTOP]) {
	const mode = viewport === PHONE ? "phone" : "desktop";
	it(`loads the native project on ${mode}`, { skip: BROWSER_SKIP, timeout: 120000 }, async () => {
		const world = await codingWorld(viewport, viewport === PHONE ? "light" : "dark", "owner", []);
		try {
			const { page } = world;
			await page.open(world.at([world.pi, world.p3]));
			await page.browser.wait(`!!document.querySelector('[data-coding-app="${mode}"] [data-coding-project]')`);
			if (viewport === DESKTOP) await page.browser.wait("!!document.querySelector('.forge-ui-start-dock')");
			assert.equal(
				await page.browser.evaluate("!!document.querySelector('.forge-ui-start-dock')"),
				viewport === DESKTOP,
			);
			assert.equal(await page.browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
			assert.equal(
				await page.browser.evaluate("getComputedStyle(document.body).fontVariantNumeric"),
				"tabular-nums",
			);
			const shots = process.env.PIGHUB_SHOTS;
			if (shots) await page.browser.screenshot(join(shots, `${mode}.png`));
			assert.deepEqual(page.server.pageErrors, []);
		} finally {
			await world.close();
		}
	});
}
