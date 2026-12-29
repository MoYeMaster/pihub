// Keeps local graph edits undoable without overwriting concurrent writes.

import type { ThingViewProps } from "@earendil-works/pi-roam/v1/web";
import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Canvas, Edge, Node } from "./canvas.ts";

type Held = ThingViewProps<typeof Canvas, ["scene"]>["held"];
type Edit =
	| { kind: "create" | "erase"; node: Node; edges: Edge[] }
	| { kind: "connect" | "disconnect"; edge: Edge }
	| { kind: "update"; before: Node[]; after: Node[] };

export function useGraphEdits(held: Held) {
	const action = useAction(held);
	const { write } = held.can;
	const { nodes, edges } = held.data.scene;
	const [past, pastSet] = useState<Edit[]>([]);
	const [future, futureSet] = useState<Edit[]>([]);
	const [notice, notify] = useState("");
	const record = (edit: Edit) => {
		pastSet((entries) => [...entries.slice(-29), edit]);
		futureSet([]);
		notify("");
	};
	async function create(node: Node) {
		if (!write || action.pending || (await action.run((ctx) => write.put(node, ctx))).kind !== "done") return false;
		record({ kind: "create", node, edges: [] });
		return true;
	}
	async function update(after: Node[]) {
		if (!write || action.pending || !after.length) return false;
		const before = after.flatMap((node) => {
			const old = nodes.find((value) => value.id === node.id);
			return old ? [old] : [];
		});
		if (
			before.length !== after.length ||
			(await action.run((ctx) => write.updateNodes({ nodes: after }, ctx))).kind !== "done"
		)
			return false;
		record({ kind: "update", before, after });
		return true;
	}
	async function erase(node: Node) {
		if (!write || action.pending) return false;
		const incident = edges.filter(({ from, to }) => from === node.id || to === node.id);
		if (
			(
				await action.run((ctx) =>
					write.erase({ id: node.id, revision: node.revision, expectedEdges: incident }, ctx),
				)
			).kind !== "done"
		)
			return false;
		record({ kind: "erase", node, edges: incident });
		return true;
	}
	async function edgeChange(kind: "connect" | "disconnect", edge: Edge) {
		if (
			!write ||
			action.pending ||
			(await action.run((ctx) => write[kind]({ ...edge, strict: true }, ctx))).kind !== "done"
		)
			return false;
		record({ kind, edge });
		return true;
	}
	async function travel(direction: "undo" | "redo") {
		if (!write || action.pending) return;
		const back = direction === "undo";
		const stack = back ? past : future;
		const entry = stack.at(-1);
		if (!entry) return;
		const remove = () => (back ? pastSet : futureSet)(stack.slice(0, -1));
		const conflict = () => {
			notify("相关节点已被修改，未覆盖现有内容。");
			remove();
		};
		let applied = entry;
		if (entry.kind === "update") {
			const expected = back ? entry.after : entry.before;
			const desired = back ? entry.before : entry.after;
			const next: Node[] = [];
			for (const [i, snapshot] of expected.entries()) {
				const current = nodes.find((node) => node.id === snapshot.id);
				if (!current || !sameNode(current, snapshot)) return conflict();
				next.push({ ...desired[i], revision: current.revision + 1 });
			}
			if ((await action.run((ctx) => write.updateNodes({ nodes: next }, ctx))).kind !== "done") return;
		} else if (entry.kind === "create" || entry.kind === "erase") {
			const current = nodes.find((node) => node.id === entry.node.id);
			if (back === (entry.kind === "create")) {
				if (!current || !sameNode(current, entry.node)) return conflict();
				if (
					(
						await action.run((ctx) =>
							write.erase({ id: current.id, revision: current.revision, expectedEdges: entry.edges }, ctx),
						)
					).kind !== "done"
				)
					return;
				applied = { ...entry, node: current };
			} else {
				if (current) return conflict();
				const node = { ...entry.node, revision: entry.node.revision + 1 };
				if ((await action.run((ctx) => write.restore({ node, edges: entry.edges }, ctx))).kind !== "done") return;
				applied = { ...entry, node };
			}
		} else if (entry.kind === "connect" || entry.kind === "disconnect") {
			const command = back === (entry.kind === "disconnect") ? "connect" : "disconnect";
			if ((await action.run((ctx) => write[command]({ ...entry.edge, strict: true }, ctx))).kind !== "done") return;
		}
		remove();
		(back ? futureSet : pastSet)((entries) => [...entries, applied]);
		notify("");
	}
	return {
		action,
		create,
		update,
		erase,
		edgeChange,
		travel,
		notice,
		canUndo: past.length > 0,
		canRedo: future.length > 0,
	};
}

function sameNode(a: Node, b: Node) {
	return (
		a.id === b.id &&
		a.kind === b.kind &&
		a.x === b.x &&
		a.y === b.y &&
		a.w === b.w &&
		a.h === b.h &&
		a.group === b.group &&
		a.title === b.title &&
		a.body === b.body &&
		a.machine === b.machine &&
		a.thumbnail === b.thumbnail
	);
}
