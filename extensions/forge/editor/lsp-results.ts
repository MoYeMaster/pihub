// Converts LSP ranges to UTF-16 offsets for CodeMirror and definition links to local project paths.

import {
	type CompletionItem,
	type CompletionList,
	type Definition,
	type DefinitionLink,
	type Diagnostic,
	DiagnosticSeverity,
	type Hover,
	InsertReplaceEdit,
	LocationLink,
	type Position,
} from "vscode-languageserver-protocol";
import { inside, projectFile } from "./file-store.ts";
import { lspPathFromUri } from "./lsp-client.ts";

/** Flattens the LSP hover wire union to bounded display text. */
export function hoverText(result: Hover | null): string | null {
	if (!result) return null;
	// The LSP wire format uses an untagged union for legacy marked strings.
	const entries = Array.isArray(result.contents) ? result.contents : [result.contents];
	const text = entries
		.map((entry) =>
			typeof entry === "string" ? entry : "language" in entry ? `\`\`\`\n${entry.value}\n\`\`\`` : entry.value,
		)
		.join("\n\n")
		.trim();
	return text.slice(0, 16000) || null;
}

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
	const completions: { label: string; insert: string; detail?: string; from: number; to: number }[] = [];
	for (const item of items) {
		const edit = item.textEdit;
		const range = edit === undefined ? undefined : InsertReplaceEdit.is(edit) ? edit.insert : edit.range;
		const template = edit?.newText ?? item.insertText ?? item.label;
		const insert = item.insertTextFormat === 2 ? snippetDefaults(template) : template;
		if (insert === undefined) continue;
		completions.push({
			label: item.label,
			insert,
			...(item.detail === undefined ? {} : { detail: item.detail }),
			from: range === undefined ? offset - word.length : offsetOf(lines, text.length, range.start),
			to: range === undefined ? offset : offsetOf(lines, text.length, range.end),
		});
		if (completions.length === 100) break;
	}
	return completions;
}

function snippetDefaults(template: string): string | undefined {
	// The editor inserts text, not a snippet session. Keep numbered placeholder defaults and their mirrors.
	const field = /\$(\d+)|\$\{(\d+)(?::((?:\\[\\$}]|[^\\$}])*))?\}/y;
	const defaults = new Map<string, string>();
	const chunks: (string | { index: string })[] = [];
	let start = 0;
	for (let cursor = 0; cursor < template.length; cursor++) {
		const char = template[cursor];
		const next = template[cursor + 1];
		if (char === "\\" && (next === "\\" || next === "$" || next === "}")) {
			chunks.push(template.slice(start, cursor), next);
			start = ++cursor + 1;
		} else if (char === "$") {
			field.lastIndex = cursor;
			const match = field.exec(template);
			if (!match) return undefined; // Variables, choices, or transforms need an actual snippet engine.
			const index = match[1] ?? match[2];
			if (match[3] !== undefined) defaults.set(index, match[3].replace(/\\([\\$}])/g, "$1"));
			chunks.push(template.slice(start, cursor), { index });
			start = field.lastIndex;
			cursor = start - 1;
		}
	}
	return (
		chunks.map((chunk) => (typeof chunk === "string" ? chunk : (defaults.get(chunk.index) ?? ""))).join("") +
		template.slice(start)
	);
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
