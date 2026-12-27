import { invalid } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { placeReachNow } from "@earendil-works/pi-roam/v1/server/files";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { Canvas, type Edge, type Node, Scene } from "./canvas.ts";
import { messages } from "./messages.ts";
import { projectPlugin as app } from "./plugin.ts";

const Data = app.thingValue(Canvas, "scene", {
	version: 2,
	schema: Scene,
	empty: { nodes: [], edges: [] },
	migrate: (old) => ({ nodes: (old as { nodes: Node[] }).nodes, edges: [] }),
});
function conflict(): never {
	throw invalid("args", "Scene conflict", { message: messages.message("canvasError") });
}
export function serveCanvas(host: Parameters<typeof thingServer>[0]) {
	thingServer(host, Canvas, {
		values: [Data],
		implement: ({ workspace, caller, thing, self }) => {
			const state = Data.at(self, thing);
			return {
				scene: () => state.value,
				list: async () => state.value.value,
				location: async (_, ctx) => {
					const { location } = await nearestDefaults(workspace, ctx);
					const machine =
						location?.kind === "folder"
							? location.location.machine
							: location?.machine ||
								((await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId);
					const access = await placeReachNow(await ctx.get(Things, {}), { workspace, machine }, caller, ctx);
					if (access.kind !== "use") throw invalid("args", "Machine Use required");
					return { machine, folder: location?.kind === "folder" ? location.location.folder : "" };
				},
				put: (node, ctx) =>
					state.update(({ nodes, edges }) => {
						const old = nodes.find((n) => n.id === node.id);
						if (old && old.kind !== node.kind) conflict();
						if (node.revision !== (old?.revision || 0) + 1 || (!old && nodes.length >= 600)) conflict();
						if (node.kind === "笔画" && (node.points.length < 4 || node.points.length % 2)) conflict();
						if (node.kind !== "笔画" && !node.body.trim()) conflict();
						const next = old ? nodes.map((n) => (n.id === node.id ? node : n)) : [...nodes, node];
						if (JSON.stringify(next).length > 900000) conflict();
						return { nodes: next, edges };
					}, ctx),
				connect: (edge, ctx) =>
					state.update(({ nodes, edges }) => {
						const { from, to } = edge;
						if (from === to || ![from, to].every((id) => nodes.some((n) => n.id === id && n.kind !== "笔画")))
							conflict();
						if (edges.some((e) => sameEdge(e, edge))) return { nodes, edges };
						if (edges.length >= 1800) conflict();
						return { nodes, edges: [...edges, edge] };
					}, ctx),
				disconnect: (edge, ctx) =>
					state.update(({ nodes, edges }) => ({ nodes, edges: edges.filter((e) => !sameEdge(e, edge)) }), ctx),
				erase: ({ id, revision }, ctx) =>
					state.update(({ nodes, edges }) => {
						if (!nodes.some((n) => n.id === id && n.revision === revision)) conflict();
						return {
							nodes: nodes.filter((n) => n.id !== id),
							edges: edges.filter((e) => e.from !== id && e.to !== id),
						};
					}, ctx),
			};
		},
	});
}

function sameEdge(a: Edge, b: Edge) {
	return (a.from === b.from && a.to === b.to) || (a.from === b.to && a.to === b.from);
}
