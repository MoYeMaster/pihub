import { method, obj, oneOf, Server, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { FileName, FilePath } from "@earendil-works/pi-roam/v1/files";
import { app } from "./plugin.ts";

const Entry = obj({ directory: FilePath, name: FileName });

export const ProjectFileWrites = app.remote("project-file-writes", {
  version: 1,
  params: { workspace: WorkspaceId, machine: MachineId },
  hostAddress: () => Server(),
  admission: obj({}),
  methods: {
    create: method(obj({ directory: FilePath, name: FileName, kind: oneOf("file", "folder") })),
    rename: method(obj({ source: Entry, name: FileName }), obj({ path: FilePath })),
    paste: method(obj({ source: Entry, directory: FilePath, mode: oneOf("copy", "move") }), obj({ path: FilePath })),
    remove: method(obj({ source: Entry })),
  },
});

