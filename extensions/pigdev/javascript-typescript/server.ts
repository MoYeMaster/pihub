// Registers the JS/TS language servers, reusing the editor's existing pinned tool cache.

import { join } from "node:path";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { contributeNpmServers } from "../shared/npm-language-server.ts";
import { javascriptTypeScriptPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	contributeNpmServers(host, javascriptTypeScriptPlugin.id("provider"), {
		cache: "typescript-4.4.1-ts-5.8.3",
		packages: ["typescript-language-server@4.4.1", "typescript@5.8.3"],
		files: ["typescript/lib/tsserver.js"],
		permissions: "host",
		servers: (modules) =>
			[
				{ languageId: "typescript", extensions: ["ts", "mts", "cts"] },
				{ languageId: "typescriptreact", extensions: ["tsx"] },
				{ languageId: "javascript", extensions: ["js", "mjs", "cjs"] },
				{ languageId: "javascriptreact", extensions: ["jsx"] },
			].map((server) => ({
				...server,
				cli: join(modules, "typescript-language-server", "lib", "cli.mjs"),
				initializationOptions: {
					tsserver: { path: join(modules, "typescript", "lib", "tsserver.js") },
					disableAutomaticTypingAcquisition: true,
				},
			})),
	});
});
