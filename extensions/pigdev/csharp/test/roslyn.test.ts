import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { isGodotCSharp } from "../../godot/project.ts";
import { csharpProvider } from "../roslyn.ts";

test("Godot requires both markers", () => {
	assert.equal(isGodotCSharp(["project.godot"]), false);
	assert.equal(isGodotCSharp(["Game.csproj"]), false);
	assert.equal(isGodotCSharp(["Game.csproj", "project.godot"]), true);
});

test("Godot loads local projects instead of the outer solution", async (t) => {
	const workspacePath = await mkdtemp(join(tmpdir(), "roslyn-"));
	t.after(() => rm(workspacePath, { recursive: true, force: true }));
	const game = join(workspacePath, "My Game");
	await mkdir(join(game, "scripts"), { recursive: true });
	const path = join(game, "scripts", "Player.cs");
	const project = join(game, "Game.csproj");
	const solution = join(workspacePath, "All.sln");
	for (const file of [path, project, solution]) await writeFile(file, "");
	const signal = new AbortController().signal;
	const launch = async (godot: boolean) => {
		const resolved = await csharpProvider(
			() => (godot ? [isGodotCSharp] : []),
			async () => "roslyn-language-server",
		).resolve({ workspacePath, path }, signal);
		assert.ok(resolved);
		return (await resolved.launch(signal)).startupNotifications;
	};
	const ordinary = [{ method: "solution/open", params: { solution: pathToFileURL(solution).href } }];
	assert.deepEqual(await launch(true), ordinary);
	await writeFile(join(game, "project.godot"), "");
	assert.deepEqual(await launch(false), ordinary);
	const local = [{ method: "project/open", params: { projects: [pathToFileURL(project).href] } }];
	assert.deepEqual(await launch(true), local);
	await rm(solution);
	assert.deepEqual(await launch(false), local);
	await rm(project);
	assert.deepEqual(await launch(true), []);
});
