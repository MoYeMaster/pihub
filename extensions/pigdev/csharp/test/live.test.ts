// Opt-in integration check against the plugin's actual .NET tool cache.

import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setInterval } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { LspClient } from "../../../forge/editor/lsp-client.ts";
import { roslynInstaller } from "../install.ts";
import { csharpProvider } from "../roslyn.ts";

const data = process.env.PIGDEV_TEST_DATA_DIR;
test("Roslyn serves C# hover and completion", { skip: !data }, async (t) => {
	if (!data) return;
	const workspacePath = await mkdtemp(join(tmpdir(), "roslyn-live-"));
	t.after(() => rm(workspacePath, { recursive: true, force: true, maxRetries: 10 }));
	const path = join(workspacePath, "Sample.cs");
	const text = 'class Sample { string Name = "hello".ToUpper(); }';
	await writeFile(path, text);
	await writeFile(
		join(workspacePath, "Sample.csproj"),
		'<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>',
	);
	const signal = AbortSignal.timeout(150_000);
	const provider = csharpProvider(() => [], roslynInstaller(data, signal));
	const project = await provider.resolve({ workspacePath, path }, signal);
	assert.ok(project);
	const client = await LspClient.start(await project.launch(signal), project.rootPath, signal);
	try {
		const uri = pathToFileURL(path).href;
		await client.syncDocument(uri, "csharp", text);
		assert.ok(await client.hover(uri, { line: 0, character: text.indexOf("Name") }));
		for await (const _ of setInterval(250, undefined, { signal: AbortSignal.timeout(12000) })) {
			const result = await client.completion(uri, { line: 0, character: text.indexOf("ToUpper") });
			if ((Array.isArray(result) ? result : result?.items)?.some((item) => item.label === "ToUpper")) return;
		}
	} finally {
		await client.close();
	}
});
