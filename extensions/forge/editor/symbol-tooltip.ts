// Displays language-server hover information without interpreting server text as HTML.

import { highlightingFor, language } from "@codemirror/language";
import type { EditorState, Extension } from "@codemirror/state";
import { hoverTooltip } from "@codemirror/view";
import { highlightCode } from "@lezer/highlight";
import type { EditorClient } from "./editor-client.ts";

/** Shows the type signature and documentation for a symbol when the pointer pauses on it. */
export function symbolTooltip(path: string, client: () => EditorClient): Extension {
	return hoverTooltip(
		async (view, pos, side) => {
			const hover = client().hover;
			const doc = view.state.doc;
			const word = view.state.wordAt(pos);
			if (!hover || !word || (side < 0 && pos === word.from) || (side > 0 && pos === word.to)) return null;
			try {
				const text = await hover({ path, text: doc.toString(), offset: pos });
				if (!text || view.state.doc !== doc) return null;
				return {
					pos: word.from,
					end: word.to,
					above: true,
					create: () => ({ dom: renderCard(view.contentDOM.ownerDocument, view.state, text) }),
				};
			} catch {
				return null;
			}
		},
		{ hoverTime: 320, hideOnChange: true },
	);
}

function renderCard(document: Document, state: EditorState, text: string): HTMLElement {
	const card = document.createElement("div");
	card.className = "forge-symbol-tooltip";
	const parser = state.facet(language)?.parser;
	for (const [index, block] of text.split(/```[^\n]*\n|```/).entries()) {
		const value = block.trim();
		if (!value) continue;
		const code = index % 2 !== 0;
		const node = document.createElement(code ? "pre" : "div");
		if (code && parser) {
			highlightCode(
				value,
				parser.parse(value),
				{ style: (tags) => highlightingFor(state, tags) },
				(chunk, classes) => {
					if (!classes) node.append(chunk);
					else {
						const span = document.createElement("span");
						span.className = classes;
						span.textContent = chunk;
						node.append(span);
					}
				},
				() => node.append("\n"),
			);
		} else node.textContent = value;
		card.append(node);
	}
	return card;
}
