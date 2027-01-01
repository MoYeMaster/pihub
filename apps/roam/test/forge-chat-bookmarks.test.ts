// Forge bookmarks are live for the current person and cannot resurrect from a stale browser backup.
import assert from "node:assert/strict";
import { it } from "node:test";
import { constant, BACKGROUND_CONTEXT as context, defineFacet, until } from "@earendil-works/pi-roam/v1";
import { callerKey, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { ids, ROOT_CONVERSATION } from "@earendil-works/pi-roam/v1/testing";
import { serveChatBookmarks } from "../../../extensions/forge/ui/chat-bookmarks.server.ts";
import { ChatBookmarks } from "../../../extensions/forge/ui/chat-bookmarks.ts";
import { world } from "./things/world.ts";

const person = { kind: "person", person: ids.person("bookmarker"), name: "Reader" } as const;
const other = { kind: "person", person: ids.person("other-bookmarker"), name: "Other reader" } as const;
const stranger = { kind: "person", person: ids.person("stranger"), name: "Stranger" } as const;
const params = { session: ids.session("bookmarked"), conversation: ROOT_CONVERSATION };
const access = defineFacet((host) => {
	host.serve(SessionAccess, ({ callerKey: caller }) => ({
		answer: constant(
			caller === callerKey(person) || caller === callerKey(other)
				? { ticks: ["read"], agentThing: ids.thing("agent") }
				: null,
		),
	}));
});

it("merges bookmark imports and concurrent edits for one person; respects session reads", async () => {
	const pi = await world(context, [
		{ name: "forge-ui", facet: defineFacet(serveChatBookmarks) },
		{ name: "session-access", facet: access },
	]);
	try {
		await pi.host.root(
			async (ctx) => {
				const a = await ctx.get(ChatBookmarks, params);
				const raw = JSON.stringify({ version: 1, lastUse: 1, value: [1, 2, 2, 0] });
				await a.importLegacy({ raw }, ctx);
				assert.deepEqual(a.entries.value, [1, 2]);
				await pi.host.root(
					async (second) => {
						const b = await second.get(ChatBookmarks, params);
						await Promise.all([a.set({ entry: 3, saved: true }, ctx), b.set({ entry: 1, saved: false }, second)]);
						await b.importLegacy({ raw }, second);
					},
					context,
					{ principal: person },
				);
				assert.deepEqual(
					await until(a.entries, (entries) => entries.includes(3) && !entries.includes(1), ctx),
					[2, 3],
				);
			},
			context,
			{ principal: person },
		);
		await pi.host.root(
			async (ctx) => {
				assert.deepEqual((await ctx.get(ChatBookmarks, params)).entries.value, []);
			},
			context,
			{ principal: other },
		);
		await assert.rejects(
			pi.host.root((ctx) => ctx.get(ChatBookmarks, params), context, { principal: stranger }),
			/no read access/,
		);
	} finally {
		await pi.close(context);
	}
});
