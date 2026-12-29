// Registers the provider for the running Godot editor's local LSP server.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { lspProvider } from "../../forge/editor/contract.server.ts";
import { godotProvider } from "./godot-provider.ts";
import { godotScriptPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	contribute(host, godotScriptPlugin.id("provider"), (own) => {
		lspProvider(own, godotProvider());
	});
});
