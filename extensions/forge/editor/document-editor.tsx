// Adapts the shared Crepe view to Roam documents without using the file buffer or file RPCs.

import { diff } from "@codemirror/merge";
import { ChangeSet } from "@codemirror/state";
import { Button } from "@earendil-works/elanor-react";
import { ErrorLine, TextEditor, useErrorText, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { DocumentMarkdownEditorProps } from "@earendil-works/pi-roam/v1/web/markdown-documents";
import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import styles from "./editor.module.css";
import { type MarkdownBinding, VisualMarkdown } from "./markdown-surface.tsx";
import { messages } from "./messages.ts";

/** Draws the live document in Crepe, with the native collaborative source editor as a fallback. */
export function DocumentEditor({ text, label, className }: DocumentMarkdownEditorProps) {
	const { session } = text;
	const { t } = useMessages(messages);
	const errorText = useErrorText();
	const [mode, setMode] = useState<"visual" | "source" | "fallback">("visual");
	const [refusal, setRefusal] = useState<{ error: unknown }>();
	const fallback = useCallback(() => setMode("fallback"), []);
	const binding = useMemo<MarkdownBinding>(
		() => ({
			label,
			read: () => session.text,
			subscribe: (listener) => session.follow(() => listener(session.text)),
			edit: (expected, markdown) => {
				if (expected !== session.text) return;
				// Send only changed spans, so collaborators' edits and comment anchors keep their character identities.
				const changes = diff(expected.toString(), markdown, { scanLimit: 500, timeout: 25 }).map(
					({ fromA, toA, fromB, toB }) => ({ from: fromA, to: toA, insert: markdown.slice(fromB, toB) }),
				);
				if (changes.length) {
					setRefusal(undefined);
					session.edit(ChangeSet.of(changes, expected.length));
				}
			},
		}),
		[label, session],
	);
	useLayoutEffect(() => {
		if (mode !== "visual") return;
		session.listen({ changes: () => {}, cursors: () => {}, refused: (error) => setRefusal({ error }) });
		return () => session.listen(undefined);
	}, [mode, session]);
	return (
		<div className={className} data-forge-document-editor="">
			<div className={styles.documentEditor}>
				<div className={styles.documentTools}>
					<Button
						density="compact"
						hierarchy="tertiary"
						onClick={() => setMode(mode === "visual" ? "source" : "visual")}
					>
						{t(mode === "visual" ? "sourceMode" : "visualMode")}
					</Button>
				</div>
				{mode === "visual" ? (
					<VisualMarkdown binding={binding} onFallback={fallback} />
				) : (
					<TextEditor className={styles.documentSource} label={label} language="markdown" text={text} />
				)}
				{mode === "fallback" && <output className={styles.notice}>{t("markdownFallback")}</output>}
				{refusal && <ErrorLine text={errorText(refusal.error)} />}
			</div>
		</div>
	);
}
