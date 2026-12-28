// Resolve GDScript files to a Godot project without starting the editor.

import { lstat, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import type { LspProvider } from "../../forge/editor/contract.server.ts";
import { launchGodot } from "./godot-launch.ts";

export function godotProvider(executable?: () => string | undefined): LspProvider {
	return {
		languageId: "gdscript",
		extensions: [".gd"],
		async resolve({ workspacePath, path }, signal) {
			signal.throwIfAborted();
			if (!isWithin(workspacePath, path)) return null;
			const [workspace, script] = await Promise.all([canonicalPath(workspacePath), canonicalPath(path)]);
			if (!workspace || !script || !isWithin(workspace, script)) return null;
			let rootPath = dirname(script);
			while (isWithin(workspace, rootPath)) {
				signal.throwIfAborted();
				const projectFile = await lstat(join(rootPath, "project.godot")).catch(absent);
				if (projectFile?.isFile()) return { rootPath, launch: (signal) => launchGodot(signal, executable?.()) };
				if (!relative(workspace, rootPath)) break;
				rootPath = dirname(rootPath);
			}
			return null;
		},
	};
}

function isWithin(folder: string, path: string): boolean {
	const fromFolder = relative(folder, path);
	return !isAbsolute(fromFolder) && fromFolder !== ".." && !fromFolder.startsWith(`..${sep}`);
}

function canonicalPath(path: string): Promise<string | null> {
	return realpath(path).catch(absent);
}

function absent(error: unknown): null {
	if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return null;
	throw error;
}
