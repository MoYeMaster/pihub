import {
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	obj,
	opt,
	participant,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { spacePlugin } from "./plugin.ts";

export const BoardView = spacePlugin.view("board");
export const Fields = {
	title: str({ min: 1, max: 160 }),
	stage: int({ min: 0, max: 23 }),
	tags: opt(arr(str({ min: 1, max: 40 }), { max: 16 })),
	due: opt(str({ max: 10 })),
	subtasks: opt(arr(obj({ title: str({ min: 1, max: 160 }), done: bool() }), { max: 40 })),
	details: opt(str({ max: 32768 })),
	session: opt(str({ max: 1024 })),
	canvas: opt(str({ max: 1024 })),
	priority: int({ min: 0, max: 3 }),
};
export const Key = { id: int({ min: 1 }), revision: int({ min: 1 }) };
export const Task = obj({ ...Fields, ...Key });
export type Task = Static<typeof Task>;
export const Columns = arr(str({ min: 1, max: 48 }), { min: 3, max: 24 });
export const Move = { ...Key, stage: Fields.stage, before: opt(Key.id) };
export const Board = obj({ next: int({ min: 1 }), tasks: arr(Task, { max: 500 }), columns: opt(Columns) });
export const defaultColumns = ["待办", "进行中", "已完成"];
export const BoardKind = spacePlugin.thing("board", {
	version: 1,
	make: { atLeast: editor },
	state: { board: Board },
	methods: {
		list: method(obj({}), Board),
		add: method(obj(Fields)),
		change: method(Task),
		remove: method(obj(Key)),
		move: method(obj(Move)),
		columns: method(obj({ previous: Columns, columns: Columns })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["board", "list"], atLeast: viewer },
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "add", "change", "remove", "move", "columns"],
			atLeast: participant,
		},
	},
});
export const BoardId = str<IdOf<typeof BoardKind>>();
