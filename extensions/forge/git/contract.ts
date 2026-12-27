import { Server, WorkspaceId, editor, viewer, method, obj, str, type Static } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { FilePath } from "@earendil-works/pi-roam/v1/files";
import { app } from "./plugin.ts";
import { messages } from "./messages.ts";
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

/** Project-level access for the dock; no Git management thing has to exist. */
export const ProjectGit = app.remote("project-git", {
	version: 1,
	params: { workspace: WorkspaceId, machine: MachineId, folder: FilePath },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { query: method(Request, str()), apply: method(Request, str()) },
});
