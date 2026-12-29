// Registers pinned HTML and CSS language servers from a shared install.

import { join } from "node:path";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { contributeNpmServers } from "../shared/npm-language-server.ts";
import { htmlCssPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	contributeNpmServers(host, htmlCssPlugin.id("provider"), {
		cache: "html-css-4.10.0",
		packages: ["vscode-langservers-extracted@4.10.0"],
		permissions: "workspace-read",
		servers: (modules) =>
			[
				{ languageId: "html", extensions: ["html", "htm"] },
				// The CSS service treats a null config as a lint configuration instead of using its defaults.
				{ languageId: "css", extensions: ["css"], settings: { css: {} } },
			].map((server) => ({
				...server,
				completionSnippets: true,
				cli: join(modules, "vscode-langservers-extracted", "bin", `vscode-${server.languageId}-language-server`),
			})),
	});
});
