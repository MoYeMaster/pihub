import { type RefObject, useLayoutEffect, useState } from "react";
import type { Edge, Node } from "./canvas.ts";

export function Connections({
	edges,
	nodes,
	sceneNodes,
	viewport,
	selected,
	onSelect,
}: {
	edges: Edge[];
	nodes: Node[];
	sceneNodes: Node[];
	viewport: RefObject<HTMLDivElement | null>;
	selected?: Edge;
	onSelect: (edge: Edge) => void;
}) {
	const [sizes, measure] = useState(new Map<string, [number, number]>());
	const hasEdges = edges.length > 0;
	useLayoutEffect(() => {
		const root = viewport.current;
		if (!root || !hasEdges) return;
		const ids = new Set(sceneNodes.filter((n) => n.kind !== "笔画").map((n) => n.id));
		const observer = new ResizeObserver((entries) => {
			measure((prev) => {
				const next = new Map(prev);
				for (const { target } of entries) {
					const el = target as HTMLElement;
					next.set(el.dataset.node!, [el.offsetWidth, el.offsetHeight]);
				}
				return next;
			});
		});
		for (const el of root.querySelectorAll<HTMLElement>("article[data-node]")) {
			if (el.dataset.node && ids.has(el.dataset.node)) observer.observe(el);
		}
		return () => observer.disconnect();
	}, [sceneNodes, viewport, hasEdges]);
	const positions = new Map(
		nodes.map((n) => {
			const [w, h] = sizes.get(n.id) || [300, 100];
			return [n.id, { x: n.x + w / 2, y: n.y + h / 2 }];
		}),
	);
	return (
		<svg width="1" height="1" style={{ position: "absolute", overflow: "visible", pointerEvents: "none" }}>
			<title>节点连线</title>
			{edges.map((edge) => {
				const a = positions.get(edge.from),
					b = positions.get(edge.to);
				if (!a || !b) return null;
				const d = `M${a.x} ${a.y} L${b.x} ${b.y}`;
				const active = selected?.from === edge.from && selected.to === edge.to;
				return (
					<g key={`${edge.from.length}:${edge.from}${edge.to}`}>
						<path d={d} stroke={active ? "#2079ff" : "#7792b6"} strokeWidth={active ? 4 : 2.5} />
						<path
							d={d}
							data-connection=""
							stroke="transparent"
							strokeWidth={16}
							style={{ pointerEvents: "stroke", cursor: "pointer" }}
							onPointerDown={(e) => {
								if (e.button === 0) {
									e.stopPropagation();
									onSelect(edge);
								}
							}}
						/>
					</g>
				);
			})}
		</svg>
	);
}
