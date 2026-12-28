// Registers the Godot LSP provider and reads the executable path from the Pi's settings.

import { contribute, defineFacet, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { ConfigFiles, configFile, defineConfigFile, type LayerRead } from "@earendil-works/pi-roam/v1/server";
import { lspProvider } from "../../forge/editor/contract.server.ts";
import { godotProvider } from "./godot-provider.ts";
import { godotScriptPlugin } from "./plugin.ts";

const GodotFile = defineConfigFile({
	name: "pigdev.godotscript.json",
	format: "jsonc",
	schema: obj({ executable: opt(str({ min: 1 })) }),
	display: { "/executable": "value" },
	reporters: [],
});

export default defineFacet((host, self) => {
	self.contribute(ConfigFiles, [GodotFile]);
	contribute(host, godotScriptPlugin.id("provider"), (own) => {
		const settings = own.follow(configFile(own, GodotFile).attach);
		lspProvider(
			own,
			godotProvider(() => {
				const { admin, pi } = settings.value.layers;
				return executableOf(admin) ?? executableOf(pi);
			}),
		);
	});
});

function executableOf(layer: LayerRead<{ executable?: string }>): string | undefined {
	return layer.kind === "read"
		? layer.value.executable
		: layer.kind === "unreadable"
			? layer.held?.value.executable
			: undefined;
}
