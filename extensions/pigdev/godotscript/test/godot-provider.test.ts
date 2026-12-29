// Project discovery is local filesystem work; no Pi or Godot process is needed.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { godotProvider as createProvider } from "../godot-provider.ts";

const godotProvider = createProvider();

async function fixture() {
	const root = await realpath(await mkdtemp(join(tmpdir(), "pigdev-provider-test-")));
	return { root, cleanup: () => rm(root, { recursive: true, force: true }) };
}

async function script(path: string) {
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, "extends Node\n");
	return path;
}

const signal = new AbortController().signal;

test("uses the nearest Godot project and connects to the existing server on port 6005", async (t) => {
	const { root, cleanup } = await fixture();
	t.after(cleanup);
	const project = join(root, "nested");
	const path = await script(join(project, "scripts", "node.gd"));
	await writeFile(join(root, "project.godot"), "config_version=5\n");
	await writeFile(join(project, "project.godot"), "config_version=5\n");
	const resolved = await godotProvider.resolve({ workspacePath: root, path }, signal);
	assert.ok(resolved);
	assert.equal(resolved.rootPath, project);
	assert.deepEqual(await resolved.launch(signal), { transport: "tcp", port: 6005 });
});

test("does not use a project above the workspace", async (t) => {
	const { root, cleanup } = await fixture();
	t.after(cleanup);
	const workspacePath = join(root, "workspace");
	const path = await script(join(workspacePath, "scripts", "node.gd"));
	await writeFile(join(root, "project.godot"), "config_version=5\n");
	assert.equal(await godotProvider.resolve({ workspacePath, path }, signal), null);
});

test("does not follow a directory link to a project outside the workspace", async (t) => {
	const { root, cleanup } = await fixture();
	t.after(cleanup);
	const workspacePath = join(root, "workspace");
	const outside = join(root, "outside");
	await mkdir(workspacePath);
	await script(join(outside, "node.gd"));
	await writeFile(join(outside, "project.godot"), "config_version=5\n");
	await symlink(outside, join(workspacePath, "link"), "junction");
	const path = join(workspacePath, "link", "node.gd");
	assert.equal(await godotProvider.resolve({ workspacePath, path }, signal), null);
});
