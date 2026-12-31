// Private, machine-scoped edit history. Only completed tool targets enter the journal.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { diff, type DiffEntry, promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import type { Delta } from "./tracking.ts";

const compress = promisify(gzip);
const expand = promisify(gunzip);

export function journalDirectory(dataDir: string, machine: string, root: string) {
	const folder = root.replace(/^\\\\\?\\/, "").replace(/\\/g, "/");
	const id = createHash("sha256").update(machine).update("\0").update(/^[a-z]:/i.test(folder) ? folder.toLowerCase() : folder).digest("hex");
	return join(dataDir, "forge-git", id);
}

export async function atomicWrite(file: string, data: string | Uint8Array) {
	const temp = `${file}.${randomUUID()}.tmp`;
	try {
		await writeFile(temp, data, { mode: 0o600 });
		await rename(temp, file);
	} finally { await rm(temp, { force: true }); }
}

export function contentId(text: string | null) {
	return text === null ? "-" : createHash("sha256").update(text).digest("hex");
}

export async function remember(directory: string, text: string | null) {
	const id = contentId(text);
	if (text !== null) {
		await mkdir(directory, { recursive: true, mode: 0o700 });
		await atomicWrite(join(directory, id), await compress(text));
	}
	return id;
}

export async function content(directory: string, id: string) {
	if (id === "-") return null;
	if (!/^[0-9a-f]{64}$/.test(id)) throw Error("无效的文件版本");
	const text = (await expand(await readFile(join(directory, id)))).toString("utf8");
	if (contentId(text) !== id) throw Error("文件版本损坏");
	return text;
}

type Hunk = { oldStart: number; newStart: number; oldCount: number; newCount: number; lines: DiffEntry[] };

function lines(text: string | null) {
	return text?.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

// Node lists the first argument's exclusive lines as +1 and the second's as -1.
// Bound the quadratic case for large replacements; additions and deletions stay linear.
function differences(a: string[], b: string[]): DiffEntry[] {
	let start = 0, end = 0;
	while (start < a.length && a[start] === b[start]) start++;
	while (end < Math.min(a.length, b.length) - start && a[a.length - end - 1] === b[b.length - end - 1]) end++;
	const left = a.slice(start, a.length - end), right = b.slice(start, b.length - end);
	const result: DiffEntry[] = [];
	for (let i = 0; i < start; i++) result.push([0, a[i]!]);
	if (!left.length || !right.length || left.length * right.length > 25000000) {
		for (const line of left) result.push([1, line]);
		for (const line of right) result.push([-1, line]);
	} else {
		for (const entry of diff(left, right)) result.push(entry);
	}
	for (let i = a.length - end; i < a.length; i++) result.push([0, a[i]!]);
	return result;
}

/** Form unified hunks with three lines of context. All offsets are zero based until rendering. */
export async function compare(directory: string, { before, after }: Delta) {
	const [a, b] = await Promise.all([content(directory, before), content(directory, after)]);
	const entries = differences(lines(a), lines(b));
	const hunks: Hunk[] = [];
	let oldLine = 0, newLine = 0, cursor = 0;
	while (cursor < entries.length) {
		if (entries[cursor]![0] === 0) { cursor++; oldLine++; newLine++; continue; }
		const context = Math.min(3, cursor);
		let last = cursor;
		for (let i = cursor + 1; i < entries.length && i <= last + 7; i++) if (entries[i]![0]) last = i;
		const chunk = entries.slice(cursor - context, last + 4);
		const oldCount = chunk.filter(([op]) => op !== -1).length;
		const newCount = chunk.filter(([op]) => op !== 1).length;
		hunks.push({ oldStart: oldLine - context, newStart: newLine - context, oldCount, newCount, lines: chunk });
		cursor += chunk.length - context;
		oldLine += oldCount - context;
		newLine += newCount - context;
	}
	return hunks;
}

/** Rebuild from the recorded text, never fuzzy-match a patch against the user's current file. */
export async function undoHunks(directory: string, delta: Delta, source: string, undone: readonly string[], extra?: number) {
	const hunks = await compare(directory, delta);
	if (extra !== undefined && !hunks[extra]) throw Error("找不到代码块");
	const original = lines(source), result: string[] = [];
	let offset = 0;
	for (const [index, hunk] of hunks.entries()) {
		if (index !== extra && !undone.includes(`${delta.path}#${index}`)) continue;
		result.push(original.slice(offset, hunk.newStart).join(""));
		for (const [op, line] of hunk.lines) if (op !== -1) result.push(line);
		offset = hunk.newStart + hunk.newCount;
	}
	return result.join("") + original.slice(offset).join("");
}

export async function describe(directory: string, delta: Delta) {
	let additions = 0, deletions = 0;
	for (const hunk of await compare(directory, delta)) for (const [op] of hunk.lines) {
		if (op === -1) additions++;
		if (op === 1) deletions++;
	}
	return { path: delta.path, name: delta.path, status: delta.before === "-" ? "A" : delta.after === "-" ? "D" : "M", additions, deletions };
}

export async function render(directory: string, delta: Delta) {
	const output = [`diff --git a/${delta.path} b/${delta.path}`, `--- ${delta.before === "-" ? "/dev/null" : "a/" + delta.path}`,
		`+++ ${delta.after === "-" ? "/dev/null" : "b/" + delta.path}`];
	for (const hunk of await compare(directory, delta)) {
		const { oldStart, oldCount, newStart, newCount } = hunk;
		output.push(`@@ -${oldCount ? oldStart + 1 : oldStart},${oldCount} +${newCount ? newStart + 1 : newStart},${newCount} @@`);
		for (const [op, line] of hunk.lines) {
			output.push((op === 1 ? "-" : op === -1 ? "+" : " ") + line.replace(/\r?\n$/, ""));
			if (!line.endsWith("\n")) output.push("\\ No newline at end of file");
		}
	}
	return output.join("\n") + "\n";
}
