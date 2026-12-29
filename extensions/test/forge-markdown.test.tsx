// Browser coverage for the visual Markdown editor, its source fallback and file revisions.
// roam-test: plugins ../../extensions
// roam-test: server ../../extensions/test/forge-editor.node.ts

import assert from "node:assert/strict";
import { it } from "node:test";
import { EditorView } from "@codemirror/view";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { ForgeEditor } from "../forge/editor/editor.tsx";
import type { EditorClient, EditorFile } from "../forge/editor/editor-client.ts";

const documentPath = "/notes.md";

it("edits the rendered document and shares ordinary Markdown and undo across both modes", async () => {
	const page = await componentPage({ builtIns: ["things"] });
	const initial = "# Heading\r\n\r\nA **bold** and _italic_ paragraph.\r\n";
	const edited = initial.replace("Heading", "Heading!");
	const writes: { text: string; revision: string | null }[] = [];
	const client: EditorClient = {
		read: async () => ({ kind: "file", revision: "one", text: initial }),
		write: async (_path, text, revision) => {
			writes.push({ text, revision });
			return { kind: "saved", revision: "two" };
		},
	};
	page.render(<ForgeEditor client={client} openRequest={{ path: documentPath, id: 1 }} />);
	const heading = await page.screen.findByRole("heading", { name: "Heading" });
	assert.equal(document.querySelector("[data-forge-editor-markdown] strong")?.textContent, "bold");
	assert.equal(document.querySelector("[data-forge-editor-markdown] em")?.textContent, "italic");
	await page.user.click(heading);
	await page.user.keyboard("{End}!");
	await page.screen.findByRole("heading", { name: "Heading!" });
	openEditorMenu();
	await page.user.click(await page.screen.findByRole("menuitem", { name: "Source" }));
	assert.equal((await sourceView()).state.doc.toString(), edited.replaceAll("\r\n", "\n"));
	openEditorMenu();
	await page.user.click(await page.screen.findByRole("menuitem", { name: "Undo" }));
	assert.equal((await sourceView()).state.doc.toString(), initial.replaceAll("\r\n", "\n"));
	openEditorMenu();
	await page.user.click(await page.screen.findByRole("menuitem", { name: "Visual" }));
	await page.screen.findByRole("heading", { name: "Heading" });
	openEditorMenu();
	await page.user.click(await page.screen.findByRole("menuitem", { name: "Redo" }));
	await page.screen.findByRole("heading", { name: "Heading!" });
	await page.user.click(await page.screen.findByRole("button", { name: "Save file" }));
	await waitFor(() => assert.deepEqual(writes, [{ text: edited, revision: "one" }]));
	await page.user.dblClick(await page.screen.findByText("bold", { exact: true }));
	await page.user.click(await page.screen.findByRole("button", { name: /^Bold/ }, { timeout: 4_000 }));
	await waitFor(
		() => assert.equal(document.querySelector("[data-forge-editor-markdown] p strong")?.textContent, undefined),
		{ timeout: 4_000 },
	);
	openEditorMenu();
	await page.user.click(await page.screen.findByRole("menuitem", { name: "Source" }));
	assert.equal((await sourceView()).state.doc.toString(), "# Heading!\n\nA bold and _italic_ paragraph.\n");
	page.render(null);
});

it("falls back to source without changing Markdown that the visual model cannot represent", async () => {
	const page = await componentPage({ builtIns: ["things"] });
	const initial = "---\ntitle: Notes\n---\n\n# Notes\n\n<!-- keep this comment -->\n";
	const client: EditorClient = {
		read: async () => ({ kind: "file", revision: "one", text: initial }),
		write: async () => assert.fail("opening unsupported Markdown must not save it"),
	};
	page.render(<ForgeEditor client={client} openRequest={{ path: documentPath, id: 1 }} />);
	await page.screen.findByText("This Markdown can only be edited in source mode without changing its formatting.");
	assert.equal((await sourceView()).state.doc.toString(), initial);
	assert.equal(document.querySelector("[data-forge-editor-dirty], [data-forge-editor-markdown]"), null);
	page.render(null);
});

it("keeps local visual edits when the disk revision changes and writes against the observed revision", async () => {
	const page = await componentPage({ builtIns: ["things"] });
	let file: EditorFile = { kind: "file", revision: "one", text: "# Original\n" };
	let refresh: (() => void) | undefined;
	const writes: { text: string; revision: string | null }[] = [];
	const client: EditorClient = {
		read: async () => file,
		write: async (_path, text, revision) => {
			writes.push({ text, revision });
			return { kind: "saved", revision: "three" };
		},
		subscribe: (_path, listener) => {
			refresh = listener;
			return () => {
				refresh = undefined;
			};
		},
	};
	page.render(<ForgeEditor client={client} openRequest={{ path: documentPath, id: 1 }} />);
	await page.screen.findByRole("heading", { name: "Original" });
	assert.ok(refresh);
	file = { kind: "file", revision: "two", text: "# Updated\n" };
	refresh();
	await page.user.click(await page.screen.findByRole("heading", { name: "Updated" }));
	await page.user.keyboard("{End}!");
	await page.screen.findByRole("heading", { name: "Updated!" });
	file = { kind: "file", revision: "other", text: "# On disk\n" };
	refresh();
	await page.screen.findByText("The file changed on disk. Your edits are still here.");
	assert.equal(page.screen.getByRole("heading", { name: "Updated!" }).textContent, "Updated!");
	assert.deepEqual(writes, []);
	await page.user.click(await page.screen.findByRole("button", { name: "Save my version" }));
	await waitFor(() => assert.deepEqual(writes, [{ text: "# Updated!\n", revision: "other" }]));
	page.render(null);
});

async function sourceView(): Promise<EditorView> {
	return waitFor(() => {
		const content = document
			.querySelector(`[data-forge-editor="${documentPath}"]`)
			?.shadowRoot?.querySelector<HTMLElement>(".cm-content");
		assert.ok(content);
		const view = EditorView.findFromDOM(content);
		assert.ok(view);
		return view;
	});
}

function openEditorMenu() {
	const target = document.querySelector("[data-forge-context-trigger]:not([hidden] *)");
	assert.ok(target);
	const box = target.getBoundingClientRect();
	target.dispatchEvent(
		new MouseEvent("contextmenu", {
			bubbles: true,
			cancelable: true,
			button: 2,
			clientX: box.right - 4,
			clientY: box.bottom - 4,
		}),
	);
}
