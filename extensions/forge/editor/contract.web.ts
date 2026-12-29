// Declarative syntax highlighting contributions, compiled against the editor's own CodeMirror instance.

import { forgeEditorPlugin } from "./plugin.ts";

export type EditorToken =
	| "comment"
	| "string"
	| "number"
	| "keyword"
	| "operator"
	| "bool"
	| "variableName"
	| "typeName"
	| "propertyName"
	| "definitionKeyword"
	| "meta"
	| "atom"
	| "punctuation";

export type EditorTokenRule = {
	/** Tried at the current position within a line. A match must consume at least one character. */
	readonly match: RegExp;
	readonly token?: EditorToken;
	/** State entered after consuming the token. States carry across lines. */
	readonly next?: string;
};

export type EditorParser = "javascript" | "jsx" | "typescript" | "tsx" | "html" | "css" | "json" | "yaml";

export type EditorLanguage = {
	/** Lowercase suffixes without a dot, such as `gd`. */
	readonly extensions: readonly string[];
} & (
	| { readonly kind: "parser"; readonly parser: EditorParser }
	| {
			readonly kind: "stream";
			readonly start: string;
			/** First matching rule wins; unmatched characters advance without highlighting. */
			readonly states: Readonly<Record<string, readonly EditorTokenRule[]>>;
	  }
);

/** Registers syntax for file suffixes. For a shared suffix, the first contribution wins. */
export const EditorLanguages = forgeEditorPlugin.registry<readonly EditorLanguage[], readonly EditorLanguage[]>(
	"languages",
	{ version: 1 },
);

/** Declares a language without bringing a CodeMirror dependency into the contributing plugin. */
export function editorLanguage(language: EditorLanguage): EditorLanguage {
	if (language.kind === "parser") return language;
	if (!Object.hasOwn(language.states, language.start)) {
		throw new Error(`forge.editor: unknown initial language state ${language.start}`);
	}
	for (const rules of Object.values(language.states)) {
		for (const rule of rules) {
			if (rule.next !== undefined && !Object.hasOwn(language.states, rule.next)) {
				throw new Error(`forge.editor: unknown language state ${rule.next}`);
			}
		}
	}
	return language;
}
