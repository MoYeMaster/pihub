import {
	arr,
	bool,
	editor,
	int,
	method,
	num,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { spacePlugin as app } from "./plugin.ts";
export const CanvasView = app.view("canvas");
const Point = num({ min: -1000000, max: 1000000 });
export const Node = obj({
	id: str({ min: 1, max: 64 }),
	title: opt(str({ max: 120 })),
	revision: int({ min: 1 }),
	x: Point,
	w: opt(int({ min: 180, max: 2200 })),
	h: opt(int({ min: 100, max: 1800 })),
	group: opt(str({ max: 64 })),
	y: Point,
	kind: oneOf("文本", "文档", "表格", "图片", "视频", "音频", "3D", "笔画", "便签", "清单", "条目", "会话"),
	color: opt(oneOf("ink", "gray", "red", "orange", "yellow", "green", "blue", "violet")),
	width: opt(int({ min: 1, max: 16 })),
	body: str({ max: 32768 }),
	thumbnail: opt(str({ max: 4096 })),
	machine: str({ max: 200 }),
	points: arr(Point, { max: 6000 }),
});
export type Node = Static<typeof Node>;
const endpoint = str({ min: 1, max: 64 });
const EdgeFields = { from: endpoint, to: endpoint };
export const Edge = obj(EdgeFields);
const EdgeEdit = obj({ ...EdgeFields, strict: opt(bool()) });
const Edges = arr(Edge, { max: 1800 });
export type Edge = Static<typeof Edge>;
export const NodeChanges = arr(Node, { min: 1, max: 600 });
export const Scene = obj({ nodes: arr(Node, { max: 600 }), edges: Edges });
export type Graph = Static<typeof Scene>;
export const Canvas = app.thing("canvas", {
	version: 1,
	make: { atLeast: editor },
	state: { scene: Scene },
	methods: {
		location: method(obj({}), obj({ machine: str(), folder: str() })),
		put: method(Node),
		updateNodes: method(obj({ nodes: NodeChanges })),
		connect: method(EdgeEdit),
		disconnect: method(EdgeEdit),
		erase: method(obj({ id: str(), revision: int(), expectedEdges: opt(Edges) })),
		restore: method(obj({ node: Node, edges: Edges })),
		list: method(obj({}), Scene),
	},
	ticks: {
		read: { label: messages.message("canvasRead"), gives: ["scene", "list", "location"], atLeast: viewer },
		write: {
			label: messages.message("canvasWrite"),
			gives: ["read", "put", "updateNodes", "erase", "restore", "connect", "disconnect"],
			atLeast: participant,
		},
	},
});

/** Whether this node kind stores a reference to a file on a machine. */
export function isFileNode(kind: Node["kind"]): boolean {
	return kind === "文档" || kind === "表格" || kind === "图片" || kind === "视频" || kind === "音频" || kind === "3D";
}
