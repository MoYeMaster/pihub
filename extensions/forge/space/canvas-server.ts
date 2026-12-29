// Persists the graph as a Roam Thing and resolves the workspace's resource picker location.
import { invalid } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { placeReachNow } from "@earendil-works/pi-roam/v1/server/files";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { Canvas, type Graph, Scene } from "./canvas.ts";
import { applyGraph } from "./graph-state.ts";
import { spacePlugin } from "./plugin.ts";

const SceneValue = spacePlugin.thingValue(Canvas, "scene", {
	version: 2,
	schema: Scene,
	empty: { nodes: [], edges: [] },
	// Version 1 nodes already match the current shape: the schema only gained optional fields.
	migrate: (old) => old as Graph,
});

export function serveCanvas(host: Parameters<typeof thingServer>[0]) {
	thingServer(host, Canvas, {
		values: [SceneValue],
		implement: ({ workspace, caller, thing, self }) => {
			const graph = SceneValue.at(self, thing);
			return {
				scene: () => graph.value,
				list: async () => graph.value.value,
				location: async (_, ctx) => {
					const { location } = await nearestDefaults(workspace, ctx);
					const home = location?.kind === "folder" ? location.location : undefined;
					const machine =
						home?.machine ??
						(location?.kind === "scratch" ? location.machine : undefined) ??
						((await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId);
					const access = await placeReachNow(await ctx.get(Things, {}), { workspace, machine }, caller, ctx);
					if (access.kind !== "use") throw invalid("args", "Machine Use required");
					return { machine, folder: home?.folder ?? "" };
				},
				put: (node, ctx) =>
					graph.update((before) => applyGraph(before, { kind: "write", mode: "upsert", nodes: [node] }), ctx),
				updateNodes: ({ nodes }, ctx) =>
					graph.update((before) => applyGraph(before, { kind: "write", mode: "existing", nodes }), ctx),
				connect: ({ strict, ...edge }, ctx) =>
					graph.update((before) => applyGraph(before, { kind: "connect", edge, strict }), ctx),
				disconnect: ({ strict, ...edge }, ctx) =>
					graph.update((before) => applyGraph(before, { kind: "disconnect", edge, strict }), ctx),
				erase: (args, ctx) => graph.update((before) => applyGraph(before, { kind: "remove", ...args }), ctx),
				restore: (args, ctx) => graph.update((before) => applyGraph(before, { kind: "restore", ...args }), ctx),
			};
		},
	});
}
