// Register Godot's language server with Forge Editor.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { lspProvider } from "../../forge/editor/contract.server.ts";
import { godotProvider } from "./godot-provider.ts";

export default defineFacet((_host, self) => {
	lspProvider(self, godotProvider);
});
