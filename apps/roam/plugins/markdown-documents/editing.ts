// Whether a person has a document open in its editor, per document: a stored page slot, so a switch of tabs, a reload
// or an apply finds the editor open where they left it. The text itself is the document's live text: nothing of it is
// kept here.

import { bool, nul, union } from "@earendil-works/pi-roam/v1";
import { markdownDocumentsWeb } from "./web-plugin.ts";

/** An explicit read/edit choice per document, or null to use the available editor's default. */
export const DocumentEditing = markdownDocumentsWeb.pageSlot<boolean | null>("editing", {
	initial: null,
	stored: { version: 1, schema: union([bool(), nul()]) },
});
