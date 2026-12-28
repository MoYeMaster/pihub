// Converts LSP ranges to UTF-16 offsets for CodeMirror and definition links to local project paths.

import {
	type CompletionItem,
	type CompletionList,
	type Definition,
	type DefinitionLink,
	type Diagnostic,
	DiagnosticSeverity,
	InsertReplaceEdit,
	LocationLink,
	type Position,
} from "vscode-languageserver-protocol";
import { inside, projectFile } from "./file-store.ts";
import { lspPathFromUri } from "./lsp-client.ts";

export function documentPosition(text: string, offset: number): Position {
	const before = text.slice(0, offset);
	return { line: before.split("\n").length - 1, character: before.length - before.lastIndexOf("\n") - 1 };
}

function offsetOf(lines: readonly number[], textLength: number, { line, character }: Position) {
	const start = lines[line];
	return start === undefined ? textLength : Math.min(start + character, (lines[line + 1] ?? textLength + 1) - 1);
}

function lineStarts(text: string): number[] {
	const lines = [0];
	for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) lines.push(i + 1);
	return lines;
}

export function completionsFor(text: string, offset: number, result: CompletionList | CompletionItem[] | null) {
	const lines = lineStarts(text);
	const word = text.slice(0, offset).match(/[\p{ID_Continue}$]*$/u)?.[0] ?? "";
	// CompletionList and a bare list are both distinct wire replies defined by LSP.
	const items = result === null ? [] : Array.isArray(result) ? result : result.items;
	return items
		.filter((item) => item.insertTextFormat !== 2)
		.slice(0, 100)
		.map((item) => {
			const edit = item.textEdit;
			const range = edit === undefined ? undefined : InsertReplaceEdit.is(edit) ? edit.insert : edit.range;
			return {
				label: item.label,
				insert: edit?.newText ?? item.insertText ?? item.label,
				...(item.detail === undefined ? {} : { detail: item.detail }),
				from: range === undefined ? offset - word.length : offsetOf(lines, text.length, range.start),
				to: range === undefined ? offset : offsetOf(lines, text.length, range.end),
			};
		});
}

export function diagnosticsFor(text: string, values: readonly Diagnostic[]) {
	const lines = lineStarts(text);
	return values.slice(0, 500).map(({ message, range, severity }) => ({
		message,
		from: offsetOf(lines, text.length, range.start),
		to: offsetOf(lines, text.length, range.end),
		severity:
			severity === DiagnosticSeverity.Error
				? ("error" as const)
				: severity === DiagnosticSeverity.Warning
					? ("warning" as const)
					: severity === DiagnosticSeverity.Hint
						? ("hint" as const)
						: ("info" as const),
	}));
}

export async function definitionsFor(root: string, result: Definition | DefinitionLink[] | null) {
	const locations = result === null ? [] : Array.isArray(result) ? result : [result];
	const targets: { path: string; line: number; column: number }[] = [];
	for (const item of locations.slice(0, 20)) {
		const link = LocationLink.is(item);
		const name = lspPathFromUri(link ? item.targetUri : item.uri);
		if (!name || !inside(root, name)) continue;
		try {
			const path = await projectFile(root, name);
			const { start } = link ? item.targetSelectionRange : item.range;
			targets.push({ path, line: start.line + 1, column: start.character + 1 });
		} catch {
			// A definition outside the project (including a symlink) is not a target the editor serves.
		}
	}
	return targets;
}
