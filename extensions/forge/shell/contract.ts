import { editor, viewer, method, obj, str } from "@earendil-works/pi-roam/v1";
import { app } from "./plugin.ts";
import { messages } from "./messages.ts";
export const View = app.view("main");
export const Kind = app.thing("panel", {
	version: 1,
	make: { atLeast: editor },
	methods: { scope: method(obj({}), str()) },
	ticks: { read: { label: messages.message("read"), gives: ["scope"], atLeast: viewer } },
});
