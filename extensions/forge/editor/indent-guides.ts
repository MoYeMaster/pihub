// Draws vertical guides over leading indentation on visible lines only.

import { getIndentUnit } from "@codemirror/language";
import { countColumn } from "@codemirror/state";
import { Decoration, type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

/** Marks the visible code lines that contain at least one indentation level. */
export const indentGuides = ViewPlugin.fromClass(
	class {
		decorations;

		constructor(view: EditorView) {
			this.decorations = guides(view);
		}

		update(update: ViewUpdate) {
			if (
				update.docChanged ||
				update.viewportChanged ||
				update.transactions.some((transaction) => transaction.reconfigured)
			) {
				this.decorations = guides(update.view);
			}
		}
	},
	{ decorations: (plugin) => plugin.decorations },
);

function guides(view: EditorView) {
	const { state } = view;
	const unit = getIndentUnit(state);
	const ranges = [];
	let last = -1;
	for (const { from, to } of view.visibleRanges) {
		for (let number = state.doc.lineAt(from).number, end = state.doc.lineAt(to).number; number <= end; number++) {
			if (number <= last) continue;
			last = number;
			const line = state.doc.line(number);
			const prefix = /^[\t ]*/.exec(line.text)?.[0] ?? "";
			const columns = countColumn(prefix, state.tabSize);
			if (columns < unit) continue;
			ranges.push(
				Decoration.line({
					attributes: {
						class: "forge-indent-guides",
						style: `--forge-indent-step:${unit}ch;--forge-indent-width:${columns}ch`,
					},
				}).range(line.from),
			);
		}
	}
	return Decoration.set(ranges);
}
