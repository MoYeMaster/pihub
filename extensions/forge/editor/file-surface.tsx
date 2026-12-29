// The active file's editing surface, diff and external-change choices.

import { EditorView } from "@codemirror/view";
import { Button } from "@earendil-works/elanor-react";
import { lastName } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useCommand, useMessages, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EditorLanguages } from "./contract.web.ts";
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
		if (scroll.current?.doc === state.doc) mounted.view.dispatch({ effects: scroll.current.snapshot });
		return () => {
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
		const mod = /^(Mac|iPhone|iPad|iPod)/.test(navigator.platform) ? event.metaKey : event.ctrlKey;
		if (!mod) return;
		const offset = buffer.view?.posAtCoords({ x: event.clientX, y: event.clientY });
		if (offset === undefined || offset === null) return;
		event.preventDefault();
		void definition(offset);
	});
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
			{visual ? (
				active && <MarkdownSurface buffer={buffer} onFallback={fallBackToSource} />
			) : (
				<div ref={parent} className={styles.code} data-forge-editor={buffer.path} />
			)}
			<div className={styles.actions}>
				{markdown && (
					<Button
						density="compact"
						hierarchy="tertiary"
						disabled={comparing}
						onClick={() => {
							setMarkdownFallback(false);
							setMarkdownMode(visual ? "source" : "visual");
						}}
					>
						{t(visual ? "sourceMode" : "visualMode")}
					</Button>
				)}
				<Button
					density="compact"
					hierarchy="tertiary"
					disabled={comparing || !status.undoable}
					onClick={() => {
						buffer.undo();
						buffer.view?.focus();
					}}
				>
					{t("undo")}
				</Button>
				<Button
					density="compact"
					hierarchy="tertiary"
					disabled={comparing || !status.redoable}
					onClick={() => {
						buffer.redo();
						buffer.view?.focus();
					}}
				>
					{t("redo")}
				</Button>
				<Button density="compact" hierarchy="tertiary" disabled={!canDiff} onClick={() => showDiff(!comparing)}>
					{t(comparing ? "edit" : "diff")}
				</Button>
				{canDefine && !visual && (
					<Button density="compact" hierarchy="tertiary" disabled={comparing} onClick={() => void definition()}>
						{t("definition")}
					</Button>
				)}
				{close && (
					<Button
						density="compact"
						hierarchy="tertiary"
						disabled={status.saving}
						onClick={() => {
							if (status.dirty) setConfirmClose(true);
							else close(buffer.path);
						}}
					>
						{t("close", lastName(buffer.path))}
					</Button>
				)}
			</div>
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
			{status.failure && <ErrorLine text={t(status.failure)} />}
			{definitionNotice && <output className={styles.notice}>{t(definitionNotice)}</output>}
			{comparing && <div className={styles.notice}>{t(status.conflict ? "diskDiff" : "localDiff")}</div>}
			{markdownFallback && <output className={styles.notice}>{t("markdownFallback")}</output>}
		</div>
	);
}
