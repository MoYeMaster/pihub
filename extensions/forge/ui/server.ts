import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveChatBookmarks } from "./chat-bookmarks.server.ts";
import { serveProjectFolderDialog } from "./project-folder.server.ts";
import { serveRailLayout } from "./rail-layout.server.ts";

// The native folder picker belongs to the UI. Project file writes are served by forge.explorer.
export default defineFacet((host) => {
  serveProjectFolderDialog(host);
  serveRailLayout(host);
  serveChatBookmarks(host);
});
