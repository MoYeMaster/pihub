// Agent file reads use the environment granted by the harness, with a bounded UTF-8 prefix.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { Node } from "../canvas.ts";
import { readResource } from "../read-resource.ts";

it("refuses a referenced file without the agent's working environment", async () => {
	await assert.rejects(readResource(resource("/notes.txt"), { env: async () => undefined }, ctx), /cannot work/);
});

it("reads at most 32 KiB and does not split a UTF-8 character", async () => {
	const folder = await mkdtemp(join(tmpdir(), "forge-space-resource-"));
	try {
		const path = join(folder, "notes.txt");
		const prefix = "a".repeat(32767);
		await writeFile(path, `${prefix}汉tail`);
		const node = resource(path);
		const env = new NodeExecutionEnv({ cwd: folder });
		assert.deepEqual(
			await readResource(
				node,
				{
					env: async (location) => {
						assert.deepEqual(location, { machine: node.machine, folder });
						return env;
					},
				},
				ctx,
			),
			{ text: prefix, truncated: true },
		);
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
});

function resource(body: string): Node {
	return { id: "file", revision: 1, x: 0, y: 0, kind: "文档", body, machine: "test-machine", points: [] };
}
