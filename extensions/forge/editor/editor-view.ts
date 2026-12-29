// Creates CodeMirror editors and mounts their styles in a CSP-compatible shadow root.

import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
	bracketMatching,
	foldGutter,
	foldKeymap,
	HighlightStyle,
	indentOnInput,
	syntaxHighlighting,
} from "@codemirror/language";
import { linter, lintGutter, lintKeymap } from "@codemirror/lint";
import { unifiedMergeView } from "@codemirror/merge";
import { Compartment, EditorState, type Extension, type Text } from "@codemirror/state";
import {
	drawSelection,
	EditorView,
	highlightActiveLine,
	highlightActiveLineGutter,
	keymap,
	lineNumbers,
	type ViewUpdate,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { definitionLink } from "./definition-hover.ts";
import type { EditorClient } from "./editor-client.ts";
import { indentGuides } from "./indent-guides.ts";
import { minimap } from "./minimap.ts";
import { symbolTooltip } from "./symbol-tooltip.ts";

/** Replaces the language on the live editor without resetting history. */
export const editorLanguagePart = new Compartment();

/** Makes the immutable state kept with a file tab while its view isn't mounted. */
export function editorState(
	doc: Text,
	path: string,
	client: () => EditorClient,
	onUpdate: (update: ViewUpdate) => void,
): EditorState {
	return EditorState.create({
		doc,
		extensions: [
			EditorState.lineSeparator.of("\n"),
			editorLanguagePart.of([]),
			definitionLink,
			minimap,
			indentGuides,
			symbolTooltip(path, client),
			history(),
			closeBrackets(),
			indentOnInput(),
			bracketMatching(),
			foldGutter(),
			drawSelection(),
			highlightActiveLine(),
			highlightActiveLineGutter(),
			keymap.of([
				...closeBracketsKeymap,
				...completionKeymap,
				...historyKeymap,
				...foldKeymap,
				...lintKeymap,
				indentWithTab,
				...defaultKeymap,
			]),
			...styledEditor(path),
			languageService(path, client),
			EditorView.updateListener.of(onUpdate),
		],
	});
}

/** Opens a read-only inline diff, with the disk version as the original text. */
export function diffState(path: string, original: Text, doc: Text, language: Extension): EditorState {
	return EditorState.create({
		doc,
		extensions: [
			EditorState.lineSeparator.of("\n"),
			EditorState.readOnly.of(true),
			EditorView.editable.of(false),
			language,
			...styledEditor(path),
			unifiedMergeView({ original, mergeControls: false }),
		],
	});
}

/** Mounts one view; CodeMirror's style sheets must not be injected into the page's light DOM. */
export function mountEditor(element: HTMLElement, state: EditorState): { view: EditorView; destroy: () => void } {
	const shadow = element.shadowRoot ?? element.attachShadow({ mode: "open" });
	const holder = element.ownerDocument.createElement("div");
	holder.style.height = "100%";
	shadow.append(holder);
	const view = new EditorView({ parent: holder, root: shadow, state });
	return {
		view,
		destroy: () => {
			view.destroy();
			holder.remove();
		},
	};
}

function languageService(path: string, client: () => EditorClient): Extension {
	return [
		autocompletion({
			override: [
				async (context) => {
					const complete = client().complete;
					// Type-trigger requests only after an identifier or a member access.
					if (!complete || (!context.explicit && !context.matchBefore(/[\p{ID_Continue}.$:]+/u))) return null;
					try {
						const result = await complete({ path, text: context.state.doc.toString(), offset: context.pos });
						if (
							!result ||
							context.aborted ||
							(context.view !== undefined && context.view.state.doc !== context.state.doc) ||
							result.from > context.pos ||
							result.to < context.pos ||
							!validRange(result, context.state.doc.length)
						)
							return null;
						return {
							from: result.from,
							to: result.to,
							options: result.options.map(({ insertText, ...option }) => ({ ...option, apply: insertText })),
						};
					} catch {
						return null;
					}
				},
			],
		}),
		lintGutter(),
		linter(
			async ({ state }) => {
				const diagnostics = client().diagnostics;
				if (!diagnostics) return [];
				try {
					const results = await diagnostics({ path, text: state.doc.toString(), offset: 0 });
					return results.filter((range) => validRange(range, state.doc.length));
				} catch {
					return [];
				}
			},
			{ delay: 550 },
		),
	];
}

// Results from a language server may name positions outside this buffer version.
function validRange({ from, to }: { from: number; to: number }, length: number): boolean {
	return Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= 0 && to >= from && to <= length;
}

function styledEditor(label: string): Extension[] {
	return [
		lineNumbers(),
		EditorView.contentAttributes.of({ "aria-label": label }),
		theme,
		syntaxHighlighting(highlight),
	];
}

const highlight = HighlightStyle.define([
	{ tag: [tags.keyword, tags.bool, tags.atom], color: "var(--semantic-color-text-code-keyword)" },
	{ tag: [tags.comment, tags.meta], color: "var(--semantic-color-text-code-comment)" },
	{ tag: [tags.string, tags.regexp], color: "var(--semantic-color-text-code-string)" },
	{ tag: tags.number, color: "var(--semantic-color-text-code-number)" },
	{ tag: [tags.typeName, tags.className], color: "var(--semantic-color-text-code-type)" },
	{ tag: [tags.variableName, tags.propertyName], color: "var(--semantic-color-text-code-variable)" },
	{ tag: tags.function(tags.variableName), color: "var(--semantic-color-text-code-function)" },
	{ tag: [tags.operator, tags.punctuation], color: "var(--semantic-color-text-code-punctuation)" },
	{ tag: [tags.link, tags.url], color: "var(--semantic-color-text-link)" },
	{ tag: tags.heading, fontWeight: "bold" },
]);

const theme = EditorView.theme({
	"&": {
		height: "100%",
		backgroundColor: "var(--semantic-color-background-canvas)",
		color: "var(--semantic-color-text-primary)",
	},
	"&.cm-focused": { outline: "none" },
	".cm-scroller": {
		overflow: "auto",
		fontFamily: "var(--semantic-typography-code-primary-font-family)",
		fontSize: "var(--semantic-typography-code-primary-font-size)",
		lineHeight: "var(--semantic-typography-code-primary-line-height)",
	},
	".cm-content": { caretColor: "var(--semantic-color-text-primary)", minHeight: "100%" },
	".cm-cursor": { borderLeftColor: "var(--semantic-color-text-primary)" },
	".cm-gutters, .cm-tooltip, .cm-panel": {
		backgroundColor: "var(--semantic-color-background-fill-secondary)",
		color: "var(--semantic-color-text-secondary)",
		borderColor: "var(--semantic-color-border-edge)",
	},
	".cm-tooltip-autocomplete, .cm-tooltip.cm-completionInfo, .cm-tooltip:has(.forge-symbol-tooltip)": {
		backgroundColor: "var(--semantic-color-background-surface)",
		color: "var(--semantic-color-text-primary)",
		borderRadius: "var(--semantic-dimension-radius-medium)",
		boxShadow: "var(--semantic-shadow-popup)",
		padding: "var(--semantic-dimension-space-gap-xx-small)",
		fontFamily: "var(--semantic-typography-ui-secondary-font-family)",
		fontSize: "var(--semantic-typography-ui-secondary-font-size)",
		lineHeight: "var(--semantic-typography-ui-secondary-line-height)",
	},
	".cm-tooltip-autocomplete > ul": { font: "inherit" },
	".cm-tooltip-autocomplete > ul > li": {
		padding: "4px 8px",
		borderRadius: "var(--semantic-dimension-radius-small)",
	},
	".cm-tooltip-autocomplete > ul > li[aria-selected]": {
		backgroundColor: "var(--semantic-color-background-fill-selected)",
		color: "var(--semantic-color-text-primary)",
	},
	".cm-completionDetail": { color: "var(--semantic-color-text-secondary)", fontStyle: "normal" },
	".cm-lineNumbers .cm-gutterElement": { paddingRight: "4px" },
	".forge-definition-link": {
		color: "var(--semantic-color-text-link)",
		textDecoration: "underline",
		cursor: "pointer",
	},
	".cm-line.forge-indent-guides": {
		backgroundImage:
			"repeating-linear-gradient(to right, transparent 0 calc(var(--forge-indent-step) - 1px), var(--semantic-color-border-edge) calc(var(--forge-indent-step) - 1px) var(--forge-indent-step))",
		backgroundPosition: "2px 0",
		backgroundRepeat: "no-repeat",
		backgroundSize: "var(--forge-indent-width) 100%",
	},
	".forge-symbol-tooltip": {
		maxWidth: "min(52ch, 78vw)",
		maxHeight: "min(22rem, 46vh)",
		overflow: "auto",
	},
	".forge-symbol-tooltip > *": { margin: "0", padding: "4px 8px", whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
	".forge-symbol-tooltip > * + *": { borderBlockStart: "1px solid var(--semantic-color-border-edge)" },
	".forge-symbol-tooltip > pre": {
		fontFamily: "var(--semantic-typography-code-primary-font-family)",
		fontSize: "var(--semantic-typography-code-primary-font-size)",
		lineHeight: "var(--semantic-typography-code-primary-line-height)",
	},
	".cm-activeLine, .cm-activeLineGutter": {
		backgroundColor: "var(--semantic-color-background-fill-ghost-neutral-hover)",
	},
	".cm-deletedChunk": { backgroundColor: "color-mix(in srgb, var(--semantic-color-text-negative) 12%, transparent)" },
	".cm-changedLine": { backgroundColor: "color-mix(in srgb, var(--semantic-color-text-positive) 12%, transparent)" },
});
