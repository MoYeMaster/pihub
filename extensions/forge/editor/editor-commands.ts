// Configurable commands scoped to the active file editor.

import type { Command } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { forgeEditorPlugin } from "./plugin.ts";

/** Writes the active editor buffer. */
export const SaveEditorFile: Command = {
	id: forgeEditorPlugin.id("save-file"),
	title: messages.message("save"),
	keys: ["mod+s"],
};

/** Opens the definition at the active editor's cursor. */
export const GoToEditorDefinition: Command = {
	id: forgeEditorPlugin.id("go-to-definition"),
	title: messages.message("definition"),
	keys: ["f12"],
};
