// Reconciles a file's disk revision with the CodeMirror buffer.

import { Text } from "@codemirror/state";
import type { EditorFile } from "./editor-client.ts";

export type DiskVersion = {
	readonly revision: string | null;
	readonly doc: Text;
	readonly separator: "\n" | "\r\n";
};

export type Reconciliation =
	| { readonly kind: "unchanged" }
	| { readonly kind: "reload"; readonly disk: DiskVersion }
	| { readonly kind: "conflict"; readonly disk: DiskVersion };

/** Keeps a consistent CRLF file in its original format; mixed endings retain their literal CRs. */
export function diskVersion(file: EditorFile): DiskVersion {
	if (file.kind === "missing") return { revision: null, doc: Text.empty, separator: "\n" };
	const separator = file.text.includes("\r\n") && !/(^|[^\r])\n/.test(file.text) ? "\r\n" : "\n";
	return { revision: file.revision, doc: Text.of(file.text.split(separator)), separator };
}

/** Decides whether a newly read revision can replace the buffer without losing local edits. */
export function reconcile(base: DiskVersion, edits: Text, latest: DiskVersion): Reconciliation {
	if (base.revision === latest.revision) return { kind: "unchanged" };
	if (latest.revision !== null && (edits.eq(base.doc) || edits.eq(latest.doc))) {
		return { kind: "reload", disk: latest };
	}
	return { kind: "conflict", disk: latest };
}
