// Checks Forge's chat navigation, file placement and restored fullscreen in the real coding app.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP } from "@earendil-works/pi-roam/v1/testing";
import { subagent } from "../plugins/subagents/test/page-world.ts";
import { codingWorld } from "./coding-world.ts";
import { TranscriptAnswer } from "./plugins/transcript-answer/contract.ts";

it(
	"opens a chat file across the split or in the fullscreen zone, restores zoom and returns from a subagent",
	{ skip: BROWSER_SKIP },
	async () => {
		const world = await codingWorld(DESKTOP, "dark", "owner", [
			"test/plugins/transcript-answer",
			"../../extensions/forge/ui",
		]);
		try {
			const { page, deployFix } = world;
			const { browser, server } = page;
			const file = join(server.home, "p3", "dock note.txt");
			await writeFile(file, "the content of the chat-linked file");
			await page.open(world.at([world.pi, world.p3, deployFix]));
			await browser.wait(`document.querySelector('.forge-ui-dock [data-composer]') !== null`);
			const reviewer = await subagent(world, deployFix, "reviewer");
			const child = `[data-subagents-pane="${reviewer}"]`;
			const back = 'button[aria-label="返回主对话"]';
			await browser.click(`[data-transcript-sender-open="${reviewer}"]`);
			await browser.wait(`document.querySelector('${child}')?.getClientRects().length > 0`);
			await browser.click(back);
			await browser.wait(
				`!location.pathname.includes('~side') && !document.querySelector('${child}')?.getClientRects().length`,
			);

			await server.host.root(async (ctx) => {
				const transcript = await ctx.get(TranscriptAnswer, { session: deployFix });
				await transcript.answer({ text: "Open [the note](dock%20note.txt#L1)." }, ctx);
			}, context);
			const link =
				'Array.from(document.querySelectorAll("[data-transcript-markdown] button")).find(button => button.textContent.includes("the note") || button.textContent.includes("dock note.txt"))';
			const visibleFile = (zone: string) =>
				`document.querySelector('[data-zone="${zone}"][data-forge-project-tab="session-file"]:not([hidden]) [data-files-file]')?.textContent.includes('the content of the chat-linked file')`;
			await browser.wait(`!!(${link})`);
			await browser.evaluate(`void (${link}).click()`);
			await browser.wait(visibleFile("workspace"));

			const zoom = '.forge-ui-tabbar[data-zone="session"] button[aria-label="全屏该标签页"]';
			await browser.click(zoom);
			await browser.wait(`!!document.querySelector('.forge-ui-dock[data-zoom="session"]')`);
			await browser.reload();
			await browser.wait(`!!document.querySelector('.forge-ui-dock[data-zoom="session"]') && !!(${link})`);
			await browser.evaluate(`void (${link}).click()`);
			await browser.wait(visibleFile("session"));
			assert.equal(
				await browser.evaluate(
					`document.querySelectorAll('.forge-ui-tabbar[data-zone="session"] [role="tab"]').length`,
				),
				2,
			);
			await browser.reload();
			await browser.wait(visibleFile("session"));
			assert.equal(await browser.evaluate(`document.querySelector('.forge-ui-dock')?.dataset.zoom`), "session");

			await page.open(world.at([world.pi, world.p3]));
			await browser.click(`.forge-ui-project-items a[data-coding-row="${deployFix}"]`);
			const embedded = '[data-forge-project-tab="session"]:not([hidden])';
			await browser.wait(
				`document.querySelector('${embedded} [data-transcript-sender-open="${reviewer}"]')?.getClientRects().length > 0`,
			);
			await browser.click(`${embedded} [data-transcript-sender-open="${reviewer}"]`);
			await browser.wait(`document.querySelector('${embedded} ${child}')?.getClientRects().length > 0`);
			await browser.click(back);
			await browser.wait(`!document.querySelector('${embedded} ${child}')?.getClientRects().length`);
			await browser.reload();
			await browser.wait(
				`document.querySelector('.forge-ui-start-dock')?.dataset.zoom === 'session' && document.querySelector('${embedded} [data-composer]')?.getClientRects().length > 0`,
			);
			assert.deepEqual(browser.errors, []);
		} finally {
			await world.close();
		}
	},
);
