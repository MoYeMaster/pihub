// Connects the native text preview slot to CodeMirror without changing the file browser's own access rules.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, command, componentOf, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { TextFileEditor, type TextFileEditorProps, TextFileSaveTarget } from "@earendil-works/pi-roam/v1/web/files";
import { DocumentMarkdownEditor } from "@earendil-works/pi-roam/v1/web/markdown-documents";
import { useContext, useEffect, useMemo, useState } from "react";
import { EditorFiles } from "./contract.ts";
import { EditorLanguages } from "./contract.web.ts";
import { DocumentEditor } from "./document-editor.tsx";
import { ForgeEditor } from "./editor.tsx";
import type { EditorClient } from "./editor-client.ts";
import { GoToEditorDefinition, SaveEditorFile } from "./editor-commands.ts";
import { messages } from "./messages.ts";

export default defineFacet((host, self) => {
	host.serve(EditorLanguages, { compose: (table) => Array.from(table).flatMap(({ value }) => value) });
	self.contribute(Components, [
		componentOf(TextFileEditor, OpenEditor),
		componentOf(DocumentMarkdownEditor, DocumentEditor),
	]);
	self.contribute(Translations, messages.translations);
	command(self, SaveEditorFile);
	command(self, GoToEditorDefinition);
});

function OpenEditor({ workspace, machine, path, line, fallback, onKeepMounted }: TextFileEditorProps) {
	const saveTarget = useContext(TextFileSaveTarget);
	const hold = useHeld(EditorFiles, { workspace, machine }, [] as const);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const plain = held?.plain;
	const { overlap } = useAction(held);
	const client = useMemo<EditorClient | undefined>(() => {
		if (plain === undefined) return undefined;
		return {
			read: (path) => result(overlap((ctx) => plain.read({ path }, ctx))),
			write: (path, text, revision) => result(overlap((ctx) => plain.write({ path, text, revision }, ctx))),
			diagnostics: (query) => result(overlap((ctx) => plain.diagnostics(query, ctx))),
			complete: async (query) => {
				const values = await result(overlap((ctx) => plain.complete(query, ctx)));
				const first = values[0];
				if (!first) return null;
				const { from, to } = first;
				return {
					from,
					to,
					options: values
						.filter((value) => value.from === from && value.to === to)
						.map((value) => ({
							label: value.label,
							insertText: value.insert,
							...(value.detail === undefined ? {} : { detail: value.detail }),
						})),
				};
			},
			hover: (query) => result(overlap((ctx) => plain.hover(query, ctx))),
			definition: async (query) => (await result(overlap((ctx) => plain.definition(query, ctx))))[0] ?? null,
		};
	}, [plain, overlap]);
	const [accepted, setAccepted] = useState<{ path: string; client: EditorClient }>();
	useEffect(() => {
		if (!client) return;
		let live = true;
		void client.read(path).then(
			(snapshot) => {
				if (live && snapshot.kind === "file") setAccepted({ path, client });
			},
			() => {},
		);
		return () => {
			live = false;
		};
	}, [client, path]);
	const editing = client !== undefined && accepted?.client === client && accepted.path === path;
	useEffect(() => {
		if (!editing || !onKeepMounted) return;
		onKeepMounted(true);
		return () => onKeepMounted(false);
	}, [editing, onKeepMounted]);
	if (!editing) return fallback;
	return (
		<div data-text-file-editor="" style={{ height: "100%", minHeight: 0 }}>
			<ForgeEditor
				client={client}
				embedded
				saveTarget={saveTarget}
				openRequest={{ id: line ?? 0, path, ...(line === undefined ? {} : { line }) }}
			/>
		</div>
	);
}

async function result<T>(request: Promise<{ kind: "done"; value: T } | { kind: "failed"; error: string }>): Promise<T> {
	const answer = await request;
	if (answer.kind === "done") return answer.value;
	throw Error(answer.error);
}
