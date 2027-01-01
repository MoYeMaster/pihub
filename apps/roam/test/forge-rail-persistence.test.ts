// Forge rail organization through native Chord transactions and a restarted Roam store.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, defineFacet, until } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { serveRailLayout } from "../../../extensions/forge/ui/rail-layout.server.ts";
import { RailImport, RailOrganization } from "../../../extensions/forge/ui/rail-layout.ts";
import { world } from "./things/world.ts";

const workspace = ids.workspace("forge-project");
const params = { workspace };
const person = { kind: "person", person: ids.person("forge-owner"), name: "Forge owner" } as const;
const another = { kind: "person", person: ids.person("forge-other"), name: "Another person" } as const;
const facets = [{ name: "forge-ui", facet: defineFacet(serveRailLayout) }];
const slot = (value: unknown) => JSON.stringify({ version: 1, lastUse: 1, value });

it("backs up first, merges legacy clients, shares edits live, and keeps them across a restart", async () => {
	const pi = await world(context, facets);
	try {
		await pi.host.root(
			async (first) => {
				const a = await first.get(RailOrganization, params);
				const importA = await first.get(RailImport, {});
				const raw = slot({
					folders: [{ id: "legacy-a", name: "Legacy A" }],
					tree: { root: ["group:legacy-a", "thing:free"], "legacy-a": ["thing:parent"] },
				});
				const backup = await importA.backup({ workspace, raw }, first);
				assert.deepEqual(a.layout.value.folders, [], "backup alone does not publish a layout");
				await assert.rejects(importA.migrate({ workspace, id: "missing" }, first), /back up/);
				assert.equal(await importA.migrate({ workspace, ...backup }, first), "verified");
				await pi.host.root(
					async (second) => {
						const b = await second.get(RailOrganization, params);
						const importB = await second.get(RailImport, {});
						const more = await importB.backup(
							{
								workspace,
								raw: slot({
									folders: [{ id: "legacy-b", name: "Legacy B" }],
									tree: {
										root: ["group:legacy-b"],
										"legacy-b": ["thing:parent", "thing:free"],
										"thing:parent": ["session:child"],
									},
								}),
							},
							second,
						);
						assert.equal(await importB.migrate({ workspace, ...more }, second), "conflict");
						assert.deepEqual(b.layout.value.tree["legacy-a"], ["thing:parent"], "the existing parent wins");
						assert.deepEqual(
							b.layout.value.tree["legacy-b"],
							["thing:free"],
							"a default root placement does not hide an old relationship",
						);
						await b.edit({ kind: "move", key: "thing:free", parent: "root", visible: [] }, second);
						const staleGroup = await importB.backup(
							{
								workspace,
								raw: slot({
									folders: [{ id: "legacy-b", name: "Legacy B" }],
									membership: { "thing:free": "legacy-b" },
								}),
							},
							second,
						);
						assert.equal(await importB.migrate({ workspace, ...staleGroup }, second), "conflict");
						assert.deepEqual(b.layout.value.tree["legacy-b"], [], "an explicit root move wins");
						assert.deepEqual(
							b.layout.value.tree["thing:parent"],
							["session:child"],
							"a new relationship still migrates",
						);
						await Promise.all([
							a.edit({ kind: "add", id: "a", name: "A" }, first),
							b.edit({ kind: "add", id: "b", name: "B" }, second),
						]);
						await b.edit({ kind: "move", key: "group:b", parent: "a", visible: [] }, second);
						await assert.rejects(
							a.edit(
								{
									kind: "move",
									key: "group:legacy-a",
									parent: "root",
									visible: [],
									anchor: { key: "group:b", side: "before" },
								},
								first,
							),
							/目标位置已改变/,
						);
						await assert.rejects(
							a.edit({ kind: "move", key: "group:a", parent: "b", visible: [] }, first),
							/下级/,
						);
						await b.edit({ kind: "remove-item", key: "thing:parent" }, second);
						assert.equal(
							await importB.migrate({ workspace, ...more }, second),
							"conflict",
							"receipt is repeatable",
						);
						const stale = await importB.backup({ workspace, raw: `${raw}\n` }, second);
						assert.equal(await importB.migrate({ workspace, ...stale }, second), "conflict");
						const empty = await importB.backup({ workspace, raw: slot({ folders: [] }) }, second);
						assert.equal(await importB.migrate({ workspace, ...empty }, second), "verified");
						const bad = await importB.backup({ workspace, raw: "{not JSON" }, second);
						assert.equal(await importB.migrate({ workspace, ...bad }, second), "unreadable");
					},
					context,
					{ principal: person },
				);
				const layout = await until(a.layout, (value) => value.removed.includes("thing:parent"), first);
				assert.deepEqual(layout.folders.map(({ id }) => id).sort(), ["a", "b", "legacy-a", "legacy-b"]);
				assert.deepEqual(layout.tree["legacy-a"], ["session:child"]);
			},
			context,
			{ principal: person },
		);
		await pi.host.root(
			async (ctx) => {
				assert.deepEqual((await ctx.get(RailOrganization, params)).layout.value.folders, []);
			},
			context,
			{ principal: another },
		);
		const reserved = await pi.host.root(
			async (ctx) =>
				(await ctx.get(RailImport, {})).backup(
					{
						workspace,
						raw: slot({ folders: [{ id: "after-restart", name: "After restart" }] }),
					},
					ctx,
				),
			context,
			{ principal: person },
		);
		await pi.stop(context);
		const restarted = await world(context, facets, { at: pi.path });
		try {
			await restarted.host.root(
				async (ctx) => {
					const layout = (await ctx.get(RailOrganization, params)).layout.value;
					assert.equal(layout.folders.length, 4);
					assert.deepEqual(layout.tree["legacy-a"], ["session:child"]);
					const importing = await ctx.get(RailImport, {});
					assert.equal(await importing.migrate({ workspace, ...reserved }, ctx), "verified");
					assert.equal((await ctx.get(RailOrganization, params)).layout.value.folders.length, 5);
				},
				context,
				{ principal: person },
			);
		} finally {
			await restarted.close(context);
		}
	} finally {
		await pi.close(context);
	}
});
