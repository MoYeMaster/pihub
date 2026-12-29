// Edits a Markdown file visually without making a second file buffer.

import type { Text } from "@codemirror/state";
import { CrepeBuilder } from "@milkdown/crepe/builder";
import { linkTooltip } from "@milkdown/crepe/feature/link-tooltip";
import { listItem } from "@milkdown/crepe/feature/list-item";
import { table } from "@milkdown/crepe/feature/table";
import { toolbar } from "@milkdown/crepe/feature/toolbar";
import { editorViewOptionsCtx, remarkCtx } from "@milkdown/kit/core";
import { historyKeymap, historyProviderPlugin } from "@milkdown/kit/plugin/history";
import { setMarkdown } from "@milkdown/kit/utils";
import { useLayoutEffect, useRef } from "react";
import type { FileBuffer } from "./file-buffer.ts";
import "@milkdown/crepe/theme/common/prosemirror.css";
import "@milkdown/crepe/theme/common/reset.css";
import "@milkdown/crepe/theme/common/footnote.css";
import "@milkdown/crepe/theme/common/link-tooltip.css";
import "@milkdown/crepe/theme/common/list-item.css";
import "@milkdown/crepe/theme/common/table.css";
import "@milkdown/crepe/theme/common/toolbar.css";
import "./markdown-surface.css";

/** Only real Markdown files offer the visual editor. */
export function isMarkdownPath(path: string): boolean {
	return /\.md$/i.test(path);
}

/** Keeps a Crepe view of the current buffer; the buffer still owns history, saves and disk revisions. */
export function MarkdownSurface({ buffer, onFallback }: { buffer: FileBuffer; onFallback: () => void }) {
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const parent = root.current;
		if (parent) return mountMarkdown(parent, buffer, onFallback);
	}, [buffer, onFallback]);
	return <div data-forge-editor-visual="" ref={root} />;
}

function mountMarkdown(parent: HTMLElement, buffer: FileBuffer, onFallback: () => void): () => void {
	// Create detached so no initial content shows before the source has passed the fallback check.
	const holder = parent.ownerDocument.createElement("div");
	const crepe = markdownEditor(holder, buffer);
	let disposed = false;
	let failed = false;
	let syncing = false;
	let source: Text | undefined;
	let unsubscribe: (() => void) | undefined;
	const fallback = () => {
		if (disposed || failed) return;
		failed = true;
		crepe.setReadonly(true);
		onFallback();
	};
	const show = (doc: Text) => {
		if (syncing || failed) return;
		syncing = true;
		try {
			if (loadMarkdown(crepe, doc.toString())) source = doc;
			else fallback();
		} catch {
			fallback();
		} finally {
			syncing = false;
		}
	};
	crepe.on((listener) =>
		listener.stateUpdated((_ctx, state, previous) => {
			if (disposed || failed || syncing || !source || state.doc === previous.doc) return;
			syncing = true;
			try {
				// Commit synchronously so Save or a switch to source always sees the latest edit.
				buffer.editMarkdown(source, crepe.getMarkdown());
				source = buffer.state?.doc;
			} catch {
				fallback();
			} finally {
				syncing = false;
			}
		}),
	);
	const created = crepe.editor.remove(historyProviderPlugin).then(() => {
		if (!disposed) return crepe.create();
	});
	void created.then(() => {
		if (disposed || !buffer.state) return;
		show(buffer.state.doc);
		if (failed) return;
		unsubscribe = buffer.subscribeDocument(show);
		holder.dataset.forgeEditorMarkdown = "";
		parent.append(holder);
	}, fallback);
	return () => {
		disposed = true;
		unsubscribe?.();
		holder.remove();
		// Creation may finish after the tab is switched or closed.
		void created.finally(() => crepe.destroy()).catch(() => {});
	};
}

function markdownEditor(root: HTMLElement, buffer: FileBuffer): CrepeBuilder {
	// The top-level Crepe entry loads all features, including Mermaid's unsupported dynamic imports.
	const crepe = new CrepeBuilder({ root, preserveSource: true, ariaLabel: buffer.path, tabIndent: false })
		.addFeature(linkTooltip)
		.addFeature(listItem)
		.addFeature(table)
		.addFeature(toolbar);
	crepe.editor.config((ctx) => {
		ctx.update(historyKeymap.key, (keys) => ({
			...keys,
			Undo: { ...keys.Undo, command: () => () => buffer.undo() },
			Redo: { ...keys.Redo, command: () => () => buffer.redo() },
		}));
		ctx.update(editorViewOptionsCtx, (props) => ({
			...props,
			handleDOMEvents: {
				...props.handleDOMEvents,
				// The on-screen keyboard can send history requests without firing a shortcut.
				beforeinput: (_view, event) => {
					if (event.inputType !== "historyUndo" && event.inputType !== "historyRedo") return false;
					event.preventDefault();
					if (event.inputType === "historyUndo") buffer.undo();
					else buffer.redo();
					return true;
				},
			},
		}));
	});
	return crepe;
}

function loadMarkdown(crepe: CrepeBuilder, markdown: string): boolean {
	// Front matter is not CommonMark. Without its own schema it can look like ordinary headings and rules.
	if (markdown.startsWith("\uFEFF") || markdown.includes("\r")) return false;
	if (/^(---|\+\+\+)[ \t]*\n(?:[\s\S]*?\n)?\1[ \t]*(?:\n|$)/.test(markdown)) return false;
	return crepe.editor.action((ctx) => {
		// The source-preserving serializer alone is not a check: it can return the exact input even when the
		// visual tree has no node for part of it (reference definitions), or presents it as an opaque HTML atom.
		if (unsupported(ctx.get(remarkCtx).parse(markdown))) return false;
		return (
			setMarkdown(markdown, { addToHistory: false, deferWhileComposing: false })(ctx) &&
			crepe.getMarkdown() === markdown
		);
	});
}

type MarkdownTree = { type: string; children?: readonly MarkdownTree[] };

function unsupported(node: MarkdownTree): boolean {
	return node.type === "html" || node.type === "definition" || node.children?.some(unsupported) === true;
}
