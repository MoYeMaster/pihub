import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveProjectFolderDialog } from "./project-folder.server.ts";

// The native folder picker belongs to the UI. Project file writes are served by forge.explorer.
export default defineFacet((host) => serveProjectFolderDialog(host));
