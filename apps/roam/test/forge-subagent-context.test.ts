// The real Forge dock must never draw the parent transcript over a child's composer and named tab.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	owner,
	ROOT_CONVERSATION,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { subagent } from "../plugins/subagents/test/page-world.ts";
import { type CodingWorld, codingWorld } from "./coding-world.ts";
import { TranscriptAnswer } from "./plugins/transcript-answer/contract.ts";
import { asAgents } from "./sessions-server.ts";

const PARENT_ANSWER = "Parent context marker";
const FIRST_ANSWER = "Reviewer private marker";
const SECOND_ANSWER = "Scout private marker";
const FIRST_DRAFT = "Reviewer follow-up only";
const SECOND_DRAFT = "Scout follow-up only";
const FAUX_ANSWER = "The test model answered the follow-up.";
const MAIN = '[data-forge-pane="transcript"]';

const pane = (conversation: ConversationKey) => `[data-subagents-pane="${conversation}"]`;
const sender = (conversation: ConversationKey) => `[data-transcript-sender-open="${conversation}"]`;
const transcript = (selector: string) => `document.querySelector(${JSON.stringify(`${selector} [data-transcript]`)})`;
const composer = (selector: string, child: string) =>
	`document.querySelector(${JSON.stringify(`${selector} [data-composer] ${child}`)})`;

async function withFixture(
	body: (world: CodingWorld, first: ConversationKey, second: ConversationKey) => Promise<void>,
) {
	const world = await codingWorld(DESKTOP, "dark", "owner", [
		"test/plugins/transcript-answer",
		"../../extensions/forge/ui",
	]);
	try {
		const { server } = world.page;
		const provider = await testModelProvider(
			server,
			{
				workspace: world.pi,
				by: await owner(server, context),
				script: [FAUX_ANSWER],
			},
			context,
		);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		await asAgents(server.host, world.deployFix, (agent, ctx) => agent.setModel!({ model }, ctx), context);
		const first = await subagent(world, world.deployFix, "reviewer");
		const second = await subagent(world, world.deployFix, "scout");
		await server.host.root(async (ctx) => {
			const writer = await ctx.get(TranscriptAnswer, { session: world.deployFix });
			await writer.answer({ text: PARENT_ANSWER }, ctx);
			await writer.answer({ conversation: first, text: FIRST_ANSWER }, ctx);
			await writer.answer({ conversation: second, text: SECOND_ANSWER }, ctx);
			// A report from a subagent, inside the first subagent, must open the report's conversation, not main.
			await writer.input(
				{
					conversation: first,
					author: { kind: "subagent", conversation: second, name: "scout", outcome: "answered" },
					text: "Nested subagent report.",
				},
				ctx,
			);
		}, context);
		await body(world, first, second);
		assert.deepEqual(world.page.browser.errors, []);
		assert.deepEqual(server.errors, []);
	} finally {
		await world.close();
	}
}

/** Wait for the identity and visible content of the same pane, then reject any other conversation's private text. */
async function shows(
	world: CodingWorld,
	selector: string,
	conversation: ConversationKey,
	marker: string,
	name?: string,
) {
	const { browser } = world.page;
	const actual = transcript(selector);
	const field = composer(selector, "[data-message]");
	await browser.wait(
		`${actual}?.checkVisibility() && ${actual}.dataset.transcript === "${conversation}" && ${actual}.textContent.includes(${JSON.stringify(marker)}) && ${field}?.checkVisibility()`,
	);
	if (name !== undefined) {
		await browser.wait(`${field}?.getAttribute("aria-placeholder") === "Message ${name}…"`);
	}
	const content = await browser.evaluate<string>(`${actual}.textContent`);
	for (const forbidden of [PARENT_ANSWER, FIRST_ANSWER, SECOND_ANSWER]) {
		if (marker !== forbidden)
			assert.ok(!content.includes(forbidden), `conversation ${conversation} must not display ${forbidden}`);
	}
}

it(
	"Forge direct-session subagent tabs keep transcript, composer, draft, and run bound across switches, reload, and reopen",
	{ skip: BROWSER_SKIP },
	async () =>
		withFixture(async (world, first, second) => {
			const { browser, server } = world.page;
			await world.page.open(world.at([world.pi, world.p3, world.deployFix]));
			await shows(world, MAIN, ROOT_CONVERSATION, PARENT_ANSWER);
			const showFirst = () => shows(world, pane(first), first, FIRST_ANSWER, "reviewer");
			const showSecond = () => shows(world, pane(second), second, SECOND_ANSWER, "scout");
			const openFromMain = async (conversation: ConversationKey) => {
				await browser.click(`${MAIN} ${sender(conversation)}`);
				await browser.wait(`location.pathname.endsWith("~side/pi.subagents.pane/${conversation}")`);
			};
			const selectTab = async (name: string) => {
				const tab = `[...document.querySelectorAll('.forge-ui-tabbar [role="tab"]')].find(button => button.textContent.trim() === "${name}")`;
				await browser.wait(`${tab}?.checkVisibility()`);
				await browser.evaluate(`void (${tab}).click()`);
				await browser.wait(`${tab}?.getAttribute("aria-selected") === "true"`);
			};
			const run = (conversation: ConversationKey, running: boolean) =>
				server.host.root(async (ctx) => {
					const writer = await ctx.get(TranscriptAnswer, { session: world.deployFix });
					await writer.run({ conversation, running }, ctx);
				}, context);

			await openFromMain(first);
			await showFirst();
			await selectTab("reviewer");
			await run(first, true);
			await browser.wait(`${composer(pane(first), "[data-composer-stop]")} !== null`);
			assert.equal(
				await browser.evaluate(`${composer(MAIN, "[data-composer-stop]")} === null`),
				true,
				"main remains idle",
			);
			// Opening a nested report uses the target conversation, even while the first agent runs.
			await browser.click(`${pane(first)} ${sender(second)}`);
			await showSecond();
			await run(second, true);
			await browser.wait(`${composer(pane(second), "[data-composer-stop]")} !== null`);
			await selectTab("reviewer");
			await showFirst();
			await browser.wait(`${composer(pane(first), "[data-composer-stop]")} !== null`);
			await run(first, false);
			await browser.wait(`${composer(pane(first), "[data-composer-stop]")} === null`);
			await selectTab("scout");
			await showSecond();
			await browser.wait(`${composer(pane(second), "[data-composer-stop]")} !== null`);
			await run(second, false);
			await browser.wait(`${composer(pane(second), "[data-composer-stop]")} === null`);

			await browser.type(`${pane(second)} [data-message]`, SECOND_DRAFT);
			await selectTab("reviewer");
			await showFirst();
			assert.ok(
				!(await browser.evaluate<string>(`${composer(pane(first), "[data-message]")}.textContent`)).includes(
					SECOND_DRAFT,
				),
			);
			await browser.type(`${pane(first)} [data-message]`, FIRST_DRAFT);
			await selectTab("scout");
			await showSecond();
			await browser.wait(`${composer(pane(second), "[data-message]")}?.textContent.trim() === "${SECOND_DRAFT}"`);
			await selectTab("reviewer");
			await showFirst();
			await browser.wait(`${composer(pane(first), "[data-message]")}?.textContent.trim() === "${FIRST_DRAFT}"`);

			await browser.reload();
			await showFirst();
			await browser.wait(`${composer(pane(first), "[data-message]")}?.textContent.trim() === "${FIRST_DRAFT}"`);
			await browser.click(`${pane(first)} [data-composer-send]:not([disabled])`);
			await browser.wait(
				`${transcript(pane(first))}?.textContent.includes("${FIRST_DRAFT}") && ${transcript(pane(first))}.textContent.includes("${FAUX_ANSWER}")`,
			);
			await selectTab("scout");
			await showSecond();
			assert.ok(!(await browser.evaluate<string>(`${transcript(pane(second))}.textContent`)).includes(FIRST_DRAFT));
			await browser.wait(`${composer(pane(second), "[data-message]")}?.textContent.trim() === "${SECOND_DRAFT}"`);
			await browser.click(`${pane(second)} [data-composer-send]:not([disabled])`);
			await browser.wait(
				`${transcript(pane(second))}?.textContent.includes("${SECOND_DRAFT}") && ${transcript(pane(second))}.textContent.includes("${FAUX_ANSWER}")`,
			);

			await browser.click('button[aria-label="关闭 scout"]');
			await browser.wait(`!${transcript(pane(second))}?.checkVisibility()`);
			await browser.wait(`${transcript(MAIN)}?.checkVisibility()`);
			assert.ok(!(await browser.evaluate<string>(`${transcript(MAIN)}.textContent`)).includes(FIRST_DRAFT));
			assert.ok(!(await browser.evaluate<string>(`${transcript(MAIN)}.textContent`)).includes(SECOND_DRAFT));
			await openFromMain(second);
			await showSecond();
			await browser.wait(`${transcript(pane(second))}?.textContent.includes("${SECOND_DRAFT}")`);
		}),
);

it(
	"Forge embedded project session opens the child transcript, returns to main, and reopens history after a reload",
	{ skip: BROWSER_SKIP },
	async () =>
		withFixture(async (world, first, second) => {
			const { browser } = world.page;
			await world.page.open(world.at([world.pi, world.p3]));
			await browser.click(`.forge-ui-project-items a[data-coding-row="${world.deployFix}"]`);
			const embedded = '[data-forge-project-tab="session"]:not([hidden])';
			const main = `${embedded} .forge-ui-embedded-session > .forge-ui-pane-content:not([hidden])`;
			await shows(world, main, ROOT_CONVERSATION, PARENT_ANSWER);
			await browser.click(`${main} ${sender(first)}`);
			await shows(world, `${embedded} ${pane(first)}`, first, FIRST_ANSWER, "reviewer");
			await browser.click(`${embedded} ${pane(first)} ${sender(second)}`);
			await shows(world, `${embedded} ${pane(second)}`, second, SECOND_ANSWER, "scout");
			await browser.type(`${embedded} ${pane(second)} [data-message]`, SECOND_DRAFT);
			await browser.click('button[aria-label="返回主对话"]');
			await shows(world, main, ROOT_CONVERSATION, PARENT_ANSWER);
			await browser.reload();
			await shows(world, main, ROOT_CONVERSATION, PARENT_ANSWER);
			await browser.click(`${main} ${sender(second)}`);
			await shows(world, `${embedded} ${pane(second)}`, second, SECOND_ANSWER, "scout");
			await browser.wait(
				`${composer(`${embedded} ${pane(second)}`, "[data-message]")}?.textContent.trim() === "${SECOND_DRAFT}"`,
			);
		}),
);
