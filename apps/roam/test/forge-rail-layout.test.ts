// Two isolated profiles share migrated Forge organization and the native, live project catalog.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { BoardKind as Canvas } from "@earendil-works/pi-roam/v1/canvas";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, ServerCommands, type SwitchAnswer, Things } from "@earendil-works/pi-roam/v1/server";
import { BROWSER_SKIP, Browser, DESKTOP, openPage, owner, targetPath } from "@earendil-works/pi-roam/v1/testing";
import { BoardKind } from "../../../extensions/forge/space/contract.ts";

it(
	"migrates a browser's Forge rail, syncs edits to an empty profile, and lists newly imported projects",
	{
		skip: BROWSER_SKIP,
		timeout: 240_000,
	},
	async (t) => {
		const page = await openPage(
			{
				plugins: [fileURLToPath(new URL("../../../extensions/forge/ui/", import.meta.url))],
				as: owner,
				viewport: DESKTOP,
				leaveOut: ["ssh"],
				ownServer: "switches a loaded plugin off and on",
			},
			context,
		);
		t.after(() => page.close(context));
		const commands = (await page.server.host.registry(ServerCommands, context)).value;
		const install = commands.get("plugin-install");
		assert.ok(install);
		const installed = (await install.run(context, {
			kind: "source",
			source: fileURLToPath(new URL("../../../extensions/forge/space/", import.meta.url)),
			turnOn: [],
		})) as { kind: string; failed: boolean; lines: string[] };
		assert.equal(installed.kind, "installed", installed.lines.join("\n"));
		assert.equal(installed.failed, false, installed.lines.join("\n"));
		const { board, canvas, path, workspace } = await page.server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const by = { kind: "person", person: page.as.person } as const;
			const { workspace } = await makeWorkspace(
				things,
				Project,
				{ workspace: pi, name: "Rail layout", input: { folder: page.server.home }, by },
				ctx,
			);
			const { thing: board } = await makeThing(things, BoardKind, { workspace, name: "Parent", input: {}, by }, ctx);
			const { thing: canvas } = await makeThing(things, Canvas, { workspace, name: "Child", input: {}, by }, ctx);
			return {
				board,
				canvas,
				workspace,
				path: targetPath([pi, workspace], { kind: "workspace", workspace }, { kind: "app", app: CodingApp }),
			};
		}, context);
		const command = commands.get("plugin-switch");
		assert.ok(command);
		const switchSpace = async (on: boolean) => {
			const result = (await command.run(context, { plugins: ["forge.space"], on })) as SwitchAnswer;
			assert.equal(result.ok, true, result.lines.join("\n"));
		};
		const parent = `[data-forge-rail-node="thing:${board}"]`;
		const child = `[data-forge-rail-node="thing:${canvas}"]`;
		const nested = `[data-forge-rail-container="thing:${board}"] ${child}`;
		const shown = (selector: string) => `document.querySelector(${JSON.stringify(selector)}) !== null`;
		const { browser } = page;
		await page.open(path);
		await browser.wait(`${shown(parent)} && ${shown(child)}`);
		const other = await Browser.start();
		t.after(() => other.close());
		const token = await browser.evaluate<string>(`localStorage.getItem(${JSON.stringify(SIGN_IN_STORAGE)})`);
		await other.size(DESKTOP);
		await other.open(`${page.origin}/_pi-roam/signed-in`);
		await other.evaluate(`localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)}, ${JSON.stringify(token)})`);
		await other.open(`${page.origin}${path}`);
		await other.wait(`${shown(parent)} && ${shown(child)}`);

		const key = JSON.stringify(`pi.page-slot:${page.as.person}:forge.ui.project-categories:${workspace}`);
		const raw = JSON.stringify({
			version: 1,
			lastUse: 1,
			value: {
				folders: [{ id: "legacy", name: "Old group" }],
				membership: { [`thing:${board}`]: "legacy" },
			},
		});
		await browser.evaluate(`localStorage.setItem(${key}, ${JSON.stringify(raw)})`);
		const unreadable = JSON.stringify(`pi.page-slot:${page.as.person}:forge.ui.project-categories:old-workspace`);
		await browser.evaluate(`localStorage.setItem(${unreadable}, 'not JSON')`);
		await browser.reload();
		const inGroup = shown(`[data-forge-rail-container="legacy"] ${parent}`);
		await Promise.all([browser.wait(inGroup), other.wait(inGroup)]);
		assert.equal(await browser.evaluate(`localStorage.getItem(${key})`), raw);
		assert.equal(await other.evaluate(`localStorage.getItem(${key})`), null);
		const group = '[data-forge-rail-node="group:legacy"]';
		await browser.wait(shown(`${group}[data-forge-rail-item]`));
		assert.equal(await browser.evaluate(`document.body.textContent.includes('旧项目布局')`), false);
		const groupIcon = `${group} .forge-ui-file-row > svg:first-child`;
		const groupName = `${group} .forge-ui-file-row > span`;
		const childIcon = `${child} .forge-ui-project-reference-row :has(> [data-coding-thing]) > span:first-child > svg`;
		const childName = `${child} [data-coding-row-name]`;
		assert.equal((await browser.box(groupIcon)).x, (await browser.box(childIcon)).x, "same-level icons align");
		assert.equal((await browser.box(groupName)).x, (await browser.box(childName)).x, "same-level labels align");
		const parentName = `${parent} [data-coding-row-name]`;
		assert.equal(
			(await browser.box(parentName)).x - (await browser.box(groupName)).x,
			10,
			"file-tree indent per level",
		);
		const box = await browser.box(parent);
		await browser.drag(child, box.x + box.width / 2, box.y + box.height / 2);
		await Promise.all([browser.wait(shown(nested)), other.wait(shown(nested))]);
		assert.equal((await browser.box(childName)).x - (await browser.box(parentName)).x, 10);
		const disclosure = `${parent} > .forge-ui-rail-item-toggle`;
		await browser.click(disclosure);
		await browser.wait(shown(`${disclosure}[aria-expanded="false"]`));
		assert.equal(await other.evaluate(shown(`${disclosure}[aria-expanded="true"]`)), true);
		await browser.reload();
		await browser.wait(shown(`${disclosure}[aria-expanded="false"]`));
		await browser.click(disclosure);
		await browser.wait(shown(`${disclosure}[aria-expanded="true"]`));
		const groupToggle = `${group} .forge-ui-file-row`;
		await other.click(groupToggle);
		await other.wait(shown(`${groupToggle}[aria-expanded="false"]`));
		assert.equal(await browser.evaluate(shown(`${groupToggle}[aria-expanded="true"]`)), true);
		await other.reload();
		await other.wait(shown(`${groupToggle}[aria-expanded="false"]`));
		await other.click(groupToggle);
		await other.wait(shown(`${groupToggle}[aria-expanded="true"]`));

		await other.click('.forge-ui-foot [aria-label="设置"]');
		await other.wait(
			`Array.from(document.querySelectorAll('[role="menuitem"]')).some((e) => e.textContent.includes('连接我的其他设备'))`,
		);
		await other.evaluate(
			`Array.from(document.querySelectorAll('[role="menuitem"]')).find((e) => e.textContent.includes('连接我的其他设备')).click()`,
		);
		await other.wait(shown("[data-another-device]"));
		await other.back();
		await other.wait(`!(${shown("[data-another-device]")})`);
		await other.click('[aria-label="切换项目"]');
		await other.wait(
			`Array.from(document.querySelectorAll('[role="menuitem"]')).some((e) => e.textContent.includes('打开项目'))`,
		);
		await other.evaluate(
			`Array.from(document.querySelectorAll('[role="menuitem"]')).find((e) => e.textContent.includes('打开项目')).click()`,
		);
		await other.wait(shown('[aria-label="搜索项目"]'));
		await page.server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			await makeWorkspace(
				things,
				Project,
				{
					workspace,
					name: "Nested imported project",
					input: { folder: page.server.home },
					by: { kind: "person", person: page.as.person },
				},
				ctx,
			);
		}, context);
		await other.wait(
			`Array.from(document.querySelectorAll('button')).some((e) => e.textContent.includes('Nested imported project'))`,
		);
		assert.deepEqual(other.errors, []);

		await switchSpace(false);
		await browser.wait(`!(${shown(parent)}) && ${shown(child)}`);
		await browser.reload();
		await browser.wait(`!(${shown(parent)}) && ${shown(child)}`);
		await switchSpace(true);
		await browser.wait(shown(nested));
		assert.deepEqual(browser.errors, []);
	},
);
