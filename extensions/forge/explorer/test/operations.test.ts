// A file listing and search ignore entries Explorer cannot open.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { execute } from "../operations.ts";

it("keeps searching when a directory has an unsupported name", async () => {
	const root = "/project";
	const env: Parameters<typeof execute>[0] = {
		joinPath: async (parts) => ({ ok: true, value: parts.join("/") }),
		fileInfo: async (path) => ({ ok: true, value: { path, name: "notes.txt", kind: "file", size: 6, mtimeMs: 0 } }),
		canonicalPath: async (path) => ({ ok: true, value: path }),
		listDir: async (path) => {
			assert.equal(path, root);
			return { ok: true, value: [
				{ name: "archive.", path: `${root}/archive.`, kind: "directory", size: 0, mtimeMs: 0 },
				{ name: "notes.txt", path: `${root}/notes.txt`, kind: "file", size: 6, mtimeMs: 0 },
			] };
		},
		readTextFile: async () => ({ ok: true, value: "target" }),
		exists: async () => assert.fail("unexpected exists"),
		createDir: async () => assert.fail("unexpected createDir"),
		writeFile: async () => assert.fail("unexpected writeFile"),
		readBinaryFile: async () => assert.fail("unexpected readBinaryFile"),
	};
	const request = { path: "", text: "", version: "" };
	assert.deepEqual(await execute(env, root, { ...request, op: "list" }, false, BACKGROUND_CONTEXT), {
		root, rows: [{ name: "notes.txt", kind: "file" }],
	});
	assert.deepEqual(await execute(env, root, { ...request, op: "search", text: "target" }, false, BACKGROUND_CONTEXT), {
		rows: [{ key: "notes.txt", line: 1, fragment: "target" }], limited: false,
	});
});
