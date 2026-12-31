// Select a Roslyn workspace without reading project XML or executing project-local tools.
import { readdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { LspProject, LspProvider } from "../../forge/editor/contract.server.ts";
import type { ProjectDetector } from "./contract.server.ts";

type Installer = (signal: AbortSignal) => Promise<string>;

export function csharpProvider(detectors: () => readonly ProjectDetector[], install: Installer): LspProvider {
	return {
		languageId: "csharp",
		extensions: ["cs"],
		async resolve({ workspacePath, path }, signal) {
			signal.throwIfAborted();
			const [workspace, file] = await Promise.all([realpath(workspacePath), realpath(path)]);
			const rel = relative(workspace, file);
			if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) return null;
			let nearest: LspProject | undefined;
			for (let root = dirname(file); ; root = dirname(root)) {
				signal.throwIfAborted();
				const entries = await readdir(root, { withFileTypes: true });
				signal.throwIfAborted();
				const files = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
				const projects = files.filter((name) => /^.+\.csproj$/i.test(name)).sort();
				if (!nearest && projects.length) {
					nearest = roslyn(install, root, projects);
					if (detectors().some((matches) => matches(files))) return nearest;
				}
				const solutions = files.filter((name) => /\.slnx?$/i.test(name));
				if (solutions.length === 1) return roslyn(install, root, [], solutions[0]);
				if (!relative(workspace, root)) return nearest ?? roslyn(install, workspace, []);
			}
		},
	};
}

function roslyn(install: Installer, rootPath: string, projects: string[], solution?: string): LspProject {
	const uri = (name: string) => pathToFileURL(join(rootPath, name)).href;
	return {
		rootPath,
		async launch(signal) {
			signal.throwIfAborted();
			const server = process.env.PIGDEV_ROSLYN_PATH || (await install(signal));
			if (process.env.PIGDEV_ROSLYN_PATH && !isAbsolute(server)) throw new Error("PIGDEV_ROSLYN_PATH must be absolute");
			const dll = /\.dll$/i.test(server);
			return {
				transport: "stdio",
				completionSnippets: true,
				command: dll ? "dotnet" : server,
				args: [
					...(dll ? [server] : []),
					"--stdio",
					"--logLevel",
					"Warning",
					"--extensionLogDirectory",
					join(tmpdir(), "pigdev-roslyn"),
				],
				startupNotifications: solution
					? [{ method: "solution/open", params: { solution: uri(solution) } }]
					: projects.length
						? [{ method: "project/open", params: { projects: projects.map(uri) } }]
						: [],
			};
		},
	};
}
