// The full coding page must restore persisted nesting after a plugin disappears and the browser reloads.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BoardKind as Canvas } from "@earendil-works/pi-roam/v1/canvas";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, ServerCommands, type SwitchAnswer, Things } from "@earendil-works/pi-roam/v1/server";
import { BROWSER_SKIP, DESKTOP, openPage, owner, targetPath } from "@earendil-works/pi-roam/v1/testing";
import { BoardKind } from "../../../extensions/forge/space/contract.ts";

it(
	"restores the Forge rail nest after a plugin is switched off, the page reloads and it is switched on",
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
		const { board, canvas, path } = await page.server.host.root(async (ctx) => {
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
		const box = await browser.box(parent);
		await browser.drag(child, box.x + box.width / 2, box.y + box.height / 2);
		await browser.wait(shown(nested));

		await switchSpace(false);
		await browser.wait(`!(${shown(parent)}) && ${shown(child)}`);
		await browser.reload();
		await browser.wait(`!(${shown(parent)}) && ${shown(child)}`);
		await switchSpace(true);
		await browser.wait(shown(nested));
		assert.deepEqual(browser.errors, []);
	},
);
