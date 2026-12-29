import {
	arr,
	int,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { FilePath } from "@earendil-works/pi-roam/v1/files";
import { forgeEditorPlugin } from "./plugin.ts";

export const EDITOR_FILE_LIMIT = 512 * 1024;
const Text = str({ max: EDITOR_FILE_LIMIT });
const Revision = str({ min: 64, max: 64, pattern: "^[0-9a-f]+$" });
const Offset = int({ min: 0, max: EDITOR_FILE_LIMIT });
const Span = { from: Offset, to: Offset };
const Path = obj({ path: FilePath });
const Document = obj({ path: FilePath, text: Text, offset: Offset });
const Snapshot = union([obj({ kind: lit("file"), text: Text, revision: Revision }), obj({ kind: lit("missing") })]);

/** Editor requests run at a workspace on its local machine, never on client-supplied executables or endpoints. */
export const EditorFiles = forgeEditorPlugin.remote("files", {
	version: 1,
	params: { workspace: WorkspaceId, machine: MachineId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		read: method(Path, Snapshot),
		write: method(
			obj({ path: FilePath, text: Text, revision: union([Revision, nul()]) }),
			union([obj({ kind: lit("saved"), revision: Revision }), obj({ kind: lit("conflict"), current: Snapshot })]),
		),
		complete: method(Document, arr(obj({ ...Span, label: str(), insert: str(), detail: opt(str()) }))),
		diagnostics: method(
			Document,
			arr(obj({ ...Span, message: str(), severity: oneOf("error", "warning", "info", "hint") })),
		),
		hover: method(Document, union([str({ max: 16000 }), nul()])),
		definition: method(Document, arr(obj({ path: FilePath, line: int({ min: 1 }), column: int({ min: 1 }) }))),
	},
});
