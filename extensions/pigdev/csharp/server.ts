import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { lspProvider } from "../../forge/editor/contract.server.ts";
import { ProjectDetectors } from "./contract.server.ts";
import { roslynInstaller } from "./install.ts";
import { csharpPlugin } from "./plugin.ts";
import { csharpProvider } from "./roslyn.ts";

export default defineFacet((host) => {
	host.serve(ProjectDetectors, { compose: (table) => Array.from(table, (item) => item.value) });
	contribute(host, csharpPlugin.id("provider"), (self) => {
		const detectors = self.registry(ProjectDetectors);
		const lifetime = new AbortController();
		self.open(
			async () => lifetime,
			(controller) => controller.abort(),
		);
		const install = roslynInstaller(self.registry(ServerRuntime).value.dataDir, lifetime.signal);
		lspProvider(
			self,
			csharpProvider(() => detectors.value, install),
		);
	});
});
