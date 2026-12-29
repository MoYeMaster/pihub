// Registers the pinned JSON and JSON with Comments language server.

import { join } from "node:path";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { contributeNpmServers } from "../shared/npm-language-server.ts";
import { jsonPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	contributeNpmServers(host, jsonPlugin.id("provider"), {
		cache: "json-4.10.0",
		packages: ["vscode-langservers-extracted@4.10.0"],
		permissions: "workspace-read",
		servers: (modules) =>
			["json", "jsonc"].map((languageId) => ({
				languageId,
				extensions: [languageId],
				cli: join(modules, "vscode-langservers-extracted", "bin", "vscode-json-language-server"),
				initializationOptions: { handledSchemaProtocols: ["file"] },
				completionSnippets: true,
			})),
	});
});
