// Optional page editor for a document's shared Markdown, not a separate file or save flow.

import type { CollabText } from "@earendil-works/pi-roam/v1/web";
import { markdownDocumentsWeb } from "./web-plugin.ts";

/** The editor draws a writable session; the document view owns reading, comments and Done. */
export type DocumentMarkdownEditorProps = {
	readonly text: Extract<CollabText, { kind: "open" }>;
	readonly label: string;
	readonly className?: string;
};

/** An optional visual editor. Without one, documents use the built-in collaborative source editor. */
export const DocumentMarkdownEditor = markdownDocumentsWeb.component<DocumentMarkdownEditorProps>("markdown-editor");
