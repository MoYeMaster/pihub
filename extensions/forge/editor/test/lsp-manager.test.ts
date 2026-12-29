// Exercises LSP over actual stdio and loopback TCP without starting a Roam server.

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LspManager } from "../lsp-manager.ts";
import type { LspLaunch, LspProvider } from "../lsp-provider.ts";
import { listen } from "./lsp-peer.ts";

const workspacePath = fileURLToPath(new URL(".", import.meta.url));
const path = resolve(workspacePath, "script.fake");
const position = { line: 0, character: 1 };
const input = { workspacePath, path, position };

function provider(launch: () => LspLaunch): LspProvider {
	return {
		languageId: "fake",
		extensions: ["fake"],
		resolve: async ({ workspacePath }) => ({ rootPath: workspacePath, launch }),
	};
}

function stdio(dispose: () => void): LspLaunch {
	return {
		transport: "stdio",
		command: process.execPath,
		args: [fileURLToPath(new URL("./lsp-peer.ts", import.meta.url)), "stdio"],
		dispose,
	};
}

describe("language server leases", () => {
	it("installs and starts one stdio provider lazily and uses each caller's supplied snapshot", async (t) => {
		const providers: LspProvider[] = [];
		const events: string[] = [];
		const manager = new LspManager({
			providers: () => providers,
			installProvider: async (extension) => {
				events.push(`install ${extension}`);
				providers.push(
					provider(() => {
						events.push("launch");
						return stdio(() => {
							events.push("dispose");
						});
					}),
				);
			},
		});
		t.after(() => manager.dispose());
		assert.deepEqual(events, []);
		const [first, second] = await Promise.all([
			manager.completion({ ...input, text: "first" }),
			manager.completion({ ...input, text: "second" }),
		]);
		assert.deepEqual(first, [{ label: "first" }]);
		assert.deepEqual(second, [{ label: "second" }]);
		await manager.completion({ ...input, text: "second" });
		assert.deepEqual(await manager.diagnostics({ ...input, text: "second" }), [
			{ range: { start: position, end: position }, message: "second" },
		]);
		assert.deepEqual(await manager.diagnostics({ ...input, text: "third" }), []);
		assert.deepEqual(await manager.hover({ ...input, text: "hover snapshot" }), {
			contents: { kind: "plaintext", value: "hover snapshot" },
		});
		assert.deepEqual(events, ["install .fake", "launch"]);
		await manager.closeWorkspace(workspacePath);
		assert.deepEqual(events, ["install .fake", "launch", "dispose"]);
	});

	it("releases a launch that finishes while its provider is being removed", async (t) => {
		const started = Promise.withResolvers<void>();
		const launch = Promise.withResolvers<LspLaunch>();
		let disposed = 0;
		const providers: LspProvider[] = [
			{
				languageId: "fake",
				extensions: ["fake"],
				resolve: async () => ({
					rootPath: workspacePath,
					launch: () => {
						started.resolve();
						return launch.promise;
					},
				}),
			},
		];
		const manager = new LspManager({ providers: () => providers });
		t.after(() => manager.dispose());
		const open = assert.rejects(manager.open({ ...input, text: "first" }), { name: "AbortError" });
		await started.promise;
		providers.pop();
		const refresh = manager.refreshProviders();
		launch.resolve(
			stdio(() => {
				disposed++;
			}),
		);
		await Promise.all([open, refresh]);
		assert.equal(disposed, 1);
	});

	it("closes a loopback session when its provider leaves the registry", async (t) => {
		let requests = 0;
		const server = createServer((socket) => {
			requests++;
			const rpc = listen(socket, socket, () => socket.end());
			socket.once("close", () => rpc.dispose());
		});
		server.listen(0, "127.0.0.1");
		await once(server, "listening");
		const address = server.address();
		assert.ok(address && typeof address === "object");
		const providers = [provider(() => ({ transport: "tcp", port: address.port }))];
		const manager = new LspManager({ providers: () => providers });
		t.after(async () => {
			await manager.dispose();
			await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
		});
		assert.deepEqual(await manager.definition({ ...input, text: "first" }), {
			uri: pathToFileURL(path).href,
			range: { start: position, end: position },
		});
		providers.pop();
		await manager.refreshProviders();
		assert.equal(await manager.completion({ ...input, text: "second" }), null);
		assert.equal(requests, 1);
	});
});
