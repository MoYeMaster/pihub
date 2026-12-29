// File and language service operations the editor consumes from its host.

export type EditorFile =
	| { readonly kind: "file"; readonly text: string; readonly revision: string }
	| { readonly kind: "missing" };

export type EditorWrite =
	| { readonly kind: "saved"; readonly revision: string }
	| { readonly kind: "conflict"; readonly current: EditorFile };

/** Offsets count UTF-16 code units in this exact text. */
export type EditorQuery = { readonly path: string; readonly text: string; readonly offset: number };

export type EditorCompletion = {
	readonly from: number;
	readonly to: number;
	readonly options: readonly {
		readonly label: string;
		readonly detail?: string;
		readonly type?: string;
		readonly insertText?: string;
	}[];
};

export type EditorDiagnostic = {
	readonly from: number;
	readonly to: number;
	readonly severity: "error" | "warning" | "info" | "hint";
	readonly message: string;
	readonly source?: string;
};

/** A location on the same project and machine, with one-based line and UTF-16 column. */
export type EditorLocation = { readonly path: string; readonly line: number; readonly column: number };

/** The host assigns a fresh id to each open, even when the location is unchanged. */
export type EditorOpenRequest = {
	readonly id: number;
	readonly path: string;
	readonly line?: number;
	readonly column?: number;
};

/** A project-scoped client. The server verifies the expected revision in every write, including an overwrite. */
export type EditorClient = {
	readonly read: (path: string) => Promise<EditorFile>;
	readonly write: (path: string, text: string, revision: string | null) => Promise<EditorWrite>;
	readonly subscribe?: (path: string, notify: () => void) => () => void;
	readonly complete?: (query: EditorQuery) => Promise<EditorCompletion | null>;
	readonly diagnostics?: (query: EditorQuery) => Promise<readonly EditorDiagnostic[]>;
	readonly hover?: (query: EditorQuery) => Promise<string | null>;
	readonly definition?: (query: EditorQuery) => Promise<EditorLocation | null>;
};
