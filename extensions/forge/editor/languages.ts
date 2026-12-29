// Builds contributed language descriptions against the editor's own CodeMirror instance.

import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { yaml } from "@codemirror/lang-yaml";
import { StreamLanguage } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { lastName } from "@earendil-works/pi-roam/v1";
import type { EditorLanguage, EditorParser } from "./contract.web.ts";

const parsers: Record<EditorParser, () => Extension> = {
	css,
	html,
	javascript,
	jsx: () => javascript({ jsx: true }),
	json,
	typescript: () => javascript({ typescript: true }),
	tsx: () => javascript({ jsx: true, typescript: true }),
	yaml,
};

/** Chooses the first contributed language for the suffix; Markdown is available without a contribution. */
export function languageFor(path: string, languages: readonly EditorLanguage[]): Extension {
	const name = lastName(path).toLowerCase();
	const dot = name.lastIndexOf(".");
	if (dot < 0) return [];
	const suffix = name.slice(dot + 1);
	const contributed = languages.find((language) => language.extensions.includes(suffix));
	if (contributed) return contributed.kind === "parser" ? parsers[contributed.parser]() : compile(contributed);
	return suffix === "md" || suffix === "markdown" ? markdown() : [];
}

function compile(language: Extract<EditorLanguage, { kind: "stream" }>): Extension {
	const states = new Map(
		Object.entries(language.states).map(([name, rules]) => [
			name,
			rules.map((rule) => ({
				...rule,
				// Match at the current position without searching or mutating a contributed expression.
				match: new RegExp(rule.match.source, `${rule.match.flags.replace(/[gy]/g, "")}y`),
			})),
		]),
	);
	return StreamLanguage.define({
		startState: () => ({ name: language.start }),
		token(stream, state) {
			for (const rule of states.get(state.name) ?? []) {
				rule.match.lastIndex = stream.pos;
				const match = rule.match.exec(stream.string);
				if (!match?.[0]) continue;
				stream.pos += match[0].length;
				if (rule.next !== undefined) state.name = rule.next;
				return rule.token ?? null;
			}
			stream.next();
			return null;
		},
	});
}
