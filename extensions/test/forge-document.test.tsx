// Checks the Forge visual editor against a real native Roam document and its collaborative text session.
// roam-test: plugins ../../extensions
// roam-test: server ../../extensions/test/forge-editor.node.ts

import assert from "node:assert/strict";
import { it } from "node:test";
import { DocumentKind, DocumentView } from "@earendil-works/pi-roam/v1/markdown-documents";
import { waitFor } from "@testing-library/dom";
import { Page, press } from "../../apps/roam/plugins/markdown-documents/test/document-page.tsx";
import { textOf, types } from "../../apps/roam/test/document-text.node.ts";
import { worldPage } from "../../apps/roam/test/world-page.tsx";
import forgeWeb from "../forge/editor/web.tsx";

async function openDocument(markdown: string, role: "editor" | "viewer" = "editor") {
	const opened = await worldPage(
		{
			as: "outsider",
			facets: [{ name: "forge.editor", facet: forgeWeb }],
			builtIns: ["things", "transcript", "mentions", "preferences", "markdown-documents"],
		},
		async ({ pi, team, thing, role: give }) => {
			await give(team, role);
			const id = await thing(DocumentKind, "Plan", team, { markdown });
			return { doc: { workspace: team, thing: id }, address: `/w/${pi}/${team}/t/${id}?view=${DocumentView}` };
		},
	);
	opened.page.render(<Page />);
	await opened.page.loaded();
	return opened;
}

it("opens a native document visually and keeps edits in the collaborative text", async () => {
	const { page, doc } = await openDocument("# Plan\n\nA **bold** line.\n");
	const heading = await page.screen.findByRole("heading", { name: "Plan" });
	assert.ok(heading.closest("[data-forge-document-editor]"));
	await page.user.click(heading);
	await page.user.keyboard("{End}!");
	await waitFor(async () => assert.equal(await textOf(doc), "# Plan!\n\nA **bold** line.\n"));
	await types(doc, "\nAnother person's edit.\n");
	await page.screen.findByText("Another person's edit.");
	await page.user.click(await page.screen.findByRole("button", { name: "Source" }));
	await waitFor(() => assert.ok(document.querySelector("[data-text-editor]")));
	await page.user.click(await page.screen.findByRole("button", { name: "Visual" }));
	await page.screen.findByText("Another person's edit.");
	await press(page, "[data-markdown-documents-done]");
	await waitFor(() => assert.ok(document.querySelector("[data-markdown-documents-text] h1")));
	assert.equal(document.querySelector("[data-forge-document-editor]"), null);
});

it("keeps unsupported Markdown editable as source", async () => {
	const original = "---\ntitle: Plan\n---\n\n# Plan\n";
	const { page, doc } = await openDocument(original);
	await page.screen.findByText("This Markdown can only be edited in source mode without changing its formatting.");
	assert.ok(document.querySelector("[data-text-editor]"));
	assert.equal(await textOf(doc), original);
});

it("does not open a visual editor for readers without Write", async () => {
	const { page } = await openDocument("# Plan", "viewer");
	await page.screen.findByRole("heading", { name: "Plan" });
	assert.ok(document.querySelector("[data-markdown-documents-text]"));
	assert.equal(document.querySelector("[data-forge-document-editor], [data-markdown-documents-edit]"), null);
});
