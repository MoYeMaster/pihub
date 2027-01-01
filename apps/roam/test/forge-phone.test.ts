// Full page: the kept drawer, workspace tabs and a reconnect while a real worker runs a scripted model.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, callAnswer, ids, owner, PHONE, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { codingWorld } from "./coding-world.ts";
import { asAgents } from "./sessions-server.ts";

it(
	"uses the phone rail for project tabs and restores the tablet sidebar",
	{ skip: BROWSER_SKIP, timeout: 90000 },
	async () => {
		const world = await codingWorld(PHONE, "dark", "owner", [
			"../../extensions/forge/ui",
			"test/plugins/worker-sleep",
		]);
		try {
			const { page, p3, pi, deployFix } = world;
			const { browser } = page;
			// Keep a real run pending for Stop without replacing the page root or using a paid model.
			const provider = await testModelProvider(
				page.server,
				{
					workspace: deployFix,
					by: await owner(page.server, context),
					script: [callAnswer("gated", {}), "finished"],
				},
				context,
			);
			const model = {
				provider,
				model: ids.model("faux-1"),
				thinking: "off",
			} as const;
			await asAgents(page.server.host, deployFix, (agent, ctx) => agent.setModel!({ model }, ctx), context);
			// Drop the browser connection without changing authentication or the server.
			await browser.call("Page.addScriptToEvaluateOnNewDocument", {
				source: `window.linksOpened = 0;
				window.WebSocket = class extends WebSocket {
					constructor(...args) {
						super(...args);
						if (new URL(this.url).pathname === "/chord") {
							this.addEventListener("open", () => { window.linksOpened++; window.liveLink = this; });
						}
					}
				};`,
			});
			await writeFile(join(page.server.home, "p3", "readme.txt"), "phone file contents");
			await page.open(world.at([pi, p3]));
			const launch = ".forge-phone-launch";
			const drawer = "[data-coding-drawer]";
			const visible = (selector: string) =>
				browser.wait(`document.querySelector('${selector}')?.getClientRects().length > 0`);
			await visible(launch);
			for (const width of [320, 390]) {
				await browser.size({ ...PHONE, width });
				await browser.wait(`innerWidth === ${width}`);
				await browser.wait(
					`(() => { const bar = document.querySelector('${launch} nav'); return bar.scrollWidth > bar.clientWidth && bar.clientWidth <= innerWidth; })()`,
				);
			}
			await browser.click(`${launch} [data-forge-activity="files"]`);
			await visible(`${drawer} .forge-ui-file-row`);
			await browser.click(`${drawer} [data-forge-activity="git"]`);
			await visible(`${drawer} [data-forge-activity-panel="git"]`);
			await browser.wait(`document.querySelector('${drawer} nav').scrollLeft > 0`);
			await browser.click(`${drawer} [data-forge-activity="files"]`);
			await browser.click(`${drawer} .forge-ui-file-row`);
			await browser.wait(
				`document.querySelector('.forge-phone-tabs pre')?.textContent.includes("phone file contents")`,
			);
			await browser.click(".forge-phone-tools > button");
			await visible(`${drawer} .forge-ui-file-row`);
			await browser.click(`${drawer} [data-forge-activity="items"]`);
			await browser.click(`${drawer} .forge-ui-project-items a[data-coding-row="${deployFix}"]`);
			await visible('.forge-phone-tabs [data-forge-project-tab="session"] [data-composer]');
			await visible('.forge-phone-view-tools [aria-label="会话视图"]');
			await browser.wait(`document.querySelector('${drawer} .forge-ui-foot')?.getClientRects().length === 0`);
			assert.equal(
				await browser.evaluate("document.querySelector('.forge-phone-tabs [data-coding-strip]') === null"),
				true,
			);
			await browser.click('.forge-phone-view-tools [aria-label="会话视图"]');
			await visible("[data-forge-session-views]");
			await browser.click("[data-forge-session-views] [data-current]");
			await visible(".forge-phone-tabs [data-composer]");
			await browser.type(".forge-phone-tabs [data-message]", "mobile draft");
			await browser.size({ ...PHONE, height: 480 });
			await browser.wait(`innerHeight === 480 && !document.querySelector('${drawer} nav').getClientRects().length`);
			await browser.size(PHONE);
			await browser.click(".forge-phone-tabs [data-composer-send]");
			await visible(".forge-phone-tabs [data-composer-stop]");
			await browser.wait(
				`document.querySelector(".forge-phone-tabs [data-transcript-user]:not([data-pending])")?.textContent.includes("mobile draft")`,
			);
			assert.deepEqual(browser.errors, []);
			await browser.evaluate("window.beforeDrop = window.linksOpened; window.liveLink.close()");
			await browser.wait("window.linksOpened > window.beforeDrop");
			await browser.click(".forge-phone-tabs [data-composer-stop]");
			await visible(".forge-phone-tabs [data-composer-send]");
			await browser.wait(
				`document.querySelector(".forge-phone-tabs [data-transcript-user]")?.textContent.includes("mobile draft")`,
			);
			await browser.click('.forge-phone-tabs [role="tab"][aria-selected="false"]');
			await visible(".forge-phone-tabs pre");
			await browser.back();
			await visible(launch);
			await browser.size({ width: 820, height: 1024, phone: false });
			await visible('[data-coding-app="desktop"] [data-coding-sidebar] .forge-ui-activity-bar');
			assert.deepEqual(browser.errors, []);
		} finally {
			await world.close();
		}
	},
);
