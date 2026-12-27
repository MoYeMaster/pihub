// Pruning is limited to the instance's eligible compiler-cache files, even if other bytes are old.
import assert from "node:assert/strict";
import { access, link, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { inventory } from "../storage.ts";

it("scans without deletion, then prunes just the old single-link compiler file", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "forge-sessions-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const data = join(root, "data");
	const cache = join(root, "cache");
	const session = join(data, "workers", "session");
	const models = join(cache, "models");
	const node = join(cache, "node");
	const v8 = join(cache, "v8");
	const user = join(data, "user");
	for (const dir of [session, models, node, v8, user]) await mkdir(dir, { recursive: true });
	const old = join(node, "old");
	const live = join(session, "store.sqlite");
	const catalog = join(models, "catalog.json");
	const compiled = join(v8, "compiled");
	const project = join(user, "project.txt");
	await Promise.all([
		writeFile(old, "old"),
		writeFile(live, "session"),
		writeFile(catalog, "catalog"),
		writeFile(compiled, "v8"),
		writeFile(project, "project"),
	]);
	await link(live, join(node, "hard-link"));
	await symlink(session, join(node, "escapes"), process.platform === "win32" ? "junction" : "dir");
	// Advancing the clock also makes ctime old, which cannot be set with utimes.
	const future = Date.now() + 31 * 86_400_000;
	const scan = await inventory(data, cache, "scan", future);
	assert.deepEqual(scan, {
		groups: { "会话 Worker 数据": 7, 编译缓存: 12, 模型目录缓存: 7 },
		candidates: 5,
		removed: 0,
		skipped: 1,
	});
	assert.equal((await inventory(data, cache, "prune")).removed, 0, "not old yet");
	assert.equal((await inventory(data, cache, "prune", future)).removed, 5);
	await assert.rejects(access(old), { code: "ENOENT" });
	await assert.rejects(access(compiled), { code: "ENOENT" });
	await Promise.all([
		access(live),
		access(catalog),
		access(project),
		access(join(node, "hard-link")),
		access(join(node, "escapes")),
	]);
});
