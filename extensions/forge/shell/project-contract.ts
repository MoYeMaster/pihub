// Generated public contract dependency from forge.project
import {
	arr,
	opt,
	editor,
	int,
	method,
	obj,
	participant,
	str,
	viewer,
	type Static,
	type IdOf,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./project-messages.ts";
import { projectPlugin } from "./project-plugin.ts";

export const BoardView = projectPlugin.view("board");
export const Fields = {
	title: str({ min: 1, max: 160 }),
	stage: int({ min: 0, max: 2 }),
	details: opt(str({ max: 32768 })),
	session: opt(str({ max: 1024 })),
	canvas: opt(str({ max: 1024 })),
	priority: int({ min: 0, max: 3 }),
};
export const Key = { id: int({ min: 1 }), revision: int({ min: 1 }) };
export const Task = obj({ ...Fields, ...Key });
export type Task = Static<typeof Task>;
export const Board = obj({ next: int({ min: 1 }), tasks: arr(Task, { max: 500 }) });
export const BoardKind = projectPlugin.thing("board", {
	version: 2,
	make: { atLeast: editor },
	state: { board: Board },
	methods: {
		list: method(obj({}), Board),
		add: method(obj(Fields)),
		change: method(Task),
		remove: method(obj(Key)),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["board", "list"], atLeast: viewer },
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "add", "change", "remove"],
			atLeast: participant,
		},
	},
});
export const BoardId = str<IdOf<typeof BoardKind>>();
