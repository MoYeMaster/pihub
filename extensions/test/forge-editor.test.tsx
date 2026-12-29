// Browser coverage for editor layout, keyboard navigation, CodeMirror history and conflict choices.
// roam-test: plugins ../../extensions
// roam-test: server ../../extensions/test/forge-editor.node.ts

import assert from "node:assert/strict";
import { it } from "node:test";
import { startCompletion } from "@codemirror/autocomplete";
import { diagnosticCount } from "@codemirror/lint";
import { EditorView } from "@codemirror/view";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { command } from "@earendil-works/pi-roam/v1/web";
import { PaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { waitFor } from "@testing-library/dom";
import { ForgeEditor } from "../forge/editor/editor.tsx";
import type { EditorClient, EditorFile } from "../forge/editor/editor-client.ts";
import { GoToEditorDefinition, SaveEditorFile } from "../forge/editor/editor-commands.ts";

const commands = {
	name: "editor-commands",
	facet: defineFacet((_host, self) => {
		command(self, SaveEditorFile);
		command(self, GoToEditorDefinition);
	}),
};

it("places Save right of its file tabs with the file breadcrumbs directly above the code", async () => {
	const page = await componentPage({ builtIns: ["things"] });
	const client: EditorClient = {
		read: async () => ({ kind: "file", revision: "one", text: "first()" }),
		write: async () => ({ kind: "saved", revision: "two" }),
	};
	page.render(
		<div style={{ height: "20rem" }}>
			<ForgeEditor embedded client={client} openRequest={{ path: "/main.ts", id: 1 }} />
		</div>,
	);
	const view = await viewOf("/main.ts");
	const tabs = page.screen.getByRole("tablist", { name: "Editor files" });
	const save = page.screen.getByRole("button", { name: "Save file" });
	const editor = view.dom.getBoundingClientRect();
	assert.ok(save.getBoundingClientRect().left >= tabs.getBoundingClientRect().right);
	const breadcrumb = document.querySelector("[data-forge-editor-breadcrumb]");
	assert.equal(breadcrumb?.textContent, "main.ts");
	assert.equal(breadcrumb.getBoundingClientRect().top, tabs.parentElement?.getBoundingClientRect().bottom);
	assert.equal(editor.top, breadcrumb.getBoundingClientRect().bottom);
	assert.equal(page.screen.queryByRole("button", { name: "Editor actions" }), null);
});

it("moves Save into the host's tabs and saves the focused buffer with Mod+S", async () => {
	const page = await componentPage({ builtIns: ["things"], facets: [commands] });
	const writes: { text: string; revision: string | null }[] = [];
	let file: EditorFile = { kind: "file", revision: "one", text: "base" };
	const client: EditorClient = {
		read: async () => file,
		write: async (_path, text, revision) => {
			writes.push({ text, revision });
			file = { kind: "file", revision: "two", text };
			return { kind: "saved", revision: "two" };
		},
	};
	const target = document.body.appendChild(document.createElement("div"));
	const render = (shown: boolean) =>
		page.render(
			<PaneShown value={shown}>
				<ForgeEditor embedded client={client} saveTarget={target} openRequest={{ path: "/main.ts", id: 1 }} />
			</PaneShown>,
		);
	render(true);
	const view = await viewOf("/main.ts");
	assert.ok(target.contains(page.screen.getByRole("button", { name: "Save file" })));
	assert.equal(page.screen.queryByRole("tablist", { name: "Editor files" }), null);
	view.dispatch({ changes: { from: 4, insert: "!" } });
	view.focus();
	const mod = /^(Mac|iPhone|iPad|iPod)/.test(navigator.platform) ? "Meta" : "Control";
	await page.user.keyboard(`{${mod}>}s{/${mod}}`);
	await waitFor(() => assert.deepEqual(writes, [{ text: "base!", revision: "one" }]));
	render(false);
	await waitFor(() => assert.equal(target.childElementCount, 0));
});

it("looks up the clicked identifier, not the previous caret, on Mod+click", async () => {
	const page = await componentPage({ builtIns: ["things"] });
	const offsets: number[] = [];
	const client: EditorClient = {
		read: async (path) => ({ kind: "file", revision: "one", text: path === "/main.ts" ? "abc()\ndef()" : "def()" }),
		write: async () => ({ kind: "saved", revision: "two" }),
		definition: async ({ offset }) => {
			offsets.push(offset);
			return { path: "/second.ts", line: 1, column: 1 };
		},
	};
	page.render(
		<div style={{ height: "20rem" }}>
			<ForgeEditor client={client} openRequest={{ path: "/main.ts", id: 1 }} />
		</div>,
	);
	const view = await viewOf("/main.ts");
	const point = view.coordsAtPos(7);
	assert.ok(point);
	assert.equal(view.state.selection.main.head, 0);
	const mod = /^(Mac|iPhone|iPad|iPod)/.test(navigator.platform) ? "Meta" : "Control";
	await page.user.keyboard(`{${mod}>}`);
	await page.user.mouse.move({ x: point.left, y: (point.top + point.bottom) / 2 });
	await waitFor(() => {
		const link = view.dom.querySelector(".forge-definition-link");
		assert.equal(link?.textContent, "def");
		assert.equal(link?.getAttribute("title"), null);
	});
	await page.user.keyboard(`{/${mod}}`);
	await waitFor(() => assert.equal(view.dom.querySelector(".forge-definition-link"), null));
	openEditorMenu();
	assert.equal(page.screen.queryByRole("menuitem", { name: "Go to definition" }), null);
	await page.user.keyboard("{Escape}");
	view.contentDOM.dispatchEvent(
		new MouseEvent("contextmenu", {
			bubbles: true,
			composed: true,
			cancelable: true,
			button: 2,
			clientX: point.left,
			clientY: (point.top + point.bottom) / 2,
		}),
	);
	await page.screen.findByRole("menuitem", { name: "Go to definition" });
	await page.user.keyboard("{Escape}");
	await page.user.keyboard(`{${mod}>}`);
	await page.user.mouse.down();
	await page.user.mouse.up();
	await page.user.keyboard(`{/${mod}}`);
	await viewOf("/second.ts");
	assert.equal(offsets[0], 6);
	assert.equal(offsets.at(-1), 7);
});

it("keeps the first tab's undo and redo after following a definition with F12", async () => {
	const page = await componentPage({ builtIns: ["things"], facets: [commands] });
	const client: EditorClient = {
		read: async (path) => ({
			kind: "file",
			revision: "one",
			text: path === "/main.ts" ? "first()" : "// second\nfirst()",
		}),
		write: async () => ({ kind: "saved", revision: "two" }),
		definition: async () => ({ path: "/second.ts", line: 2, column: 3 }),
	};
	const target = document.body.appendChild(document.createElement("div"));
	page.render(<ForgeEditor embedded client={client} saveTarget={target} openRequest={{ path: "/main.ts", id: 1 }} />);
	const main = await viewOf("/main.ts");
	assert.ok(target.contains(page.screen.getByRole("button", { name: "Save file" })));
	main.dispatch({ changes: { from: 7, insert: ";" } });
	main.focus();
	// The browser test's keyboard driver has no F12 entry.
	main.contentDOM.dispatchEvent(
		new KeyboardEvent("keydown", { key: "F12", code: "F12", bubbles: true, composed: true, cancelable: true }),
	);
	const second = await viewOf("/second.ts");
	assert.equal(target.childElementCount, 0);
	assert.equal(second.state.selection.main.head, second.state.doc.line(2).from + 2);
	await page.user.click(await page.screen.findByRole("tab", { name: "main.ts, unsaved changes" }));
	openEditorMenu();
	await page.user.click(await page.screen.findByRole("menuitem", { name: "Undo" }));
	assert.equal((await viewOf("/main.ts")).state.doc.toString(), "first()");
	openEditorMenu();
	await page.user.click(await page.screen.findByRole("menuitem", { name: "Redo" }));
	assert.equal((await viewOf("/main.ts")).state.doc.toString(), "first();");
	page.render(null);
});

it("shows the disk conflict without replacing local text and saves only against the observed revision", async () => {
	const page = await componentPage({ builtIns: ["things"] });
	let file: EditorFile = { kind: "file", revision: "one", text: "base" };
	let notify: (() => void) | undefined;
	const writes: { text: string; revision: string | null }[] = [];
	const client: EditorClient = {
		read: async () => file,
		write: async (_path, text, revision) => {
			writes.push({ text, revision });
			file = { kind: "file", revision: "three", text };
			return { kind: "saved", revision: "three" };
		},
		subscribe: (_path, listener) => {
			notify = listener;
			return () => {
				notify = undefined;
			};
		},
	};
	page.render(<ForgeEditor client={client} openRequest={{ path: "/main.ts", id: 1 }} />);
	const editor = await viewOf("/main.ts");
	editor.dispatch({ changes: { from: 0, to: 4, insert: "local" } });
	file = { kind: "file", revision: "two", text: "external" };
	assert.ok(notify);
	notify();
	await page.screen.findByText("The file changed on disk. Your edits are still here.");
	assert.ok(document.querySelector("[data-forge-editor-dirty]"));
	assert.equal(editor.state.doc.toString(), "local");
	assert.deepEqual(writes, []);
	openEditorMenu();
	await page.user.click(await page.screen.findByRole("menuitem", { name: "Show diff" }));
	const diff = await viewOf("/main.ts");
	assert.equal(diff.state.readOnly, true);
	assert.equal(diff.dom.querySelector(".cm-deletedChunk")?.textContent, "external");
	await page.user.click(await page.screen.findByRole("button", { name: "Save my version" }));
	await waitFor(() => assert.deepEqual(writes, [{ text: "local", revision: "two" }]));
	await waitFor(() => assert.ok(!document.querySelector("[data-forge-editor-dirty]")));
	assert.equal((await viewOf("/main.ts")).state.doc.toString(), "local");
	page.render(null);
});

it("shows completion and diagnostics for the text and cursor in the open buffer", async () => {
	const page = await componentPage({ builtIns: ["things"] });
	const queries: { text: string; offset: number }[] = [];
	const client: EditorClient = {
		read: async () => ({ kind: "file", revision: "one", text: "a" }),
		write: async () => ({ kind: "saved", revision: "two" }),
		complete: async ({ text, offset }) => {
			queries.push({ text, offset });
			return { from: 0, to: 2, options: [{ label: "alpha", insertText: "alpha" }] };
		},
		diagnostics: async ({ text }) =>
			text === "al" ? [{ from: 0, to: 2, severity: "warning", message: "Incomplete name" }] : [],
	};
	page.render(<ForgeEditor embedded client={client} openRequest={{ path: "/main.ts", id: 1 }} />);
	const view = await viewOf("/main.ts");
	view.dispatch({ changes: { from: 1, insert: "l" }, selection: { anchor: 2 } });
	startCompletion(view);
	await waitFor(() => assert.equal(view.dom.querySelector(".cm-completionLabel")?.textContent, "alpha"));
	const popup = view.dom.querySelector(".cm-tooltip-autocomplete");
	assert.ok(popup);
	assert.notEqual(getComputedStyle(popup).fontFamily, getComputedStyle(view.scrollDOM).fontFamily);
	assert.notEqual(getComputedStyle(popup).borderRadius, "0px");
	assert.deepEqual(queries, [{ text: "al", offset: 2 }]);
	await waitFor(() => assert.equal(diagnosticCount(view.state), 1));
	page.render(null);
});

it("stops watching a hidden pane without discarding its unsaved buffer", async () => {
	const page = await componentPage({ builtIns: ["things"] });
	let watching = false;
	const client: EditorClient = {
		read: async () => ({ kind: "file", revision: "one", text: "base" }),
		write: async () => ({ kind: "saved", revision: "two" }),
		subscribe: () => {
			watching = true;
			return () => {
				watching = false;
			};
		},
	};
	const render = (shown: boolean) =>
		page.render(
			<PaneShown value={shown}>
				<ForgeEditor embedded client={client} openRequest={{ path: "/main.ts", id: 1 }} />
			</PaneShown>,
		);
	render(true);
	const view = await viewOf("/main.ts");
	await waitFor(() => assert.equal(watching, true));
	view.dispatch({ changes: { from: 4, insert: "!" } });
	render(false);
	await waitFor(() => assert.equal(watching, false));
	assert.ok(document.querySelector("[data-forge-editor-dirty]"));
	render(true);
	assert.equal((await viewOf("/main.ts")).state.doc.toString(), "base!");
	await waitFor(() => assert.equal(watching, true));
	page.render(null);
});

async function viewOf(path: string): Promise<EditorView> {
	return waitFor(() => {
		const root = document.querySelector(`[data-forge-editor="${CSS.escape(path)}"]`)?.shadowRoot;
		const content = root?.querySelector<HTMLElement>(".cm-content");
		assert.ok(content, `editor mounted for ${path}`);
		const view = EditorView.findFromDOM(content);
		assert.ok(view, "CodeMirror view attached");
		return view;
	});
}

it("indents and outdents selected lines with Tab and Shift+Tab", async () => {
	const page = await componentPage({ builtIns: ["things"] });
	const client: EditorClient = {
		read: async () => ({ kind: "file", revision: "one", text: "first\nsecond" }),
		write: async () => ({ kind: "saved", revision: "two" }),
	};
	page.render(<ForgeEditor client={client} openRequest={{ path: "/main.ts", id: 1 }} />);
	const view = await viewOf("/main.ts");
	view.focus();
	await page.user.keyboard("{Tab}");
	assert.equal(view.state.doc.toString(), "  first\nsecond");
	view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
	await page.user.keyboard("{Tab}");
	assert.equal(view.state.doc.toString(), "    first\n  second");
	await page.user.keyboard("{Shift>}{Tab}{/Shift}");
	assert.equal(view.state.doc.toString(), "  first\nsecond");
});

it("shows symbol information on hover and scrolls the code with the minimap", async () => {
	const page = await componentPage({ builtIns: ["things"] });
	const client: EditorClient = {
		read: async () => ({
			kind: "file",
			revision: "one",
			text: ["  const first = 1;", ...Array.from({ length: 260 }, (_, i) => `line${i}`)].join("\n"),
		}),
		write: async () => ({ kind: "saved", revision: "two" }),
		hover: async () => "```typescript\nconst first: number\n```\nFirst value. <img src=x>",
	};
	page.render(
		<div style={{ height: "20rem" }}>
			<ForgeEditor client={client} openRequest={{ path: "/src/main.ts", id: 1 }} />
		</div>,
	);
	const view = await viewOf("/src/main.ts");
	assert.ok(view.dom.querySelector(".forge-indent-guides"));
	const point = view.coordsAtPos(9);
	assert.ok(point);
	await page.user.mouse.move({ x: point.left, y: (point.top + point.bottom) / 2 });
	const tooltip = await waitFor(() => {
		const card = view.dom.querySelector(".forge-symbol-tooltip");
		assert.equal(card?.querySelector("pre")?.textContent, "const first: number");
		return card;
	});
	assert.match(tooltip?.textContent ?? "", /First value/);
	assert.equal(tooltip?.querySelector("img"), null);
	assert.equal(tooltip?.querySelector("button"), null);
	const map = await waitFor(() => {
		const canvas = view.dom.querySelector(".forge-minimap canvas");
		assert.ok(canvas?.getBoundingClientRect().height);
		return canvas.getBoundingClientRect();
	});
	await page.user.mouse.move({ x: map.left + 10, y: map.top + map.height * 0.8 });
	await page.user.mouse.down();
	await page.user.mouse.up();
	await waitFor(() => assert.ok(view.scrollDOM.scrollTop > 500));
});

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
