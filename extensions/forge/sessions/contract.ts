import { editor, method, obj, str, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { app } from "./plugin.ts";
export const View = app.view("main");
export const Kind = app.thing("panel", {
	version: 1,
	make: { atLeast: editor },
	methods: { disk: method(obj({}), str()), clean: method(obj({}), str()), scope: method(obj({}), str()) },
	ticks: {
		write: { label: messages.message("write"), gives: ["clean"], atLeast: editor },
		read: { label: messages.message("read"), gives: ["scope", "disk"], atLeast: viewer },
	},
});
