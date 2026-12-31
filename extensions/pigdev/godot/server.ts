import { contribute, defineFacet, plugin } from "@earendil-works/pi-roam/v1";
import { ProjectDetectors } from "../csharp/contract.server.ts";
import { isGodotCSharp } from "./project.ts";

const godotPlugin = plugin("pigdev.godot");

export default defineFacet((host) => {
	contribute(host, godotPlugin.id("detector"), (self) => {
		self.contribute(ProjectDetectors, isGodotCSharp);
	});
});
