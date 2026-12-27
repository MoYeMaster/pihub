import {
	arr,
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
import { projectPlugin as app } from "./plugin.ts";
export const CanvasView = app.view("canvas");
const Point = num({ min: -1000000, max: 1000000 });
export const Node = obj({
	id: str({ min: 1, max: 64 }),
	revision: int({ min: 1 }),
	x: Point,
	y: Point,
	kind: oneOf("文本", "文档", "表格", "图片", "视频", "音频", "3D", "笔画"),
	color: opt(oneOf("ink", "gray", "red", "orange", "yellow", "green", "blue", "violet")),
	width: opt(int({ min: 1, max: 16 })),
	body: str({ max: 32768 }),
	machine: str({ max: 200 }),
	points: arr(Point, { max: 6000 }),
});
export type Node = Static<typeof Node>;
const endpoint = str({ min: 1, max: 64 });
export const Edge = obj({ from: endpoint, to: endpoint });
export type Edge = Static<typeof Edge>;
export const Scene = obj({ nodes: arr(Node, { max: 600 }), edges: arr(Edge, { max: 1800 }) });
export const Canvas = app.thing("canvas", {
	version: 2,
	make: { atLeast: editor },
	state: { scene: Scene },
	methods: {
		location: method(obj({}), obj({ machine: str(), folder: str() })),
		put: method(Node),
		connect: method(Edge),
		disconnect: method(Edge),
		erase: method(obj({ id: str(), revision: int() })),
		list: method(obj({}), Scene),
	},
	ticks: {
		read: { label: messages.message("canvasRead"), gives: ["scene", "list", "location"], atLeast: viewer },
		write: {
			label: messages.message("canvasWrite"),
			gives: ["read", "put", "erase", "connect", "disconnect"],
			atLeast: participant,
		},
	},
});
