/** Structured unified-diff output for the Git viewer. */
export type PatchLine = { kind: "add" | "remove" | "context" | "note"; oldLine?: number; newLine?: number; text: string };
export type PatchHunk = { oldStart: number; oldCount: number; newStart: number; newCount: number; section: string; lines: PatchLine[] };
export type PatchFile = {
	oldPath: string | null;
	newPath: string | null;
	path: string;
	status: "A" | "M" | "D" | "R";
	binary: boolean;
	additions: number;
	deletions: number;
	hunks: PatchHunk[];
};
export type PatchSection = { kind: "file"; file: PatchFile } | { kind: "notice"; lines: string[] };

type FileBuilder = PatchFile & { renameFrom?: string };
type Hunk = PatchHunk;
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;
const decode = (value: string) => value.startsWith('"') && value.endsWith('"')
	? value.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\")
	: value;
const strip = (value: string, prefix: string) => {
	const name = decode(value.split("\t")[0]!.trim());
	return name === "/dev/null" ? null : name.startsWith(prefix) ? name.slice(prefix.length) : name;
};

/** Splits `output` into file cards and labelled groups without keeping a raw <pre> dump. */
export function parsePatch(output: string): PatchSection[] {
	const sections: PatchSection[] = [];
	const lines = output.replace(/\r\n?/g, "\n").split("\n");
	let pending: string[] = [];
	let file: FileBuilder | undefined;
	let hunk: Hunk | undefined;
	let oldNo = 0, newNo = 0;
	const flushNotice = () => {
		while (pending.length && !pending[0]!.trim()) pending.shift();
		while (pending.length && !pending.at(-1)!.trim()) pending.pop();
		if (pending.length) sections.push({ kind: "notice", lines: pending });
		pending = [];
	};
	const flushFile = () => {
		if (!file) return;
		if (!file.path) file.path = file.newPath ?? file.oldPath ?? "文件";
		if (file.newPath === null) { file.status = "D"; file.path = file.oldPath ?? file.path; }
		else if (file.oldPath === null) { file.status = "A"; file.path = file.newPath; }
		else if (file.renameFrom || (file.oldPath && file.newPath && file.oldPath !== file.newPath)) {
			file.status = "R";
			file.path = file.newPath || file.path;
		}
		if (file.oldPath && file.newPath && file.oldPath !== file.newPath && !file.renameFrom) file.renameFrom = file.oldPath;
		const { renameFrom: _rename, ...plain } = file;
		sections.push({ kind: "file", file: plain });
		file = undefined; hunk = undefined;
	};
	for (const line of lines) {
		if (line === "暂存的更改" || line === "工作区更改") {
			flushFile();
			if (pending.length) flushNotice();
			pending.push(line);
			continue;
		}
		if (line.startsWith("diff --git ")) {
			flushFile(); flushNotice();
			const pair = /^a\/(.*) b\/(.*)$/.exec(line.slice(11));
			file = { oldPath: pair ? decode(pair[1]!) : null, newPath: pair ? decode(pair[2]!) : null,
				path: pair ? decode(pair[2]!) : "", status: "M", binary: false, additions: 0, deletions: 0, hunks: [] };
			continue;
		}
		if (!file) { if (line.trim()) pending.push(line); continue; }
		if (!hunk && line.startsWith("new file mode")) { file.status = "A"; file.oldPath = null; continue; }
		if (!hunk && line.startsWith("deleted file mode")) { file.status = "D"; file.newPath = null; continue; }
		if (line.startsWith("rename from ")) { file.renameFrom = decode(line.slice(12).trim()); file.status = "R"; continue; }
		if (line.startsWith("rename to ")) { const to = decode(line.slice(10).trim()); file.newPath = to; file.path = to; continue; }
		if (!hunk && line.startsWith("--- ")) { file.oldPath = strip(line.slice(4), "a/"); continue; }
		if (!hunk && line.startsWith("+++ ")) { file.newPath = strip(line.slice(4), "b/"); continue; }
		if (line.startsWith("@@ ")) {
			const match = HUNK.exec(line);
			if (match) {
				const oldStart = Number(match[1]), newStart = Number(match[3]);
				hunk = { oldStart, oldCount: Number(match[2] ?? 1), newStart, newCount: Number(match[4] ?? 1), section: match[5] ?? "", lines: [] };
				oldNo = oldStart; newNo = newStart;
				file.hunks.push(hunk);
			}
			continue;
		}
		if (!hunk) {
			if (line.startsWith("Binary files ") || line === "GIT binary patch") file.binary = true;
			continue;
		}
		if (line.startsWith("+")) {
			hunk.lines.push({ kind: "add", newLine: newNo++, text: line.slice(1) }); file.additions++;
		} else if (line.startsWith("-")) {
			hunk.lines.push({ kind: "remove", oldLine: oldNo++, text: line.slice(1) }); file.deletions++;
		} else if (line.startsWith(" ")) {
			hunk.lines.push({ kind: "context", oldLine: oldNo++, newLine: newNo++, text: line.slice(1) });
		} else if (line.startsWith("\\")) {
			hunk.lines.push({ kind: "note", text: line });
		} else if (!line && hunk.lines.length === 0) {
			continue;
		}
	}
	flushFile(); flushNotice();
	return sections;
}
