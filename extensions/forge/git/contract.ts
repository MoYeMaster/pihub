import { Server, WorkspaceId, arr, bool, editor, event, lit, method, num, obj, opt, str, union, viewer, type Static } from "@earendil-works/pi-roam/v1";
import { Location } from "@earendil-works/pi-roam/v1/harness";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { FilePath } from "@earendil-works/pi-roam/v1/files";
import { app } from "./plugin.ts";
import { messages } from "./messages.ts";
export const View = app.view("main");

const run = { conversation: num(), first: num(), worker: opt(str({ max: 36 })) };
const ToolEvent = union([
	obj({ kind: lit("before"), ...run, at: Location, task: num(), file: str({ max: 4096 }), others: opt(arr(str({ max: 4096 }))), title: str({ max: 180 }), delegation: opt(bool()), subagent: opt(bool()), source: opt(obj({ conversation: num(), task: num(), mixed: opt(bool()) })) }),
	obj({ kind: lit("after"), ...run, at: Location, task: num(), blocked: bool() }),
	obj({ kind: lit("end"), ...run, at: Location, last: num(), interrupted: opt(bool()) }),
]);
export type ToolEvent = Static<typeof ToolEvent>;

/** Records native tool boundaries; only the session's worker can call it. */
export const DialogueTracking = app.remote("dialogue-tracking", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { record: method(ToolEvent, bool()) },
});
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

const DialogueChanged = bool();

/** Shared project event emitted only after the server has handled a run's end. */
export const DialogueUpdates = app.local("dialogue-updates", {
	version: 1,
	params: { workspace: WorkspaceId },
	members: { changed: event(DialogueChanged), publish: method(bool()) },
});

/** Project-level access for the dock; no Git management thing has to exist. */
export const ProjectGit = app.remote("project-git", {
	version: 1,
	params: { workspace: WorkspaceId, machine: MachineId, folder: FilePath },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { query: method(Request, str()), apply: method(Request, str()) },
	events: { changed: DialogueChanged },
});
