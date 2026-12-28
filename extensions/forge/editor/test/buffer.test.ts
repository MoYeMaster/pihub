// Pure checks of the editor's disk-reconciliation and newline rules.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Text } from "@codemirror/state";
import { diskVersion, reconcile } from "../buffer.ts";

describe("disk reconciliation", () => {
	const base = diskVersion({ kind: "file", revision: "base", text: "old" });
	const disk = diskVersion({ kind: "file", revision: "disk", text: "external" });
	const missing = diskVersion({ kind: "missing" });
	it("reloads if the buffer is unchanged", () => {
		assert.deepEqual(reconcile(base, base.doc, disk), { kind: "reload", disk });
	});
	it("retains local edits separately from a disk change", () => {
		assert.deepEqual(reconcile(base, Text.of(["local"]), disk), { kind: "conflict", disk });
	});
	it("adopts a new revision that already contains the local edit", () => {
		assert.deepEqual(reconcile(base, disk.doc, disk), { kind: "reload", disk });
	});
	it("asks before recreating a deleted file", () => {
		assert.deepEqual(reconcile(base, base.doc, missing), { kind: "conflict", disk: missing });
	});
});

describe("line endings", () => {
	it("preserves consistent and mixed line endings on serialization", () => {
		for (const text of ["one\ntwo\n", "one\r\ntwo\r\n", "one\ntwo\r\n", "one\r\ntwo\n"]) {
			const { doc, separator } = diskVersion({ kind: "file", revision: "one", text });
			assert.equal(doc.sliceString(0, doc.length, separator), text);
		}
	});
});
