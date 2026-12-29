// Draws a bounded, syntax-colored document overview and maps pointer travel to editor scroll.

import { syntaxTree } from "@codemirror/language";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { highlightTree, tagHighlighter, tags } from "@lezer/highlight";

const width = 80;
const rowHeight = 2;
const maxRows = 600;
const columnWidth = 1.1;
const colors = tagHighlighter([
	{ tag: [tags.keyword, tags.bool], class: "keyword" },
	{ tag: [tags.comment, tags.meta], class: "comment" },
	{ tag: [tags.string, tags.regexp], class: "string" },
	{ tag: tags.number, class: "number" },
	{ tag: [tags.typeName, tags.className], class: "type" },
	{ tag: tags.function(tags.variableName), class: "function" },
]);

/** Adds an overview to the editable CodeMirror view, without mounting another editor. */
export const minimap = [
	ViewPlugin.fromClass(
		class {
			readonly view: EditorView;
			readonly root: HTMLDivElement;
			readonly canvas: HTMLCanvasElement;
			readonly viewport: HTMLDivElement;
			readonly observer: ResizeObserver;
			#frame = 0;
			#paint = true;
			#height = 0;
			#drag: number | undefined;

			constructor(view: EditorView) {
				this.view = view;
				const document = view.dom.ownerDocument;
				this.root = document.createElement("div");
				this.root.className = "forge-minimap";
				this.root.setAttribute("aria-hidden", "true");
				this.canvas = document.createElement("canvas");
				this.viewport = document.createElement("div");
				this.viewport.className = "forge-minimap-viewport";
				this.root.append(this.canvas, this.viewport);
				view.dom.append(this.root);
				view.scrollDOM.addEventListener("scroll", this.#scroll);
				this.root.addEventListener("pointerdown", this.#pointer);
				this.root.addEventListener("pointermove", this.#pointer);
				this.root.addEventListener("lostpointercapture", this.#release);
				this.observer = new ResizeObserver(() => this.#schedule(true));
				this.observer.observe(this.root);
				this.#schedule(true);
			}

			update(update: ViewUpdate) {
				this.#schedule(update.docChanged || syntaxTree(update.startState) !== syntaxTree(update.state));
			}

			destroy() {
				cancelAnimationFrame(this.#frame);
				this.observer.disconnect();
				this.view.scrollDOM.removeEventListener("scroll", this.#scroll);
				this.root.remove();
			}

			#scroll = () => this.#schedule(false);
			#release = () => {
				this.#drag = undefined;
			};
			#pointer = (event: PointerEvent) => {
				if (event.type === "pointerdown") {
					if (event.button !== 0) return;
					this.root.setPointerCapture(event.pointerId);
					const box = this.viewport.getBoundingClientRect();
					this.#drag =
						event.clientY >= box.top && event.clientY <= box.bottom ? event.clientY - box.top : box.height / 2;
				}
				if (this.#drag === undefined || !this.#height) return;
				event.preventDefault();
				const scroll = this.view.scrollDOM;
				const top = event.clientY - this.root.getBoundingClientRect().top - this.#drag;
				const travel = this.#height - this.viewport.offsetHeight;
				if (travel > 0)
					scroll.scrollTop = Math.max(0, Math.min(1, top / travel)) * (scroll.scrollHeight - scroll.clientHeight);
			};

			#schedule(paint: boolean) {
				this.#paint ||= paint;
				if (!this.#frame)
					this.#frame = requestAnimationFrame(() => {
						this.#frame = 0;
						if (this.#paint) this.#height = draw(this.canvas, this.root.clientHeight, this.view);
						this.#paint = false;
						const scroll = this.view.scrollDOM;
						const height = Math.min(
							this.#height,
							Math.max(6, (this.#height * scroll.clientHeight) / Math.max(1, scroll.scrollHeight)),
						);
						const top =
							((this.#height - height) * scroll.scrollTop) /
							Math.max(1, scroll.scrollHeight - scroll.clientHeight);
						this.viewport.style.height = `${height}px`;
						this.viewport.style.transform = `translateY(${top}px)`;
					});
			}
		},
	),
	EditorView.theme({
		"&:has(> .forge-minimap) > .cm-scroller": { marginInlineEnd: `${width}px` },
		".forge-minimap": {
			position: "absolute",
			insetBlock: "0",
			insetInlineEnd: "0",
			width: `${width}px`,
			overflow: "hidden",
			touchAction: "none",
			cursor: "pointer",
			borderInlineStart: "1px solid var(--semantic-color-border-edge)",
		},
		".forge-minimap canvas": { display: "block", opacity: "0.72", pointerEvents: "none" },
		".forge-minimap-viewport": {
			position: "absolute",
			insetBlockStart: "0",
			insetInline: "0",
			backgroundColor: "var(--semantic-color-background-fill-ghost-neutral-hover)",
			border: "1px solid var(--semantic-color-border-edge)",
			boxSizing: "border-box",
			pointerEvents: "none",
		},
	}),
];

function draw(canvas: HTMLCanvasElement, height: number, view: EditorView): number {
	const { state } = view;
	const rows = Math.min(state.doc.lines, maxRows, Math.floor(height / rowHeight));
	if (!rows) return 0;
	const ratio = window.devicePixelRatio || 1;
	canvas.width = Math.ceil(width * ratio);
	canvas.height = Math.ceil(rows * rowHeight * ratio);
	canvas.style.width = `${width}px`;
	canvas.style.height = `${rows * rowHeight}px`;
	const ctx = canvas.getContext("2d");
	if (!ctx) return 0;
	ctx.scale(ratio, ratio);
	const style = getComputedStyle(view.dom);
	const palette = new Map(
		["keyword", "comment", "string", "number", "type", "function"].map((name) => [
			name,
			style.getPropertyValue(`--semantic-color-text-code-${name}`).trim(),
		]),
	);
	const sample = new Map<number, { y: number; text: string; from: number }>();
	const limit = Math.floor(width / columnWidth);
	ctx.fillStyle = style.getPropertyValue("--semantic-color-text-secondary").trim() || "gray";
	for (let y = 0; y < rows; y++) {
		const number = 1 + Math.floor((y * state.doc.lines) / rows);
		const line = state.doc.line(number);
		const text = line.text.slice(0, limit);
		sample.set(number, { y, text, from: line.from });
		for (const match of text.matchAll(/\S+/g))
			ctx.fillRect(match.index * columnWidth, y * rowHeight, match[0].length * columnWidth, 1);
	}
	highlightTree(syntaxTree(state), colors, (from, to, token) => {
		const color = palette.get(token);
		if (!color) return;
		ctx.fillStyle = color;
		for (
			let number = state.doc.lineAt(from).number, last = state.doc.lineAt(to - 1).number;
			number <= last;
			number++
		) {
			const row = sample.get(number);
			if (!row) continue;
			const start = Math.max(0, from - row.from);
			const end = Math.min(row.text.length, to - row.from);
			if (start < end) ctx.fillRect(start * columnWidth, row.y * rowHeight, (end - start) * columnWidth, 1);
		}
	});
	return rows * rowHeight;
}
