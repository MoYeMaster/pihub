// The active file's editing surface, diff and external-change choices.

import { EditorView } from "@codemirror/view";
import { Button } from "@earendil-works/elanor-react";
import { lastName } from "@earendil-works/pi-roam/v1";
import { ContextMenu, ErrorLine, useCommand, useMessages, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EditorLanguages } from "./contract.web.ts";
import { definitionModifier, symbolAtPoint, watchDefinitionHover } from "./definition-hover.ts";
import styles from "./editor.module.css";
import type { EditorLocation, EditorOpenRequest } from "./editor-client.ts";
import { GoToEditorDefinition } from "./editor-commands.ts";
import { diffState, editorLanguagePart, mountEditor } from "./editor-view.ts";
import type { FileBuffer, ReadyBuffer } from "./file-buffer.ts";
import { languageFor } from "./languages.ts";
import { isMarkdownPath, MarkdownSurface } from "./markdown-surface.tsx";
import { messages } from "./messages.ts";

type Location = Pick<EditorOpenRequest, "path" | "line" | "column">;

/** Shows the active editor flush to the tab row, with actions and notices below it. */
export function FileSurface({
	buffer,
	status,
	active,
	location,
	canDefine,
	onOpenDefinition,
	close,
}: {
	buffer: FileBuffer;
	status: ReadyBuffer;
	active: boolean;
	location: Location;
	canDefine: boolean;
	onOpenDefinition: (location: EditorLocation) => void;
	close?: (path: string) => void;
}) {
	const { t } = useMessages(messages);
	const languages = useRegistry(EditorLanguages);
	const language = useMemo(() => languageFor(buffer.path, languages ?? []), [buffer.path, languages]);
	const [contextOffset, setContextOffset] = useState<number>();
	const [selectedText, setSelectedText] = useState(false);
	const [clipboardFailed, setClipboardFailed] = useState(false);
	const [diff, showDiff] = useState(false);
	const [markdownMode, setMarkdownMode] = useState<"visual" | "source">(
		location.line === undefined ? "visual" : "source",
	);
	const [markdownFallback, setMarkdownFallback] = useState(false);
	const [modeLocation, setModeLocation] = useState(location);
	const markdown = isMarkdownPath(buffer.path);
	if (markdown && modeLocation !== location) {
		setModeLocation(location);
		if (location.line !== undefined) setMarkdownMode("source");
	}
	const fallBackToSource = useCallback(() => {
		setMarkdownMode("source");
		setMarkdownFallback(true);
	}, []);
	const [confirmClose, setConfirmClose] = useState(false);
	const [definitionNotice, setDefinitionNotice] = useState<"definitionFailed" | "noDefinition">();
	const pendingDefinition = useRef(0);
	const parent = useRef<HTMLDivElement>(null);
	const scroll = useRef<{
		doc: NonNullable<FileBuffer["state"]>["doc"];
		snapshot: ReturnType<EditorView["scrollSnapshot"]>;
	}>(undefined);
	const appliedLocation = useRef<Location>(undefined);
	const disk = status.conflict ?? status.base;
	const canDiff = status.dirty || status.conflict !== undefined;
	const comparing = diff && canDiff;
	const visual = markdown && markdownMode === "visual" && !comparing;
	const comparisonDoc = comparing ? buffer.state?.doc : undefined;

	useLayoutEffect(() => {
		const element = parent.current;
		const state = buffer.state;
		if (!active || comparing || visual || !element || !state) return;
		const mounted = mountEditor(element, state);
		buffer.view = mounted.view;
		mounted.view.contentDOM.addEventListener("click", onCodeClick);
		const stopHover = watchDefinitionHover(mounted.view, buffer.path, () => buffer.client());
		if (scroll.current?.doc === state.doc) mounted.view.dispatch({ effects: scroll.current.snapshot });
		return () => {
			stopHover();
			mounted.view.contentDOM.removeEventListener("click", onCodeClick);
			scroll.current = { doc: mounted.view.state.doc, snapshot: mounted.view.scrollSnapshot() };
			buffer.view = undefined;
			mounted.destroy();
		};
	}, [active, buffer, comparing, visual]);
	useLayoutEffect(() => {
		if (active && !comparing && !visual) buffer.view?.dispatch({ effects: editorLanguagePart.reconfigure(language) });
	}, [buffer, active, comparing, visual, language]);
	useLayoutEffect(() => {
		const element = parent.current;
		if (!active || !element || !comparisonDoc) return;
		return mountEditor(element, diffState(buffer.path, disk.doc, comparisonDoc, language)).destroy;
	}, [active, buffer.path, comparisonDoc, disk.doc, language]);
	useLayoutEffect(() => {
		if (!active || visual || appliedLocation.current === location) return;
		if (comparing && location.line !== undefined) {
			showDiff(false);
			return;
		}
		const view = buffer.view;
		if (!view) return;
		appliedLocation.current = location;
		if (location.line === undefined) return;
		const line = view.state.doc.line(Math.min(view.state.doc.lines, Math.max(1, location.line)));
		const anchor = Math.min(line.to, line.from + Math.max(0, (location.column ?? 1) - 1));
		view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: "center" }) });
		view.focus();
	}, [active, buffer, comparing, location, visual]);

	const definition = async (clickedOffset?: number) => {
		const view = buffer.view;
		const getDefinition = buffer.client().definition;
		if (!view || !getDefinition) return;
		const doc = view.state.doc;
		const caret = view.state.selection.main.head;
		const offset = clickedOffset ?? caret;
		const request = ++pendingDefinition.current;
		const stillAtRequest = () =>
			pendingDefinition.current === request &&
			buffer.view === view &&
			view.state.doc === doc &&
			view.state.selection.main.head === caret;
		setDefinitionNotice(undefined);
		try {
			const target = await getDefinition({ path: buffer.path, text: doc.toString(), offset });
			if (!stillAtRequest()) return;
			if (target) onOpenDefinition(target);
			else setDefinitionNotice("noDefinition");
		} catch {
			if (stillAtRequest()) setDefinitionNotice("definitionFailed");
		}
	};
	const onCodeClick = useEffectEvent((event: MouseEvent) => {
		if (!canDefine || event.button !== 0 || event.shiftKey || event.altKey) return;
		if (!definitionModifier(event)) return;
		const view = buffer.view;
		const symbol = view && symbolAtPoint(view, event.clientX, event.clientY);
		if (!symbol) return;
		event.preventDefault();
		void definition(symbol.offset);
	});
	const clipboard = async (action: "copy" | "cut" | "paste") => {
		const view = buffer.view;
		if (!view) return;
		const state = view.state;
		const { from, to } = state.selection.main;
		setClipboardFailed(false);
		try {
			let insert = "";
			if (action === "paste") insert = (await navigator.clipboard.readText()).replace(/\r\n?/g, "\n");
			else await navigator.clipboard.writeText(state.sliceDoc(from, to));
			if (
				action !== "copy" &&
				view === buffer.view &&
				view.state.doc === state.doc &&
				view.state.selection.eq(state.selection)
			) {
				view.dispatch({
					changes: { from, to, insert },
					selection: { anchor: from + insert.length },
					userEvent: `input.${action}`,
				});
				view.focus();
			}
		} catch {
			setClipboardFailed(true);
		}
	};
	useCommand(
		GoToEditorDefinition,
		active && canDefine && !comparing && !visual
			? () => {
					void definition();
				}
			: undefined,
	);
	return (
		<div className={styles.surface} data-forge-editor-code-visible={active && !visual ? "" : undefined}>
			<ContextMenu.Root disabled={!active}>
				<ContextMenu.Trigger
					className={styles.editArea}
					data-forge-context-trigger=""
					onContextMenu={(event) => {
						event.stopPropagation();
						const view = buffer.view;
						const symbol =
							view && event.nativeEvent.composedPath().includes(view.contentDOM)
								? symbolAtPoint(view, event.clientX, event.clientY)
								: undefined;
						setContextOffset(symbol?.offset);
						if (view) {
							const { from, to } = view.state.selection.main;
							const anchor = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
							if (anchor < from || anchor > to) view.dispatch({ selection: { anchor } });
						}
						setSelectedText(view?.state.selection.main.empty === false);
					}}
					onKeyDown={(event) => {
						if (
							event.defaultPrevented ||
							(event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))
						)
							return;
						event.preventDefault();
						event.stopPropagation();
						const view = buffer.view;
						const box =
							view?.coordsAtPos(view.state.selection.main.head) ?? event.currentTarget.getBoundingClientRect();
						(view?.contentDOM ?? event.currentTarget).dispatchEvent(
							new MouseEvent("contextmenu", {
								bubbles: true,
								cancelable: true,
								composed: true,
								button: 2,
								clientX: box.left,
								clientY: (box.top + box.bottom) / 2,
							}),
						);
					}}
				>
					{!visual && (
						<div className={styles.breadcrumb} data-forge-editor-breadcrumb="" title={buffer.path}>
							{buffer.path
								.split(/[\\/]+/)
								.filter(Boolean)
								.slice(-6)
								.map((part, index) => (
									<span key={`${index}:${part}`}>{part}</span>
								))}
						</div>
					)}
					{visual ? (
						active && <MarkdownSurface buffer={buffer} onFallback={fallBackToSource} />
					) : (
						<div ref={parent} className={styles.code} data-forge-editor={buffer.path} />
					)}
				</ContextMenu.Trigger>
				<ContextMenu.Portal>
					<ContextMenu.Positioner align="start">
						<ContextMenu.Popup className="forge-ui-popup">
							{!visual && !comparing && (
								<>
									<ContextMenu.Item
										closeOnClick
										disabled={!selectedText}
										onClick={() => void clipboard("cut")}
									>
										{t("cut")}
									</ContextMenu.Item>
									<ContextMenu.Item
										closeOnClick
										disabled={!selectedText}
										onClick={() => void clipboard("copy")}
									>
										{t("copy")}
									</ContextMenu.Item>
									<ContextMenu.Item closeOnClick onClick={() => void clipboard("paste")}>
										{t("paste")}
									</ContextMenu.Item>
								</>
							)}
							{markdown && (
								<ContextMenu.Item
									closeOnClick
									disabled={comparing}
									onClick={() => {
										setMarkdownFallback(false);
										setMarkdownMode(visual ? "source" : "visual");
									}}
								>
									{t(visual ? "sourceMode" : "visualMode")}
								</ContextMenu.Item>
							)}
							<ContextMenu.Item
								closeOnClick
								disabled={comparing || !status.undoable}
								onClick={() => {
									buffer.undo();
									buffer.view?.focus();
								}}
							>
								{t("undo")}
							</ContextMenu.Item>
							<ContextMenu.Item
								closeOnClick
								disabled={comparing || !status.redoable}
								onClick={() => {
									buffer.redo();
									buffer.view?.focus();
								}}
							>
								{t("redo")}
							</ContextMenu.Item>
							<ContextMenu.Item closeOnClick disabled={!canDiff} onClick={() => showDiff(!comparing)}>
								{t(comparing ? "edit" : "diff")}
							</ContextMenu.Item>
							{canDefine && !visual && contextOffset !== undefined && (
								<ContextMenu.Item
									closeOnClick
									disabled={comparing}
									onClick={() => void definition(contextOffset)}
								>
									{t("definition")}
								</ContextMenu.Item>
							)}
							{close && (
								<ContextMenu.Item
									closeOnClick
									disabled={status.saving}
									onClick={() => {
										if (status.dirty) setConfirmClose(true);
										else close(buffer.path);
									}}
								>
									{t("close", lastName(buffer.path))}
								</ContextMenu.Item>
							)}
						</ContextMenu.Popup>
					</ContextMenu.Positioner>
				</ContextMenu.Portal>
			</ContextMenu.Root>
			{status.conflict && (
				<div className={styles.notice}>
					<output>
						{t(status.conflict.revision === null ? (status.dirty ? "deleted" : "missing") : "changed")}
					</output>
					<Button
						density="compact"
						hierarchy="tertiary"
						disabled={status.saving}
						onClick={() => buffer.takeDisk(disk)}
					>
						{t("useDisk")}
					</Button>
					<Button
						density="compact"
						hierarchy="tertiary"
						disabled={status.saving}
						onClick={() => void buffer.save(disk)}
					>
						{t("keepEdits")}
					</Button>
				</div>
			)}
			{confirmClose && close && (
				<div className={styles.notice} role="alert">
					<span>{t("closeUnsaved")}</span>
					<Button
						density="compact"
						hierarchy="tertiary"
						disabled={status.saving}
						onClick={() => close(buffer.path)}
					>
						{t("discard")}
					</Button>
					<Button density="compact" hierarchy="tertiary" onClick={() => setConfirmClose(false)}>
						{t("cancel")}
					</Button>
				</div>
			)}
			{clipboardFailed && <ErrorLine text={t("clipboardFailed")} />}
			{status.failure && <ErrorLine text={t(status.failure)} />}
			{definitionNotice && <output className={styles.notice}>{t(definitionNotice)}</output>}
			{comparing && <div className={styles.notice}>{t(status.conflict ? "diskDiff" : "localDiff")}</div>}
			{markdownFallback && <output className={styles.notice}>{t("markdownFallback")}</output>}
		</div>
	);
}
