// Generated public contract dependency from forge.git
import { editor, viewer, method, obj, str, type Static } from "@earendil-works/pi-roam/v1";
import { app } from "./git-plugin.ts";
import { messages } from "./git-messages.ts";
export const View = app.view("main");
const Request = obj({
	op: str({ max: 32 }),
	path: str({ max: 4096 }),
	text: str({ max: 1100000 }),
	version: str({ max: 200 }),
});
export type Input = Static<typeof Request>;
export const Kind = app.thing("panel", {
	version: 1,
	make: { atLeast: editor },
	methods: { query: method(Request, str()), apply: method(Request, str()) },
	ticks: {
		read: { label: messages.message("read"), gives: ["query"], atLeast: viewer },
		write: { label: messages.message("write"), gives: ["read", "apply"], atLeast: editor },
	},
});
