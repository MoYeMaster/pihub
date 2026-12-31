import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { execute as dispatch, type DialogueFile } from "../operations.ts";
import type { ToolEvent } from "../contract.ts";
import { shellTargets } from "../shell-targets.ts";
import { parsePatch } from "../patch.ts";
import { gitMarks, markOf, type GitRow } from "../status.ts";

type RepoResult = {
	root: string;
	head: string;
	branch: string;
	branches: string[];
	files: GitRow[];
	ignored: string[];
	token: string;
	discardToken: string;
	output: string;
};
type DialogueResult = {
	status?: string;
	aggregate?: boolean;
	readOnly?: boolean;
	unattributed?: number;
	files: DialogueFile[];
	additions: number;
	deletions: number;
	reverts: { all?: boolean; files?: string[]; hunks?: string[] };
	output: string;
	results: { key: string; files: DialogueFile[] }[];
};

it("Git file badges roll up additions, deletions and modifications but not individual ignored files", () => {
	const marks = gitMarks([
		{ file: "src/a/b.ts", index: "?", tree: "?" },
		{ file: "src/c.ts", index: " ", tree: "D" },
		{ file: "docs/d.md", index: "M", tree: " " },
		{ file: "deleted/e.md", index: "D", tree: " " },
	], ["src/ignored.tmp", "partial/file.tmp", "build/cache/"]);
	for (const [path, status] of Object.entries({
		"src/a/b.ts": "added", "src/a": "added", src: "added", "src/c.ts": "deleted",
		docs: "modified", deleted: "deleted", "partial/file.tmp": "ignored", "build/cache": "ignored", "build/cache/a": "ignored",
	})) assert.equal(markOf(marks, path), status, path);
	assert.equal(markOf(marks, "partial"), undefined);
	assert.equal(markOf(marks, "build"), undefined);
	assert.equal(markOf(marks, "src/other.ts"), undefined);
});

it("project Git uses a real worktree for snapshots, safe switching, diffs and bulk changes", async () => {
	const root = mkdtempSync(join(tmpdir(), "forge-dock-git-"));
	const run = (args: string[]) => {
		const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
		assert.equal(result.status, 0, result.stderr);
		return result.stdout.trim();
	};
	const dataDir = mkdtempSync(join(tmpdir(), "forge-journal-"));
	const execute = (env: ExecutionEnv, folder: string, input: Parameters<typeof dispatch>[2], write: boolean, ctx: typeof context,
		options?: Partial<NonNullable<Parameters<typeof dispatch>[5]>>) =>
		dispatch(env, folder, input, write, ctx, { dataDir, machine: "test", ...options });
	let failRead = false;
	const host = {
		id: "test",
		fileInfo: async (path: string) => existsSync(path) ? { ok: true, value: { kind: "file", size: 1 } } : { ok: false, error: { code: "not_found" } },
		joinPath: (parts: string[]) => ({ ok: true, value: join(...parts) }),
		readTextFile: async (path: string) => failRead ? { ok: false, error: { code: "denied" } } : existsSync(path) ? { ok: true, value: readFileSync(path, "utf8") } : { ok: false, error: { code: "not_found" } },
		writeFile: async (path: string, content: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, content); return { ok: true }; },
		renameFile: async (from: string, to: string) => { renameSync(from, to); return { ok: true }; },
		remove: async (path: string) => { rmSync(path, { force: true }); return { ok: true }; },
		canonicalPath: async (path: string) => ({ ok: true, value: resolve(path) }),
		exists: (path: string) => ({ ok: true, value: existsSync(path) }),
		exec(args: string[], options: { cwd: string; env: NodeJS.ProcessEnv;
			onOutput: (text: string, _: undefined, info: { stream: string }) => void }) {
			assert.ok(!args.includes("write-tree") && !args.includes("read-tree") && !args.includes("update-ref"));
			const result = spawnSync(args[0], args.slice(1), {
				cwd: options.cwd, env: { ...process.env, ...options.env }, encoding: "utf8",
			});
			if (result.error) throw result.error;
			options.onOutput(result.stdout, undefined, { stream: "stdout" });
			options.onOutput(result.stderr, undefined, { stream: "stderr" });
			return { ok: true, value: { exitCode: result.status } };
		},
	} as unknown as ExecutionEnv;
	// These calls name the result shape by operation; `execute` also serves unrelated operations through the same contract.
	const at = (folder: string) => async (op: string, path = "", text = "", version?: string) =>
		await execute(host, folder, { op, path, text, version: version ?? "" }, version !== undefined, context) as unknown as RepoResult;
	const call = at(root);
	const put = (path: string, text: string) => writeFileSync(join(root, path), text);
	try {
		put("readme.txt", "original\n");
		assert.deepEqual(await call("snapshot"), { root, empty: true });
		assert.equal(existsSync(join(root, ".git")), false);
		await call("init", "", "", "");
		assert.equal(readFileSync(join(root, "readme.txt"), "utf8"), "original\n");
		const unborn = await call("status");
		assert.equal(unborn.head, "");
		assert.deepEqual(unborn.files, [{ index: "?", tree: "?", file: "readme.txt" }]);
		await assert.rejects(() => call("init", "", "", ""), /已是 Git 仓库/);
		const child = join(root, "child");
		mkdirSync(child);
		await assert.rejects(() => execute(host, child, { op: "init", path: "", text: "", version: "" }, true, context), /已是 Git 仓库/);
		assert.equal(existsSync(join(child, ".git")), false);
		run(["symbolic-ref", "HEAD", "refs/heads/main"]);
		run(["config", "user.name", "Forge Test"]);
		run(["config", "user.email", "forge-test@example.invalid"]);
		put(".gitignore", "*.tmp\n/cache/\n"); put("readme.txt", "original\n");
		run(["add", "."]); run(["commit", "-m", "Initial"]); run(["branch", "review"]);
		const clean = await call("snapshot");
		assert.equal(clean.branch, "main");
		assert.deepEqual(clean.branches, ["main", "review"]);
		await call("switch", "review", "", clean.token!);
		assert.equal(run(["branch", "--show-current"]), "review");

		put("readme.txt", "staged\n"); run(["add", "readme.txt"]); put("readme.txt", "unstaged\n");
		put("new.txt", "new\n"); put("ignored.tmp", "x");
		mkdirSync(join(root, "cache")); put("cache/item", "x");
		const dirty = await call("snapshot");
		assert.deepEqual(dirty.ignored?.sort(), ["cache/", "ignored.tmp"]);
		await assert.rejects(() => call("switch", "main", "", dirty.token!), /切换前/);
		assert.match((await call("file-diff", "readme.txt")).output!, /\+staged[\s\S]*\+unstaged/);
		assert.match((await call("diff-all", "", "tree")).output!, /\+new/);

		const before = await call("status");
		put("readme.txt", "newer\n");
		await assert.rejects(() => call("discard-all", "", "", before.discardToken!), /仓库已改变/);
		const latest = await call("status");
		await call("discard-all", "", "", latest.discardToken!);
		assert.match(readFileSync(join(root, "readme.txt"), "utf8"), /^staged\r?\n$/);
		assert.equal(readFileSync(join(root, "new.txt"), "utf8"), "new\n");

		await call("stage-all", "", "", (await call("snapshot")).token!);
		assert.match(run(["diff", "--cached", "--name-only"]), /new\.txt/);
		await call("unstage-all", "", "", (await call("snapshot")).token!);
		assert.equal(run(["diff", "--cached", "--name-only"]), "");
		assert.equal(readFileSync(join(root, "new.txt"), "utf8"), "new\n");

		// A project folder inside a repository manages only its own subtree.
		put("child/inside.txt", "one\n");
		run(["add", "child/inside.txt"]); run(["commit", "-m", "Subfolder baseline"]);
		put("child/inside.txt", "two\n"); put("child/new.md", "new\n"); put("child/ignored.tmp", "x");
		put("readme.txt", "outside\n"); put("outside.tmp", "x");
		const nested = at(child);
		const inSub = await nested("snapshot");
		assert.equal(inSub.root, root);
		assert.deepEqual(inSub.files.map((f) => f.file).sort(), ["child/inside.txt", "child/new.md"]);
		assert.deepEqual(inSub.ignored, ["child/ignored.tmp"]);
		assert.match((await nested("file-diff", "child/inside.txt")).output!, /\+two/);
		assert.match((await nested("diff-all", "", "tree")).output!, /\+new/);
		await assert.rejects(() => nested("switch", "main", "", inSub.token!), /切换前/);
		await nested("stage-all", "", "", inSub.token!);
		assert.equal(run(["diff", "--cached", "--name-only"]).split("\n").sort().join("|"), "child/inside.txt|child/new.md");
		await nested("commit", "", "Scoped commit", (await nested("snapshot")).token!);
		assert.equal(run(["status", "--porcelain", "--", "child"]), "");
		assert.equal(readFileSync(join(root, "readme.txt"), "utf8"), "outside\n");
		assert.equal(readFileSync(join(root, "outside.tmp"), "utf8"), "x");

		// Per-conversation snapshots are scoped, persistent and immutable once finished.
		const folder = join(root, "tracked");
		mkdirSync(folder); put("tracked/a.txt", "a\n"); put("tracked/erase.txt", "erase\n");
		const original = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
		put("tracked/multi.txt", original);
		run(["add", "tracked"]); run(["commit", "-m", "Tracking baseline"]);
		const track = async (op: string, key: string, text = "") => await execute(
			host, folder, { op, path: key, text, version: "" },
			op.startsWith("dialogue-revert"), context,
		) as DialogueResult | null;

		const signal = async (turn: number, kind: ToolEvent["kind"], file = "", session = turn, task = turn, conversation = 1,
			extras: { delegation?: true; subagent?: true; source?: { conversation: number; task: number; mixed?: boolean }; interrupted?: boolean } = {}) => {
			const key = `native-${session}:${conversation}:${turn}`;
			// execute() receives only the already authorized worktree root and repo-relative file.
			const at = { machine: "test", folder } as ToolEvent["at"];
			const ids = { conversation, first: turn, at };
			const event: ToolEvent = kind === "before" ? { ...ids, kind, file, task, title: key, ...extras }
				: kind === "after" ? { ...ids, kind, task, blocked: false } : { ...ids, kind, last: turn + 10, ...(extras.interrupted ? { interrupted: true } : {}) };
			return execute(host, folder, { op: "", path: key, text: "", version: "" }, true, context,
				{ tracking: { event, file } });
		};
		const targets = ["a.txt", "erase.txt", "multi.txt", "new.txt"];
		for (const [i, name] of targets.entries()) await signal(99, "before", name, 99, i);
		put("tracked/a.txt", "a\nb\n"); put("tracked/new.txt", "one\ntwo\n"); rmSync(join(folder, "erase.txt"));
		const changed = original.replace("line 2\n", "line two\n").replace("line 18\n", "line eighteen\n");
		put("tracked/multi.txt", changed);
		put("readme.txt", "outside after baseline\n");
		for (const i of targets.keys()) await signal(99, "after", "", 99, i);
		await signal(99, "end");
		const finished = await track("dialogue-result", "native-99:1:99");
		assert.ok(finished);
		assert.equal(finished.files.length, 4);
		assert.equal(finished.additions, 5);
		assert.equal(finished.deletions, 3);
		assert.deepEqual(finished.files.map((f) => [f.name, f.status, f.additions, f.deletions]), [
			["a.txt", "M", 1, 0], ["erase.txt", "D", 0, 1], ["multi.txt", "M", 2, 2], ["new.txt", "A", 2, 0],
		]);
		// A later edit excludes one file from net totals, not from the original prompt's diff.
		put("tracked/new.txt", "external edit\n");
		const sidebar = await track("dialogue-list", "", "uncommitted");
		assert.deepEqual(sidebar?.results.find((row) => row.key === "native-99:1:99"), finished);
		put("tracked/new.txt", "one\ntwo\n");
		// Partial hunk revert changes only that hunk, then file and whole-diff revert restore the baseline.
		const firstHunk = await track("dialogue-revert-hunk", "native-99:1:99", JSON.stringify({ file: "multi.txt", hunk: 0 }));
		assert.deepEqual(firstHunk?.reverts.hunks, ["multi.txt#0"]);
		const mid = readFileSync(join(folder, "multi.txt"), "utf8").replace(/\r\n/g, "\n");
		assert.match(mid, /line 2\n/);
		assert.match(mid, /line eighteen\n/);
		const secondHunk = await track("dialogue-revert-hunk", "native-99:1:99", JSON.stringify({ file: "multi.txt", hunk: 1 }));
		assert.equal(secondHunk?.reverts.hunks?.length, 2);
		assert.equal(readFileSync(join(folder, "multi.txt"), "utf8").replace(/\r\n/g, "\n"), original);
		const revertedFile = await track("dialogue-revert-file", "native-99:1:99", "new.txt");
		assert.deepEqual(revertedFile?.reverts.files, ["new.txt"]);
		assert.equal(existsSync(join(folder, "new.txt")), false);
		assert.equal(existsSync(join(folder, "erase.txt")), false);
		const reverted = await track("dialogue-revert-all", "native-99:1:99");
		assert.equal(reverted?.reverts.all, true);
		assert.equal(readFileSync(join(folder, "erase.txt"), "utf8").replace(/\r\n/g, "\n"), "erase\n");
		assert.deepEqual(["a.txt", "multi.txt", "erase.txt"].map((name) => readFileSync(join(folder, name), "utf8").replace(/\r\n/g, "\n")),
			["a\n", original, "erase\n"]);
		assert.equal(existsSync(join(folder, "new.txt")), false);
		assert.equal(readFileSync(join(root, "readme.txt"), "utf8"), "outside after baseline\n");
		assert.equal((await track("dialogue-revert-all", "native-99:1:99"))?.reverts.all, true);
		put("tracked/a.txt", "later edit not part of completed turn\n");
		assert.deepEqual(await track("dialogue-result", "native-99:1:99"), reverted);
		assert.match((await track("dialogue-diff", "native-99:1:99"))?.output ?? "", /\+one[\s\S]*\+two/);
		assert.match((await track("dialogue-diff", "native-99:1:99", "new.txt"))?.output ?? "", /\+two/);
		await assert.rejects(() => track("dialogue-diff", "native-99:1:99", "readme.txt"), /不在.*更改中/);
		const listed = await track("dialogue-list", "");
		assert.deepEqual(listed?.results.map((r) => r.key), ["native-99:1:99"]);
		const outerList = await execute(host, root, { op: "dialogue-list", path: "", text: "", version: "" }, false, context);
		assert.deepEqual(outerList, { results: [], pending: [] });
		await assert.rejects(() => track("dialogue-diff", "native-99:1:99", "ghost.txt"), /不在.*更改中/);
		assert.ok(!existsSync(join(root, ".git", "forge-ui-dialogues.json")));

		// Native tool windows do not attribute overlapping disjoint edits or edits between tools.
		await signal(1, "before", "a.txt");
		await signal(2, "before", "big.txt");
		put("tracked/big.txt", "parallel\n".repeat(6001));
		put("tracked/a.txt", "later edit not part of completed turn\nagent line\n");
		await signal(2, "after");
		await signal(1, "after");
		put("tracked/manual.txt", "between tool completion and answer\n");
		await signal(1, "end");
		await signal(2, "end");
		const one = await track("dialogue-result", "native-1:1:1");
		assert.deepEqual(one?.files.map((file) => file.name), ["a.txt"]);
		assert.equal(one?.additions, 1);
		assert.equal((await track("dialogue-result", "native-2:1:2"))?.additions, 6001);
		assert.doesNotMatch((await track("dialogue-diff", "native-1:1:1"))?.output ?? "", /big\.txt|manual\.txt/);
		await signal(6, "before", "b.txt", 1);
		put("tracked/b.txt", "same conversation, next prompt\n");
		await signal(6, "after", "", 1);
		await signal(6, "end", "", 1);
		const overview = await execute(host, folder, { op: "dialogue-conversations", path: "", text: "", version: "" }, false, context) as {
			conversations: { identity: string; files: DialogueFile[]; additions: number }[];
		};
		const total = overview.conversations.find((item) => item.identity === "native-1:1");
		assert.deepEqual(total?.files.map((file) => file.name).sort(), ["a.txt", "b.txt"]);
		assert.equal(total?.additions, 2);
		const undo = await track("dialogue-revert-hunk", "native-1:1:1", JSON.stringify({ file: "a.txt", hunk: 0 }));
		assert.deepEqual(undo?.reverts.hunks, ["a.txt#0"]);
		await track("dialogue-revert-all", "native-1:1:1");
		assert.equal(readFileSync(join(folder, "a.txt"), "utf8").trim(), "later edit not part of completed turn");
		assert.equal(readFileSync(join(folder, "big.txt"), "utf8").match(/parallel/g)?.length, 6001);

		// Two opaque commands sharing a worktree cannot own each other's generated files.
		await signal(3, "before");
		await signal(4, "before");
		put("tracked/generated.txt", "ambiguous\n");
		await signal(3, "after");
		await signal(4, "after");
		await signal(3, "end");
		await signal(4, "end");
		assert.equal(await track("dialogue-result", "native-3:1:3"), null);
		assert.equal(await track("dialogue-result", "native-4:1:4"), null);
		await signal(5, "before", "generated.txt");
		put("tracked/generated.txt", "ambiguous\nexclusive\n");
		await signal(5, "after");
		await signal(5, "end");
		assert.equal((await track("dialogue-result", "native-5:1:5"))?.additions, 1);

		// The second parallel call can restore the shared baseline without its own raw diff.
		await signal(7, "before", "a.txt", 7, 70);
		await signal(7, "before", "a.txt", 7, 71);
		put("tracked/a.txt", "intermediate\n");
		await signal(7, "after", "", 7, 70);
		put("tracked/a.txt", "later edit not part of completed turn\n");
		await signal(7, "after", "", 7, 71);
		await signal(7, "end");
		assert.equal(await track("dialogue-result", "native-7:1:7"), null);

		run(["add", "tracked/b.txt"]);
		run(["commit", "-m", "Commit the second turn"]);
		put("tracked/b.txt", "same conversation, next prompt\nlater edit\n");
		const pendingChanges = await track("dialogue-list", "", "uncommitted");
		assert.ok(pendingChanges?.results.some((record) => record.key === "native-2:1:2"));
		assert.ok(!pendingChanges?.results.some((record) => record.key === "native-1:1:6"));
		assert.ok((await track("dialogue-list", ""))?.results.some((record) => record.key === "native-1:1:6"));

		// Multiple conversations edited the same file; only the changes beyond HEAD belong in the sidebar.
		const shared = "shared.txt";
		for (const turn of [8, 9, 10, 11]) {
			await signal(turn, "before", "shared.txt");
			put("tracked/" + shared, Array.from({ length: turn - 7 }, (_, index) => `line ${index + 1}\n`).join(""));
			await signal(turn, "after");
			await signal(turn, "end");
			if (turn === 9) {
				run(["add", "tracked/" + shared]);
				run(["commit", "-m", "Commit the first two conversations' changes"]);
			}
			if (turn >= 10) {
				const listed = await track("dialogue-list", "", "uncommitted");
				assert.ok(listed);
				assert.deepEqual(listed.results.filter((record) => record.files.some((file) => file.path === shared))
					.map((record) => record.key).sort(), turn === 10 ? ["native-10:1:10"] : ["native-10:1:10", "native-11:1:11"]);
			}
		}
		assert.match((await track("dialogue-diff", "native-8:1:8"))?.output ?? "", /\+line 1/);
		// Count the current file once, while preserving both immutable per-turn patches.
		for (const [turn, lines] of [[600, 100], [620, 40]] as const) {
			await signal(turn, "before", "net.txt", 600);
			put("tracked/net.txt", "line\n".repeat(lines));
			await signal(turn, "after", "", 600);
			await signal(turn, "end", "", 600);
		}
		const net = await execute(host, folder, { op: "dialogue-list", path: "", text: "uncommitted", version: "" }, false, context) as {
			conversations: { identity: string; additions: number; deletions: number }[];
		};
		const group = net.conversations.find((row) => row.identity === "native-600:1");
		assert.deepEqual([group?.additions, group?.deletions], [40, 0]);
		assert.equal((await track("dialogue-result", "native-600:1:620"))?.deletions, 60);
		await signal(640, "before", "net.txt", 600);
		rmSync(join(folder, "net.txt"));
		await signal(640, "after", "", 600);
		await signal(640, "end", "", 600);
		assert.ok(!(await track("dialogue-list", "", "uncommitted"))?.results.some((row) => row.key.startsWith("native-600:")));

		// Main and child conversations of the same session have separate owners, even while tools overlap.
		await signal(12, "before", "main.txt", 12);
		await signal(13, "before", "child.txt", 12, 13, 2);
		put("tracked/main.txt", "main agent\n");
		put("tracked/child.txt", "child agent\n");
		await signal(13, "after", "", 12, 13, 2);
		await signal(12, "after", "", 12);
		await signal(12, "end", "", 12);
		await signal(13, "end", "", 12, 13, 2);
		assert.deepEqual((await track("dialogue-result", "native-12:1:12"))?.files.map((file) => file.name), ["main.txt"]);
		assert.deepEqual((await track("dialogue-result", "native-12:2:13"))?.files.map((file) => file.name), ["child.txt"]);


		// A parent that only delegated has no own file snapshots. Its historical chat still includes the
		// exact child runs, including a nested carrier and two different conversations editing concurrently.
		await signal(100, "before", "", 100, 101, 1, { delegation: true });
		await signal(100, "end", "", 100);
		await signal(115, "before", "child-one.txt", 100, 116, 2, { source: { conversation: 1, task: 103 } });
		await signal(115, "before", "", 100, 117, 2, { delegation: true, source: { conversation: 1, task: 103 } });
		await signal(126, "before", "child-two.txt", 100, 127, 3, { source: { conversation: 1, task: 105 } });
		put("tracked/child-one.txt", "first child\n");
		put("tracked/child-two.txt", "second child\n");
		await signal(115, "after", "", 100, 116, 2);
		await signal(115, "end", "", 100, 116, 2);
		await signal(126, "after", "", 100, 127, 3);
		await signal(126, "end", "", 100, 127, 3);
		await signal(140, "before", "grandchild.txt", 100, 141, 4, { source: { conversation: 2, task: 120 } });
		put("tracked/grandchild.txt", "nested child\n");
		await signal(140, "after", "", 100, 141, 4);
		await signal(140, "end", "", 100, 141, 4);
		const parentAggregate = await track("dialogue-result", "native-100:1:100");
		assert.deepEqual(parentAggregate?.files.map((item) => item.name).sort(), ["child-one.txt", "child-two.txt", "grandchild.txt"]);
		assert.equal(parentAggregate?.aggregate, true);
		assert.equal(parentAggregate?.readOnly, true);
		// Access is checked for every descendant, not just the requested parent.
		const limited = await execute(host, folder, { op: "dialogue-info", path: "native-100:1:100", text: "", version: "" }, false, context,
			{ canSeeDialogue: async (key) => key !== "native-100:2:115" }) as { files: DialogueFile[] };
		assert.deepEqual(limited.files.map(({ name }) => name), ["child-two.txt"]);
		assert.equal(parentAggregate?.additions, 3);
		assert.deepEqual((await track("dialogue-result", "native-100:2:115"))?.files.map((item) => item.name).sort(),
			["child-one.txt"]);
		assert.deepEqual((await track("dialogue-result", "native-100:3:126"))?.files.map((item) => item.name), ["child-two.txt"]);
		assert.match((await track("dialogue-diff", "native-100:1:100", "grandchild.txt"))?.output ?? "", /\+nested child/);
		assert.match((await execute(host, folder, { op: "dialogue-patch", path: "native-100:1:100", text: "child-two.txt", version: "" }, false, context) as { output: string }).output, /\+second child/);
		assert.deepEqual((await track("dialogue-list", "native-100:1"))?.results[0]?.files.map((item) => item.name).sort(),
			["child-one.txt", "child-two.txt", "grandchild.txt"]);
		const ownUncommitted = await track("dialogue-list", "", "uncommitted");
		assert.deepEqual(ownUncommitted?.results.filter((item) => item.key.startsWith("native-100:")).map((item) => item.key).sort(),
			["native-100:2:115", "native-100:3:126", "native-100:4:140"]);
		await assert.rejects(() => track("dialogue-revert-all", "native-100:1:100"), /汇总差异只读/);
		assert.equal(readFileSync(join(folder, "child-two.txt"), "utf8").trim(), "second child");
		// A person's later input to an existing child has no carrier source and cannot change the old parent summary.
		await signal(160, "before", "direct-child.txt", 100, 161, 3);
		put("tracked/direct-child.txt", "direct work\n");
		await signal(160, "after", "", 100, 161, 3);
		await signal(160, "end", "", 100, 161, 3);
		assert.deepEqual((await track("dialogue-result", "native-100:1:100"))?.files.map((item) => item.name).sort(),
			["child-one.txt", "child-two.txt", "grandchild.txt"]);
		// Simultaneous same-file child writers are not independently reversible or double counted.
		await signal(200, "before", "", 100, 201, 1, { delegation: true });
		await signal(200, "end", "", 100);
		const sourceA = { source: { conversation: 1, task: 203 } };
		const sourceB = { source: { conversation: 1, task: 205 } };
		await signal(215, "before", "contested.txt", 100, 216, 2, sourceA);
		await signal(226, "before", "contested.txt", 100, 227, 3, sourceB);
		put("tracked/contested.txt", "unclear competing writes\n");
		await signal(215, "after", "", 100, 216, 2);
		await signal(226, "after", "", 100, 227, 3);
		await signal(215, "end", "", 100, 216, 2);
		await signal(226, "end", "", 100, 227, 3);
		assert.equal((await track("dialogue-result", "native-100:1:200"))?.status, "uncertain");
		assert.deepEqual((await track("dialogue-result", "native-100:1:200"))?.files, []);
		// Stopping a child preserves completed tool changes, marks both projections incomplete, and refuses undo
		// while another tool is still tracking the project.
		await signal(240, "before", "", 100, 241, 1, { delegation: true });
		await signal(240, "end", "", 100);
		await signal(255, "before", "cancelled-child.txt", 100, 256, 3, { source: { conversation: 1, task: 243 } });
		put("tracked/cancelled-child.txt", "confirmed before cancellation\n");
		await signal(255, "after", "", 100, 256, 3);
		await assert.rejects(() => track("dialogue-revert-all", "native-100:3:126"), /仍有工具/);
		await signal(255, "end", "", 100, 256, 3, { interrupted: true });
		const cancelled = await track("dialogue-result", "native-100:1:240");
		assert.equal(cancelled?.status, "interrupted");
		assert.deepEqual(cancelled?.files.map((item) => item.name), ["cancelled-child.txt"]);


		// Parent and child writing successive versions of the same file count its final delta exactly once.
		await signal(300, "before", "sequential.txt", 100, 301);
		put("tracked/sequential.txt", "parent version\n");
		await signal(300, "after", "", 100, 301);
		await signal(300, "before", "", 100, 302, 1, { delegation: true });
		await signal(300, "end", "", 100);
		await signal(315, "before", "sequential.txt", 100, 316, 2, { source: { conversation: 1, task: 303 } });
		put("tracked/sequential.txt", "parent version\nchild version\n");
		await signal(315, "after", "", 100, 316, 2);
		await signal(315, "end", "", 100, 316, 2);
		const sequential = await track("dialogue-result", "native-100:1:300");
		assert.deepEqual(sequential?.files.map((item) => [item.name, item.additions]), [["sequential.txt", 2]]);
		const canonicalParent = (await execute(host, folder, { op: "dialogue-list", path: "", text: "", version: "" }, false, context) as {
			results: { key: string; additions: number; readOnly?: true; aggregate?: true }[];
		}).results.find((record) => record.key === "native-100:1:300");
		assert.equal(canonicalParent?.additions, 1);
		assert.equal(canonicalParent?.readOnly, true);
		assert.equal(canonicalParent?.aggregate, undefined);
		assert.match((await track("dialogue-diff", "native-100:1:300", "sequential.txt"))?.output ?? "", /\+parent version[\s\S]*\+child version/);
		await signal(400, "before", "gap.txt", 100, 401);
		put("tracked/gap.txt", "parent version\n");
		await signal(400, "after", "", 100, 401);
		await signal(400, "before", "", 100, 402, 1, { delegation: true });
		await signal(400, "end", "", 100);
		put("tracked/gap.txt", "external version\n");
		await signal(415, "before", "gap.txt", 100, 416, 2, { source: { conversation: 1, task: 403 } });
		put("tracked/gap.txt", "external version\nchild version\n");
		await signal(415, "after", "", 100, 416, 2);
		await signal(415, "end", "", 100, 416, 2);
		const gap = await track("dialogue-result", "native-100:1:400");
		assert.equal(gap?.status, "uncertain");
		assert.deepEqual(gap?.files, []);

		// A child taking a person's steer during the same run owns its own edits, but the old sender must not
		// receive those changes as if they were all caused by its single delegation.
		await signal(500, "before", "", 100, 501, 1, { delegation: true });
		await signal(500, "end", "", 100);
		await signal(515, "before", "mixed-child.txt", 100, 516, 2, { source: { conversation: 1, task: 503 } });
		put("tracked/mixed-child.txt", "delegated write\n");
		await signal(515, "after", "", 100, 516, 2);
		await signal(515, "before", "mixed-child.txt", 100, 517, 2, { source: { conversation: 1, task: 503, mixed: true } });
		put("tracked/mixed-child.txt", "delegated write\nmanual steer\n");
		await signal(515, "after", "", 100, 517, 2);
		await signal(515, "end", "", 100, 517, 2);
		assert.equal((await track("dialogue-result", "native-100:1:500"))?.status, "uncertain");
		assert.deepEqual((await track("dialogue-result", "native-100:1:500"))?.files, []);
		assert.equal((await track("dialogue-result", "native-100:2:515"))?.additions, 2);

		// A large turn's manifest stays small and the patch command reads only the requested file.
		await signal(14, "before", "large-a.txt");
		await signal(14, "before", "large-b.txt", 14, 140);
		put("tracked/large-a.txt", "large line\n".repeat(70_000));
		put("tracked/large-b.txt", "other line\n".repeat(70_000));
		await signal(14, "after");
		await signal(14, "after", "", 14, 140);
		await signal(14, "end");
		const info = await execute(host, folder, { op: "dialogue-info", path: "native-14:1:14", text: "", version: "" }, false, context) as {
			kind: string; files: DialogueFile[]; output?: string;
		};
		assert.equal(info.kind, "ready");
		assert.deepEqual(info.files.map((file) => file.name), ["large-a.txt", "large-b.txt"]);
		assert.equal(info.output, undefined);
		const patch = await execute(host, folder, {
			op: "dialogue-patch", path: "native-14:1:14", text: "large-a.txt", version: "",
		}, false, context) as { output?: string };
		assert.match(patch.output ?? "", /\+large line/);
		assert.doesNotMatch(patch.output ?? "", /large-b\.txt|\+other line/);
		// A later worktree edit must survive a whole-file revert of an earlier tool's changes.
		put("tracked/generated.txt", "ambiguous\nexclusive\nmanual edit\n");
		await assert.rejects(() => track("dialogue-revert-file", "native-5:1:5", "generated.txt"), /当前文件内容已变化/);
		assert.match(readFileSync(join(folder, "generated.txt"), "utf8"), /manual edit/);

		await signal(15, "before", "failed.txt");
		put("tracked/failed.txt", "unconfirmed change\n");
		failRead = true;
		await signal(15, "after");
		failRead = false;
		await signal(15, "end");
		const failed = await track("dialogue-result", "native-15:1:15");
		assert.equal(failed?.status, "uncertain");
		assert.deepEqual(failed?.files, []);

		// Restart after an afterTool checkpoint and another tool's beforeTool. Only the checkpoint is recoverable.
		await signal(16, "before", "checkpoint.txt", 16, 160);
		put("tracked/checkpoint.txt", "captured\n");
		await signal(16, "after", "", 16, 160);
		await signal(16, "before", "interrupted.txt", 16, 161);
		put("tracked/interrupted.txt", "unknown owner after restart\n");
		assert.equal((await track("dialogue-result", "native-16:1:16"))?.status, "tracking");
		const index = readFileSync(join(root, ".git", "index"));
		run(["gc", "--prune=now"]);
		const reopened = { ...host, id: "reopened" } as ExecutionEnv;
		const lateClose: ToolEvent = {
			kind: "end", worker: "replacement", conversation: 1, first: 16, last: 26,
			at: { machine: "test", folder } as ToolEvent["at"],
		};
		await execute(reopened, folder, { op: "", path: "native-16:1:16", text: "", version: "" }, true, context,
			{ tracking: { event: lateClose, file: "" } });
		const recovered = await execute(reopened, folder, {
			op: "dialogue-diff", path: "native-16:1:16", text: "", version: "",
		}, false, context) as { output: string };
		assert.match(recovered.output, /\+captured/);
		assert.doesNotMatch(recovered.output, /interrupted\.txt/);

		// Linked worktrees share objects and refs, but have independent tracking metadata and indexes.
		const linked = join(root, "linked");
		run(["worktree", "add", "--detach", linked, "HEAD"]);
		const linkedList = await execute(host, join(linked, "tracked"), {
			op: "dialogue-list", path: "", text: "", version: "",
		}, false, context);
		assert.deepEqual(linkedList, { results: [], pending: [] });
		run(["worktree", "remove", linked]);

		const historical = await execute(reopened, folder, {
			op: "dialogue-patch", path: "native-11:1:11", text: shared, version: "",
		}, false, context) as { kind: string; output?: string };
		assert.equal(historical.kind, "ready");
		assert.match(historical.output ?? "", /\+line 4/);
		const missing = await execute(reopened, folder, {
			op: "dialogue-patch", path: "absent:1:1", text: shared, version: "",
		}, false, context);
		assert.deepEqual(missing, { kind: "missing" });
		assert.deepEqual(await execute(reopened, folder, {
			op: "dialogue-patch", path: "legacy:1:1", text: shared, version: "",
		}, false, context), { kind: "missing" });
		assert.deepEqual(readFileSync(join(root, ".git", "index")), index);
	} finally {
		rmSync(dataDir, { recursive: true, force: true });
		rmSync(root, { recursive: true, force: true });
	}
});

it("diff output is parsed into numbered files and hunks for the formatted viewer", () => {
	const output = [
		"暂存的更改", "diff --git a/docs/a.md b/docs/a.md", "--- a/docs/a.md", "+++ b/docs/a.md",
		"@@ -1,3 +1,4 @@ section", " first", "-old", "+new", "+added", " last", "\\ No newline at end of file",
		"工作区更改", "diff --git a/picture.png b/picture.png", "new file mode 100644", "Binary files /dev/null and b/picture.png differ",
		"diff --git a/gone.txt b/gone.txt", "deleted file mode 100644", "@@ -1 +0,0 @@", "-bye",
	].join("\n");
	const sections = parsePatch(output);
	assert.deepEqual(sections.filter((s) => s.kind === "notice").map((s) => s.kind === "notice" && s.lines), [["暂存的更改"], ["工作区更改"]]);
	const files = sections.flatMap((s) => s.kind === "file" ? [s.file] : []);
	assert.equal(files.length, 3);
	assert.deepEqual(files.map((f) => [f.path, f.status, f.additions, f.deletions]), [
		["docs/a.md", "M", 2, 1], ["picture.png", "A", 0, 0], ["gone.txt", "D", 0, 1],
	]);
	assert.equal(files[1]!.binary, true);
	assert.deepEqual(files[0]!.hunks[0]!.lines.map((line) => [line.kind, line.oldLine, line.newLine, line.text]), [
		["context", 1, 1, "first"], ["remove", 2, undefined, "old"], ["add", undefined, 2, "new"],
		["add", undefined, 3, "added"], ["context", 3, 4, "last"], ["note", undefined, undefined, "\\ No newline at end of file"],
	]);
	assert.equal(files[0]!.hunks[0]!.section, "section");
});

it("selects literal shell operands, never inferred script outputs", () => {
	assert.deepEqual(shellTargets("sed -i 's/one/two/g' 'a b.ts'"), ["a b.ts"]);
	assert.deepEqual(shellTargets("mv a b"), ["a", "b"]);
	assert.deepEqual(shellTargets("cp a b"), ["b"]);
	assert.deepEqual(shellTargets("echo hi >> file"), ["file"]);
	assert.deepEqual(shellTargets("Set-Content -Path foo.txt -Value bar"), ["foo.txt"]);
	for (const command of ["npm install", "node generate.js", "bash script.sh", "python run.py > result", "rm *.ts", "echo hi > $name", "rm a; rm b", "touch package-lock.json"])
		assert.deepEqual(shellTargets(command), []);
});
