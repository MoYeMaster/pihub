// Prepare an isolated, headless Godot editor launch for the LSP host.

import { once } from "node:events";
import { constants } from "node:fs";
import { access, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join } from "node:path";
import type { LspLaunch } from "../../forge/editor/contract.server.ts";

export async function launchGodot(signal: AbortSignal, executable?: string): Promise<LspLaunch> {
	signal.throwIfAborted();
	const command = await godotExecutable(executable ?? process.env.PIGDEV_GODOT_EXECUTABLE);
	await rejectPortableEditor(command);
	const port = await freeLoopbackPort(signal);
	const settings = await mkdtemp(join(tmpdir(), "pigdev-godot-"));
	const dispose = () => rm(settings, { recursive: true, force: true, maxRetries: 3 });
	if (signal.aborted) {
		await dispose();
		signal.throwIfAborted();
	}
	return {
		transport: "tcp",
		port,
		command,
		// cwd is the project root. Port 0 lets the OS choose the unused debug adapter port.
		args: ["--headless", "--editor", "--recovery-mode", "--path", ".", "--lsp-port", String(port), "--dap-port", "0"],
		env: isolatedSettings(settings),
		dispose,
	};
}

async function godotExecutable(configured: string | undefined): Promise<string> {
	if (configured) {
		if (isAbsolute(configured) && (await isExecutable(configured))) return configured;
		throw new Error("The Godot executable setting must name an absolute path to an executable Godot 4 editor.");
	}
	const windows = process.platform === "win32";
	for (const dir of (process.env.PATH ?? "").split(delimiter)) {
		// Don't run an editor from the opened project or a relative PATH entry.
		if (!isAbsolute(dir)) continue;
		for (const name of ["godot", "godot4", "godot-mono"]) {
			const candidate = join(dir, windows ? `${name}.exe` : name);
			if (await isExecutable(candidate)) return candidate;
		}
	}
	throw new Error("Godot 4 editor not found. Set executable in pigdev.godotscript.json or add Godot to PATH.");
}

async function isExecutable(path: string): Promise<boolean> {
	try {
		await access(path, constants.X_OK);
		return (await stat(path)).isFile();
	} catch {
		return false;
	}
}

async function rejectPortableEditor(command: string): Promise<void> {
	const directory = dirname(await realpath(command));
	const directories = [directory];
	if (
		process.platform === "darwin" &&
		basename(directory) === "MacOS" &&
		basename(dirname(directory)) === "Contents"
	) {
		directories.push(join(directory, "../../.."));
	}
	for (const dir of directories) {
		for (const marker of ["._sc_", "_sc_"]) {
			// Self-contained Godot ignores HOME/APPDATA/XDG and would use the installed editor's settings.
			const present = await access(join(dir, marker)).then(
				() => true,
				() => false,
			);
			if (present)
				throw new Error(`Godot's portable mode cannot isolate its editor settings (${join(dir, marker)}).`);
		}
	}
}

async function freeLoopbackPort(signal: AbortSignal): Promise<number> {
	signal.throwIfAborted();
	const probe = createServer((socket) => socket.destroy());
	const listening = once(probe, "listening");
	probe.listen(0, "127.0.0.1");
	await listening;
	const address = probe.address();
	// Godot opens its own listener, so release the port before spawning it.
	await new Promise<void>((resolve, reject) => probe.close((error) => (error ? reject(error) : resolve())));
	signal.throwIfAborted();
	// Node's address() is a union; this server listened on TCP, not a Unix socket.
	if (!address || typeof address === "string") throw new Error("Couldn't reserve a Godot language server port.");
	return address.port;
}

function isolatedSettings(directory: string): Record<string, string> {
	switch (process.platform) {
		case "win32":
			return { APPDATA: directory, LOCALAPPDATA: directory };
		case "darwin":
			return { HOME: directory };
		default:
			return { XDG_CONFIG_HOME: directory, XDG_DATA_HOME: directory, XDG_CACHE_HOME: directory };
	}
}
