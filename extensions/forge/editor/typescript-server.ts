// The built-in JavaScript/TypeScript providers install pinned tools into this Pi's data directory, not the project.

import { execFile } from "node:child_process";
import { access, mkdir } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { promisify } from "node:util";
import type { LspProvider } from "./lsp-provider.ts";

const run = promisify(execFile);
const SERVER = "typescript-language-server@4.4.1";
const TYPESCRIPT = "typescript@5.8.3";

export function typescriptProviders(dataDir: string, lifetime: AbortSignal): readonly LspProvider[] {
	const folder = join(dataDir, "forge-editor", "typescript-4.4.1-ts-5.8.3");
	const cli = join(folder, "node_modules", "typescript-language-server", "lib", "cli.mjs");
	const ts = join(folder, "node_modules", "typescript", "lib", "tsserver.js");
	let ready: Promise<void> | undefined;
	let retryAt = 0;
	const install = async (signal: AbortSignal) => {
		signal.throwIfAborted();
		lifetime.throwIfAborted();
		if (Date.now() < retryAt) throw Error("forge.editor: language server install failed; retry in a minute");
		ready ??= ensureInstalled(folder, cli, ts, lifetime).catch((error: unknown) => {
			ready = undefined;
			retryAt = Date.now() + 60_000;
			throw error;
		});
		await ready;
		signal.throwIfAborted();
	};
	const provider = (languageId: string, extensions: readonly string[]): LspProvider => ({
		languageId,
		extensions,
		resolve: async ({ workspacePath }) => ({
			rootPath: workspacePath,
			launch: async (signal) => {
				await install(signal);
				return {
					transport: "stdio",
					command: process.execPath,
					args: [cli, "--stdio"],
					initializationOptions: { tsserver: { path: ts }, disableAutomaticTypingAcquisition: true },
				};
			},
		}),
	});
	return [
		provider("typescript", ["ts", "mts", "cts"]),
		provider("typescriptreact", ["tsx"]),
		provider("javascript", ["js", "mjs", "cjs"]),
		provider("javascriptreact", ["jsx"]),
	];
}

async function ensureInstalled(folder: string, cli: string, ts: string, signal: AbortSignal): Promise<void> {
	try {
		await Promise.all([access(cli), access(ts)]);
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
		"--ignore-scripts",
		"--no-audit",
		"--no-fund",
		"--save-exact",
		SERVER,
		TYPESCRIPT,
	];
	await run(npm === undefined ? "npm" : process.execPath, npm === undefined ? args : [npm, ...args], {
		cwd: folder,
		signal,
		timeout: 120_000,
		windowsHide: true,
	});
}

async function npmCli(): Promise<string | undefined> {
	const roots = [dirname(process.execPath), ...(process.env.PATH ?? "").split(delimiter).filter(Boolean)];
	for (const root of roots) {
		const cli = join(root, "node_modules", "npm", "bin", "npm-cli.js");
		try {
			await access(cli);
			return cli;
		} catch {
			// Check the next Node or npm installation (on Windows a .cmd cannot be executed without a shell).
		}
	}
	if (process.platform === "win32") throw Error("forge.editor: npm was not found on this device");
	return undefined;
}
