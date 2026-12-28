// Local files, with snapshot-based saves that stage bytes before replacing a target.

import { createHash, randomUUID } from "node:crypto";
import { link, lstat, open, realpath, rename, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { forbidden, invalid } from "@earendil-works/pi-roam/v1";
import { EDITOR_FILE_LIMIT } from "./contract.ts";

export type Snapshot = { kind: "missing" } | { kind: "file"; text: string; revision: string };
export type Save = { kind: "saved"; revision: string } | { kind: "conflict"; current: Snapshot };

/** Whether a canonical path is below the canonical project folder. */
export function inside(root: string, path: string): boolean {
	const from = relative(root, path);
	return from !== "" && from !== ".." && !from.startsWith(`..${sep}`) && !isAbsolute(from);
}

/** Resolves links and refuses paths outside the project, including the parent of a deleted file. */
export async function projectFile(root: string, path: string): Promise<string> {
	if (!isAbsolute(path)) throw invalid("args", "forge.editor: expected an absolute path");
	let target: string;
	try {
		target = await realpath(path);
	} catch (error) {
		if (!missing(error)) throw error;
		// A dangling link isn't an absent regular file and must never be replaced by a save.
		await lstat(path).then(
			() => {
				throw invalid("args", "forge.editor: broken link");
			},
			(error: unknown) => {
				if (!missing(error)) throw error;
			},
		);
		const parent = await realpath(dirname(path));
		target = join(parent, relative(dirname(path), path));
	}
	if (!inside(root, target)) throw forbidden("forge.editor: the file is outside the project folder");
	return target;
}

/** Reads a bounded UTF-8 snapshot. Revisions identify exact bytes, not timestamps. */
export async function readSnapshot(path: string): Promise<Snapshot> {
	return (await readVersion(path)).snapshot;
}

/** Writes only over the expected revision and retains the file mode. Calls in this facet serialize by path. */
export class FileStore {
	private readonly saving = new Map<string, Promise<Save>>();

	async save(root: string, path: string, text: string, expected: string | null, signal?: AbortSignal): Promise<Save> {
		const target = await projectFile(root, path);
		const key = process.platform === "win32" ? target.toLowerCase() : target;
		const previous = this.saving.get(key);
		const next = (previous?.catch(() => {}) ?? Promise.resolve()).then(() =>
			replace(root, path, target, text, expected, signal),
		);
		this.saving.set(key, next);
		try {
			return await next;
		} finally {
			if (this.saving.get(key) === next) this.saving.delete(key);
		}
	}
}

async function replace(
	root: string,
	path: string,
	target: string,
	text: string,
	expected: string | null,
	signal?: AbortSignal,
): Promise<Save> {
	signal?.throwIfAborted();
	const data = Buffer.from(text);
	if (data.length > EDITOR_FILE_LIMIT || text.includes("\0") || !text.isWellFormed()) {
		throw invalid("args", "forge.editor: expected UTF-8 text of at most 512 KiB");
	}
	const starting = await readVersion(target);
	if (revisionOf(starting.snapshot) !== expected) return { kind: "conflict", current: starting.snapshot };
	const temporary = join(dirname(target), `.forge-editor-${randomUUID()}.tmp`);
	const file = await open(temporary, "wx", 0o600);
	try {
		try {
			await file.writeFile(data);
			if (starting.mode !== undefined) await file.chmod(starting.mode & 0o777);
			await file.sync();
		} finally {
			await file.close();
		}
		// The filesystem has no conditional rename. Recheck after staging, immediately before replacement.
		if ((await projectFile(root, path)) !== target) throw invalid("args", "forge.editor: the file location changed");
		const current = await readSnapshot(target);
		if (revisionOf(current) !== expected) return { kind: "conflict", current };
		signal?.throwIfAborted();
		if (expected === null) {
			// Hard-link creation refuses an existing name atomically, even if it appeared after the last check.
			try {
				await link(temporary, target);
			} catch (error) {
				if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
				return { kind: "conflict", current: await readSnapshot(target) };
			}
		} else {
			await rename(temporary, target);
		}
		return { kind: "saved", revision: revision(data) };
	} finally {
		await rm(temporary, { force: true });
	}
}

async function readVersion(path: string): Promise<{ snapshot: Snapshot; mode?: number }> {
	try {
		const entry = await lstat(path);
		if (!entry.isFile()) throw invalid("args", "forge.editor: expected a regular file");
		if (entry.size > EDITOR_FILE_LIMIT) throw invalid("args", "forge.editor: the file exceeds 512 KiB");
		const file = await open(path, "r");
		try {
			const { size, mode } = await file.stat();
			if (size > EDITOR_FILE_LIMIT) throw invalid("args", "forge.editor: the file exceeds 512 KiB");
			const data = Buffer.allocUnsafe(size + 1);
			let total = 0;
			while (total < data.length) {
				const { bytesRead } = await file.read(data, total, data.length - total, total);
				if (bytesRead === 0) break;
				total += bytesRead;
			}
			if (total !== size) throw invalid("args", "forge.editor: the file changed while it was read; retry");
			const bytes = data.subarray(0, total);
			return { snapshot: { kind: "file", text: decode(bytes), revision: revision(bytes) }, mode };
		} finally {
			await file.close();
		}
	} catch (error) {
		if (missing(error)) return { snapshot: { kind: "missing" } };
		throw error;
	}
}

function revisionOf(snapshot: Snapshot): string | null {
	return snapshot.kind === "file" ? snapshot.revision : null;
}

function revision(bytes: Uint8Array): string {
	return createHash("sha256").update(bytes).digest("hex");
}

function decode(bytes: Uint8Array): string {
	if (!bytes.includes(0)) {
		try {
			return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
		} catch {
			// The bytes came from disk, not the validated text wire contract.
		}
	}
	throw invalid("args", "forge.editor: only UTF-8 text files are editable");
}

function missing(error: unknown): boolean {
	return error instanceof Error && "code" in error && error.code === "ENOENT";
}
