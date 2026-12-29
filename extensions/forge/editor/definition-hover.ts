// Marks a symbol as a link only after the language server confirms a definition.

import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import type { EditorClient } from "./editor-client.ts";

const link = StateEffect.define<{ from: number; to: number } | null>();

export const definitionLink = StateField.define({
	create: () => Decoration.none,
	update(value, transaction) {
		if (transaction.docChanged) value = Decoration.none;
		for (const effect of transaction.effects) {
			if (!effect.is(link)) continue;
			const range = effect.value;
			value = range
				? Decoration.set(Decoration.mark({ class: "forge-definition-link" }).range(range.from, range.to))
				: Decoration.none;
		}
		return value;
	},
	provide: (field) => EditorView.decorations.from(field),
});

export function definitionModifier(event: MouseEvent | KeyboardEvent): boolean {
	return /^(Mac|iPhone|iPad|iPod)/.test(navigator.platform) ? event.metaKey : event.ctrlKey;
}

export function symbolAtPoint(
	view: EditorView,
	x: number,
	y: number,
): { from: number; to: number; offset: number } | undefined {
	const offset = view.posAtCoords({ x, y });
	const word = offset === null ? null : view.state.wordAt(offset);
	if (!word || offset === null) return undefined;
	const start = view.coordsAtPos(word.from, 1);
	const end = view.coordsAtPos(word.to, -1);
	if (
		!start ||
		!end ||
		y < start.top ||
		y > end.bottom ||
		x < Math.min(start.left, end.left) ||
		x > Math.max(start.right, end.right)
	)
		return undefined;
	return { ...word, offset };
}

export function watchDefinitionHover(view: EditorView, path: string, client: () => EditorClient): () => void {
	const listeners = new AbortController();
	const options = { signal: listeners.signal };
	let point: MouseEvent | undefined;
	let current: { from: number; to: number; doc: typeof view.state.doc } | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let marked = false;
	const clear = () => {
		current = undefined;
		clearTimeout(timer);
		if (marked) view.dispatch({ effects: link.of(null) });
		marked = false;
	};
	const update = (event: MouseEvent | KeyboardEvent) => {
		if (!point || !definitionModifier(event) || event.shiftKey || event.altKey || !client().definition)
			return clear();
		const { state } = view;
		const word = symbolAtPoint(view, point.clientX, point.clientY);
		if (!word) return clear();
		if (current?.doc === state.doc && current.from === word.from && current.to === word.to) return;
		clear();
		const request = { ...word, doc: state.doc };
		current = request;
		timer = setTimeout(async () => {
			try {
				const target = await client().definition?.({ path, text: state.doc.toString(), offset: word.from });
				if (target && current === request && view.state.doc === state.doc) {
					marked = true;
					view.dispatch({ effects: link.of(word) });
				}
			} catch {
				// A missing or unavailable definition is not a link.
			}
		}, 160);
	};
	view.contentDOM.addEventListener(
		"mousemove",
		(event) => {
			point = event;
			update(event);
		},
		options,
	);
	view.contentDOM.addEventListener(
		"mouseleave",
		() => {
			point = undefined;
			clear();
		},
		options,
	);
	window.addEventListener("keydown", update, options);
	window.addEventListener("keyup", update, options);
	window.addEventListener("blur", clear, options);
	return () => {
		listeners.abort();
		clear();
	};
}
