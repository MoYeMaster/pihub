// One real worker write in a delegated-only turn must reach both Forge transcript cards, without double ownership.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	ids,
	owner,
	ROOT_CONVERSATION,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { codingWorld } from "./coding-world.ts";
import { asAgents } from "./sessions-server.ts";

const MAIN = '[data-forge-pane="transcript"]';
const FILE = "delegated-only.txt";
const CONTENT = "This is the child's own edit.\n";
const PARENT_DONE = "Parent delegated the write.";
const CHILD_DONE = "The child completed the write.";

it(
	"Forge shows a delegated-only parent turn's aggregate and the child's own Diff after tab navigation and reload",
	{ skip: BROWSER_SKIP, timeout: 120_000 },
	async (t) => {
		const world = await codingWorld(
			DESKTOP,
			"dark",
			"owner",
			["../../extensions/forge/ui", "../../extensions/forge/git"],
			["git", "ssh"],
		);
		t.after(() => world.close());
		const { browser, server } = world.page;
		const folder = join(server.home, "p3");
		execFileSync("git", ["init", "--quiet"], { cwd: folder });
		const by = await owner(server, context);
		const childProvider = await testModelProvider(
			server,
			{
				workspace: world.pi,
				by,
				name: "Child test model",
				script: [callAnswer("write", { path: FILE, content: CONTENT }), CHILD_DONE],
			},
			context,
		);
		const childModel = { provider: childProvider, model: "faux-1", thinking: "off" } as const;
		const parentProvider = await testModelProvider(
			server,
			{
				workspace: world.pi,
				by,
				name: "Parent test model",
				script: [
					callAnswer("codemode", {
						code: `return await tools.pi__subagents__tools__spawn(${JSON.stringify({
							name: "writer",
							task: "Write the delegated test file",
							wait: true,
							model: childModel,
						})});`,
					}),
					PARENT_DONE,
				],
			},
			context,
		);
		const parentModel = { provider: parentProvider, model: ids.model("faux-1"), thinking: "off" } as const;
		await asAgents(
			server.host,
			world.deployFix,
			(agent, ctx) => agent.setModel!({ model: parentModel }, ctx),
			context,
		);

		await world.page.open(world.at([world.pi, world.p3, world.deployFix]));
		const query = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
		const parentTranscript = query(`${MAIN} [data-transcript="${ROOT_CONVERSATION}"]`);
		await browser.wait(
			`${parentTranscript}?.checkVisibility() && ${query(`${MAIN} [data-message]`)}?.checkVisibility()`,
		);
		await browser.click(`${MAIN} [data-message]`);
		await browser.call("Input.insertText", { text: "Delegate a file write to the writer." });
		await browser.click(`${MAIN} [data-composer-send]:not([disabled])`);
		const sender = query(`${MAIN} [data-transcript-sender-open]`);
		await browser.wait(
			`${sender}?.checkVisibility() && ${parentTranscript}.textContent.includes(${JSON.stringify(PARENT_DONE)})`,
		);
		assert.equal(await readFile(join(folder, FILE), "utf8"), CONTENT);
		const child = await browser.evaluate<string>(`${sender}.dataset.transcriptSenderOpen`);
		assert.ok(child && child !== String(ROOT_CONVERSATION));

		const cardOf = (pane: string, conversation: string) =>
			`${pane} [data-forge-change-summary^="${world.deployFix}:${conversation}:"]`;
		const verifyCard = async (pane: string, conversation: string) => {
			const card = cardOf(pane, conversation);
			const element = query(card);
			const toggle = query(`${card} button[aria-expanded]`);
			await browser.wait(`${element}?.checkVisibility() && ${toggle} && !${toggle}.disabled`);
			if ((await browser.evaluate<string>(`${toggle}.getAttribute("aria-expanded")`)) === "false") {
				await browser.click(`${card} button[aria-expanded]`);
			}
			await browser.wait(`${element}.textContent.includes(${JSON.stringify(FILE)})`);
			assert.equal(
				await browser.evaluate<number>(`document.querySelectorAll(${JSON.stringify(card)}).length`),
				1,
				"the same edit is counted once per conversation view",
			);
		};
		await verifyCard(MAIN, String(ROOT_CONVERSATION));
		assert.equal(
			await browser.evaluate(
				`${query(`${cardOf(MAIN, String(ROOT_CONVERSATION))} button[aria-label="撤回全部更改"]`)} === null`,
			),
			true,
			"a parent aggregate must not expose unsafe duplicate reversal",
		);

		await browser.click(`${MAIN} [data-transcript-sender-open="${child}"]`);
		const childPane = `[data-subagents-pane="${child}"]`;
		const childTranscript = query(`${childPane} [data-transcript="${child}"]`);
		await browser.wait(
			`${childTranscript}?.checkVisibility() && ${childTranscript}.textContent.includes(${JSON.stringify(CHILD_DONE)})`,
		);
		await verifyCard(childPane, child);

		await browser.reload();
		await browser.wait(`${childTranscript}?.checkVisibility()`);
		await verifyCard(childPane, child);
		await browser.click('button[aria-label="返回主对话"]');
		await browser.wait(`${parentTranscript}?.checkVisibility()`);
		await verifyCard(MAIN, String(ROOT_CONVERSATION));
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
	},
);
