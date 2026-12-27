import { bool, method, obj, opt, Server } from "@earendil-works/pi-roam/v1";
import { FilePath } from "@earendil-works/pi-roam/v1/files";
import { ui } from "./plugin.ts";

export const ProjectFolderDialog = ui.remote("project-folder-dialog", {
  version: 1,
  params: {},
  hostAddress: () => Server(),
  admission: obj({}),
  methods: { choose: method(obj({ start: opt(FilePath), general: opt(bool()) }), obj({ folder: opt(FilePath) })) },
});

export function isLocalWindowsPage(): boolean {
  return /^Win/.test(navigator.platform) && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
}

