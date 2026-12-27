export type GitRow = { file: string; index: string; tree: string };
export type Mark = "ignored" | "modified" | "deleted" | "added";
const priority = { ignored: 0, modified: 1, deleted: 2, added: 3 };

export function gitMarks(files: readonly GitRow[], ignored: readonly string[]) {
	const entries = new Map<string, Mark>();
	const ignoredFolders = new Set<string>();
	const mark = (path: string, next: Mark) => {
		const old = entries.get(path);
		if (old === undefined || priority[next] > priority[old]) entries.set(path, next);
	};
	for (const path of ignored) {
		if (path.endsWith("/")) ignoredFolders.add(path.slice(0, -1));
		else mark(path, "ignored");
	}
	for (const { file, index, tree } of files) {
		const next = index === "?" || index === "A" || tree === "A" ? "added"
			: index === "D" || tree === "D" ? "deleted" : "modified";
		const path = file.endsWith("/") ? file.slice(0, -1) : file;
		mark(path, next);
		for (let slash = path.lastIndexOf("/"); slash > 0; slash = path.lastIndexOf("/", slash - 1))
			mark(path.slice(0, slash), next);
	}
	return { entries, ignoredFolders };
}

export function markOf({ entries, ignoredFolders }: ReturnType<typeof gitMarks>, path: string) {
	const mark = entries.get(path);
	if (mark) return mark;
	if (ignoredFolders.has(path)) return "ignored";
	for (let slash = path.lastIndexOf("/"); slash > 0; slash = path.lastIndexOf("/", slash - 1))
		if (ignoredFolders.has(path.slice(0, slash))) return "ignored";
}
