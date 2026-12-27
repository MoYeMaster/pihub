import { lstat, readdir, realpath, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
export type StorageReport = { groups: Record<string, number>; candidates: number; removed: number; skipped: number };

/** Inventories owned storage; pruning only applies to old files under the Node and V8 cache roots. */
export async function inventory(
	data: string,
	cache: string,
	operation: "scan" | "prune",
	nowMs = Date.now(),
): Promise<StorageReport> {
	const groups: Record<string, number> = {};
	let candidates = 0,
		removed = 0,
		skipped = 0,
		count = 0;
	const threshold = nowMs - 30 * 86400000;
	async function walk(path: string, group: string, eligible: boolean, depth = 0) {
		if (depth > 20 || ++count > 150000) {
			skipped++;
			return;
		}
		try {
			const info = await lstat(path);
			if (info.isSymbolicLink()) {
				skipped++;
				return;
			}
			if (info.isDirectory()) {
				if ((await realpath(path)) !== resolve(path)) {
					skipped++;
					return;
				}
				for (const child of await readdir(path)) await walk(join(path, child), group, eligible, depth + 1);
			} else if (info.isFile()) {
				if (
					eligible &&
					info.nlink === 1 &&
					info.mtimeMs < threshold &&
					info.ctimeMs < threshold &&
					info.atimeMs < threshold
				) {
					candidates += info.size;
					if (operation === "prune" && (await realpath(path)) === resolve(path)) {
						const now = await lstat(path);
						if (
							now.isFile() &&
							now.nlink === 1 &&
							now.dev === info.dev &&
							now.ino === info.ino &&
							now.ctimeMs === info.ctimeMs &&
							now.mtimeMs === info.mtimeMs &&
							now.atimeMs < threshold
						) {
							await unlink(path);
							removed += info.size;
							return;
						}
					}
				}
				groups[group] = (groups[group] ?? 0) + info.size;
			}
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== "ENOENT") skipped++;
		}
	}
	for (const [dir, label] of [
		["server", "服务数据库与索引"],
		["workers", "会话 Worker 数据"],
		["logs", "日志"],
		["plugin-copies", "插件副本"],
		["plugin-sources", "插件源"],
	])
		await walk(join(data, dir), label, false);
	for (const name of ["node", "v8", "models"])
		await walk(join(cache, name), name === "models" ? "模型目录缓存" : "编译缓存", name !== "models");
	return { groups, candidates, removed, skipped };
}
