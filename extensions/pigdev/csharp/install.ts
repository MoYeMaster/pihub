// Install Microsoft's pinned .NET tool outside the workspace, shared by all C# sessions.
import { execFile } from "node:child_process";
import { addAbortListener } from "node:events";
import { access, glob, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const version = "5.13.0-1.26514.10";
const tool = "roslyn-language-server";

export function roslynInstaller(dataDir: string, lifetime: AbortSignal) {
	const folder = join(dataDir, "forge-editor", `roslyn-${version}`);
	let ready: Promise<string> | undefined;
	let retryAt = 0;
	return async (signal: AbortSignal): Promise<string> => {
		signal.throwIfAborted();
		lifetime.throwIfAborted();
		if (Date.now() < retryAt) throw Error("pigdev.csharp: Roslyn installation failed; retry in a minute");
		ready ??= install(folder, lifetime).catch((error: unknown) => {
			ready = undefined;
			retryAt = Date.now() + 60_000;
			throw error;
		});
		const cancelled = Promise.withResolvers<never>();
		const listener = addAbortListener(signal, () => cancelled.reject(signal.reason));
		try {
			return await Promise.race([ready, cancelled.promise]);
		} finally {
			listener[Symbol.dispose]();
		}
	};
}

async function install(folder: string, signal: AbortSignal): Promise<string> {
	const cached = await executable(folder);
	if (cached) return cached;
	if (process.env.FORGE_EDITOR_AUTO_INSTALL === "0") throw Error("pigdev.csharp: automatic installation is disabled");
	await mkdir(folder, { recursive: true, mode: 0o700 });
	await promisify(execFile)(
		"dotnet",
		[
			"tool",
			"install",
			tool,
			"--version",
			version,
			"--tool-path",
			folder,
			"--source",
			"https://api.nuget.org/v3/index.json",
		],
		{ cwd: folder, signal, timeout: 120_000, windowsHide: true },
	);
	const command = await executable(folder);
	if (!command) throw Error("pigdev.csharp: Roslyn executable missing after installation");
	return command;
}

async function executable(folder: string): Promise<string | undefined> {
	const windows = process.platform === "win32";
	const shim = join(folder, windows ? `${tool}.cmd` : tool);
	if (
		!(await access(shim).then(
			() => true,
			() => false,
		))
	)
		return;
	if (!windows) return shim;
	// Windows generates a .cmd shim. Launch its native target directly without a shell.
	const pattern = `.store/${tool}/${version}/${tool}.*/${version}/tools/*/*/${tool}.exe`;
	for await (const path of glob(pattern, { cwd: folder })) return join(folder, path);
}
