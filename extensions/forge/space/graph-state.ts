// Atomically applies graph mutations; older drawing records are stored but cannot be edited as resource nodes.
import { checkValue, invalid, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { FilePath } from "@earendil-works/pi-roam/v1/files";
import { type Edge, type Graph, isFileNode, type Node } from "./canvas.ts";
import { messages } from "./messages.ts";

export type GraphEdit =
	| { kind: "write"; nodes: readonly Node[]; mode: "upsert" | "existing" }
	| { kind: "restore"; node: Node; edges: readonly Edge[] }
	| { kind: "remove"; id: string; revision: number; expectedEdges?: readonly Edge[] }
	| { kind: "connect" | "disconnect"; edge: Edge; strict?: boolean };

export function applyGraph(graph: Graph, change: GraphEdit): Graph {
	switch (change.kind) {
		case "write":
			return writeNodes(graph, change.nodes, change.mode);
		case "restore": {
			if (graph.nodes.some((node) => node.id === change.node.id)) reject("Node ID is occupied");
			validateNode(change.node);
			const nodes = [...graph.nodes, change.node];
			checkCapacity(nodes);
			const edges = [...graph.edges];
			for (const edge of change.edges) {
				if (!incident(edge, change.node.id)) reject("Connection does not belong to the restored node");
				appendEdge(nodes, edges, edge, true);
			}
			return { nodes, edges };
		}
		case "remove": {
			if (!graph.nodes.some((node) => node.id === change.id && node.revision === change.revision))
				reject("Stale node");
			const attached = graph.edges.filter((edge) => incident(edge, change.id));
			const expected = change.expectedEdges;
			if (
				expected &&
				(attached.length !== expected.length ||
					attached.some((edge) => !expected.some((old) => sameEdge(edge, old))))
			)
				reject("Connections changed");
			return {
				nodes: graph.nodes.filter(({ id }) => id !== change.id),
				edges: graph.edges.filter((edge) => !incident(edge, change.id)),
			};
		}
		case "connect": {
			const edges = [...graph.edges];
			appendEdge(graph.nodes, edges, change.edge, change.strict);
			return edges.length === graph.edges.length ? graph : { ...graph, edges };
		}
		case "disconnect": {
			const edges = graph.edges.filter((edge) => !sameEdge(edge, change.edge));
			if (edges.length !== graph.edges.length) return { ...graph, edges };
			if (change.strict) reject("Connection already removed");
			return graph;
		}
	}
}

function writeNodes(graph: Graph, changes: readonly Node[], mode: "upsert" | "existing"): Graph {
	const byId = new Map(graph.nodes.map((node) => [node.id, node]));
	const seen = new Set<string>();
	for (const node of changes) {
		const old = byId.get(node.id);
		if (
			seen.has(node.id) ||
			(old ? old.kind !== node.kind || old.revision + 1 !== node.revision : mode !== "upsert" || node.revision !== 1)
		)
			reject("Stale or duplicate node");
		validateNode(node);
		seen.add(node.id);
		byId.set(node.id, node);
	}
	const nodes = [...byId.values()];
	checkCapacity(nodes);
	return { ...graph, nodes };
}

function validateNode(node: Node) {
	if (node.kind === "笔画" || node.points.length) reject("The resource graph does not create drawing strokes");
	if (!node.body.trim()) {
		if (node.machine || node.thumbnail !== undefined) reject("An unlinked node cannot carry file metadata");
		return;
	}
	if (node.kind === "条目" && checkValue(ThingId, node.body) !== undefined) reject("Invalid Thing reference");
	if (node.kind === "会话" && checkValue(WorkspaceId, node.body) !== undefined) reject("Invalid session reference");
	if (isFileNode(node.kind) && (!node.machine || checkValue(FilePath, node.body) !== undefined))
		reject("Invalid file reference");
	if (node.thumbnail !== undefined && (node.kind !== "图片" || checkValue(FilePath, node.thumbnail) !== undefined))
		reject("Invalid thumbnail reference");
}

function checkCapacity(nodes: readonly Node[]) {
	if (nodes.length > 600 || JSON.stringify(nodes).length > 900_000) reject("Graph is full");
}

function appendEdge(nodes: readonly Node[], edges: Edge[], edge: Edge, strict = false) {
	if (
		edge.from === edge.to ||
		![edge.from, edge.to].every((id) => nodes.some((node) => node.id === id && node.kind !== "笔画"))
	)
		reject("Invalid connection endpoints");
	if (edges.some((old) => sameEdge(edge, old))) {
		if (strict) reject("Connection already exists");
		return;
	}
	if (edges.length >= 1800) reject("Graph has too many connections");
	edges.push(edge);
}

function incident(edge: Edge, id: string) {
	return edge.from === id || edge.to === id;
}

function sameEdge(a: Edge, b: Edge) {
	return (a.from === b.from && a.to === b.to) || (a.from === b.to && a.to === b.from);
}

function reject(reason: string): never {
	throw invalid("args", reason, { message: messages.message("canvasError") });
}
