// Registers Red Hat's pinned YAML language server with local schema resolution.

import { join } from "node:path";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { contributeNpmServers } from "../shared/npm-language-server.ts";
import { yamlPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	contributeNpmServers(host, yamlPlugin.id("provider"), {
		cache: "yaml-2.0.0",
		packages: ["yaml-language-server@2.0.0"],
		permissions: "workspace-read",
		servers: (modules) => [
			{
				languageId: "yaml",
				extensions: ["yaml", "yml"],
				cli: join(modules, "yaml-language-server", "bin", "yaml-language-server"),
				settings: {
					yaml: { schemaStore: { enable: false }, kubernetesCRDStore: { enable: false, url: "" } },
					http: { proxyStrictSSL: true },
				},
			},
		],
	});
});
