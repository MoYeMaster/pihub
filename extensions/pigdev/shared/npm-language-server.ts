// Runs pinned language servers from this Pi's data directory, never from the project.

import { execFile } from "node:child_process";
import { addAbortListener } from "node:events";
import { access, mkdir } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { promisify } from "node:util";
import { contribute, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { type LspLaunch, type LspProvider, LspProviders } from "../../forge/editor/contract.server.ts";

type NodeServer = Pick<LspProvider, "languageId" | "extensions"> & {
	cli: string;
	initializationOptions?: unknown;
	settings?: Readonly<Record<string, unknown>>;
	completionSnippets?: true;
};

type Tool = {
	cache: string;
	packages: readonly string[];
	files?: readonly string[];
	servers: (modules: string) => readonly NodeServer[];
	permissions: "workspace-read" | "host";
};

const run = promisify(execFile);

/** Registers workspace-scoped providers and cancels their shared install when the plugin is unloaded. */
export function contributeNpmServers(host: FacetHost<PiRoamPrincipal>, id: string, tool: Tool): void {
	contribute(host, id, (self) => {
		const { dataDir } = self.registry(ServerRuntime).value;
		const lifetime = new AbortController();
		self.open(
			async () => lifetime,
			(lifetime) => lifetime.abort(),
		);
		self.contribute(LspProviders, npmProviders(dataDir, lifetime.signal, tool));
	});
}

/** Builds providers sharing one lazy install, with one attempt per minute after failure. */
export function npmProviders(dataDir: string, lifetime: AbortSignal, tool: Tool): readonly LspProvider[] {
	const folder = join(dataDir, "forge-editor", tool.cache);
	const modules = join(folder, "node_modules");
	const servers = tool.servers(modules);
	const files = [...servers.map(({ cli }) => cli), ...(tool.files ?? []).map((file) => join(modules, file))];
	let ready: Promise<void> | undefined;
	let retryAt = 0;
	return servers.map(({ cli, languageId, extensions, initializationOptions, settings, completionSnippets }) => ({
		languageId,
		extensions,
		resolve: async ({ workspacePath }) => ({
			rootPath: workspacePath,
			launch: async (signal): Promise<LspLaunch> => {
				signal.throwIfAborted();
				lifetime.throwIfAborted();
				if (Date.now() < retryAt) throw Error("forge.editor: language server install failed; retry in a minute");
				ready ??= ensureInstalled(folder, files, tool.packages, lifetime).catch((error: unknown) => {
					ready = undefined;
					retryAt = Date.now() + 60_000;
					throw error;
				});
				// Closing one editor session should not stop the install for every other session.
				const cancelled = Promise.withResolvers<never>();
				const listener = addAbortListener(signal, () => cancelled.reject(signal.reason));
				try {
					await Promise.race([ready, cancelled.promise]);
				} finally {
					listener[Symbol.dispose]();
				}
				signal.throwIfAborted();
				lifetime.throwIfAborted();
				// A schema URI supplied by a document must not trigger a network request.
				const permissions = tool.permissions === "workspace-read" ? workspaceRead(modules, workspacePath) : [];
				return {
					transport: "stdio",
					command: process.execPath,
					args: [...permissions, cli, "--stdio"],
					env: { NODE_OPTIONS: "" },
					initializationOptions,
					settings,
					completionSnippets,
				};
			},
		}),
	}));
}

function workspaceRead(modules: string, workspacePath: string): string[] {
	const allowed = new Set([modules, workspacePath]);
	if (process.platform === "win32") {
		// Node's permission checks are case-sensitive, but vscode-uri lowercases Windows drive letters.
		for (const path of [...allowed]) {
			allowed.add(path.replace(/^[A-Z]:/, (drive) => drive.toLowerCase()));
		}
	}
	return ["--permission", ...Array.from(allowed, (path) => `--allow-fs-read=${path}`)];
}

async function ensureInstalled(
	folder: string,
	files: readonly string[],
	packages: readonly string[],
	signal: AbortSignal,
): Promise<void> {
	try {
		await Promise.all(files.map((file) => access(file)));
		return;
	} catch {
		// A partial or absent install is replaced by npm; its scripts never run.
	}
	if (process.env.FORGE_EDITOR_AUTO_INSTALL === "0")
		throw Error("forge.editor: automatic language server installation is disabled");
	await mkdir(folder, { recursive: true, mode: 0o700 });
	const npm = await npmCli();
	const args = [
		"install",
		"--prefix",
		folder,
		"--registry=https://registry.npmjs.org",
		"--ignore-scripts",
		"--no-audit",
		"--no-fund",
		"--save-exact",
		...packages,
	];
	await run(npm === undefined ? "npm" : process.execPath, npm === undefined ? args : [npm, ...args], {
		cwd: folder,
		signal,
		timeout: 120_000,
		windowsHide: true,
	});
	await Promise.all(files.map((file) => access(file)));
}

async function npmCli(): Promise<string | undefined> {
	const roots = [dirname(process.execPath), ...(process.env.PATH ?? "").split(delimiter).filter(Boolean)];
	for (const root of roots) {
		const cli = join(root, "node_modules", "npm", "bin", "npm-cli.js");
		try {
			await access(cli);
			return cli;
		} catch {
			// Check the next installation (on Windows a .cmd cannot be executed without a shell).
		}
	}
	if (process.platform === "win32") throw Error("forge.editor: npm was not found on this device");
	return undefined;
}
