// Owns a language server's stdio or IPv4 loopback streams and child process.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { createConnection, type Socket } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import type { LspLaunch } from "./lsp-provider.ts";

/** Streams and lifetime of one language server connection. */
export interface LspTransport {
	input: NodeJS.ReadableStream;
	output: NodeJS.WritableStream;
	ended: AbortSignal;
	close(): Promise<void>;
}

/** Starts a trusted command without a shell, or connects to a server already on this device. */
export async function openLspTransport(
	launch: LspLaunch,
	rootPath: string,
	signal: AbortSignal,
): Promise<LspTransport> {
	const ended = new AbortController();
	const command = launch.command;
	let child: ReturnType<typeof startChild> | undefined;
	let socket: Socket | undefined;
	let closing: Promise<void> | undefined;
	const close = () => {
		closing ??= closeTransport(socket, child, launch.dispose);
		return closing;
	};
	try {
		signal.throwIfAborted();
		if (command !== undefined) child = startChild(command, launch, rootPath, ended);
		const ready = AbortSignal.any([signal, ended.signal, AbortSignal.timeout(20_000)]);
		if (child) await once(child.process, "spawn", { signal: ready });
		switch (launch.transport) {
			case "stdio": {
				if (!child) throw new Error("forge.editor: stdio requires a language server command");
				return { input: child.process.stdout, output: child.process.stdin, ended: ended.signal, close };
			}
			case "tcp":
				socket = await connectLoopback(launch.port, child ? "starting" : "running", ready);
				socket.on("error", (error) => ended.abort(error));
				socket.once("close", () => ended.abort());
				return { input: socket, output: socket, ended: ended.signal, close };
		}
	} catch (error) {
		await close().catch(() => {});
		throw error;
	}
}

function startChild(command: string, launch: LspLaunch, rootPath: string, ended: AbortController) {
	const process = spawn(command, launch.args ?? [], {
		cwd: rootPath,
		env: launch.env ? { ...globalThis.process.env, ...launch.env } : undefined,
		stdio: ["pipe", "pipe", "pipe"],
		windowsHide: true,
	});
	const closed = new Promise<void>((resolve) => {
		process.once("close", () => resolve());
	});
	process.once("exit", (code, signal) =>
		ended.abort(new Error(`forge.editor: language server exited (${signal ?? code})`)),
	);
	process.on("error", (error) => ended.abort(error));
	// A child can exit before the JSON-RPC connection installs its stream listeners.
	process.stdin.on("error", (error) => ended.abort(error));
	process.stdout.on("error", (error) => ended.abort(error));
	process.stderr.on("error", (error) => ended.abort(error));
	process.stderr.resume();
	if (launch.transport === "tcp") process.stdout.resume();
	return { process, closed };
}

async function connectLoopback(port: number, server: "starting" | "running", signal: AbortSignal): Promise<Socket> {
	for (;;) {
		signal.throwIfAborted();
		const socket = createConnection({ port, host: "127.0.0.1" });
		try {
			await once(socket, "connect", { signal });
			socket.setNoDelay(true);
			return socket;
		} catch (error) {
			socket.destroy();
			if (server === "running" || !(error instanceof Error && "code" in error && error.code === "ECONNREFUSED"))
				throw error;
			await delay(100, undefined, { signal, ref: false });
		}
	}
}

async function closeTransport(
	socket: Socket | undefined,
	child: ReturnType<typeof startChild> | undefined,
	dispose: LspLaunch["dispose"],
) {
	try {
		socket?.destroy();
		if (child) {
			const { process, closed } = child;
			const timer = setTimeout(() => process.kill("SIGKILL"), 1_000);
			timer.unref();
			try {
				process.kill();
				process.stdin.destroy();
				process.stdout.destroy();
				process.stderr.destroy();
				await closed;
			} finally {
				clearTimeout(timer);
			}
		}
	} finally {
		await dispose?.();
	}
}
