// Configurable keyboard commands for the resource graph.
import type { Command } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { spacePlugin } from "./plugin.ts";

export const DeleteSelection: Command = {
	id: spacePlugin.id("delete-selection"),
	title: messages.message("deleteSelection"),
	keys: ["delete"],
};
