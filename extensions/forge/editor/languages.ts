// Built-in languages and the CodeMirror adapter for contributed tokenizers.

import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { markdown } from "@codemirror/lang-markdown";
import { StreamLanguage } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { lastName } from "@earendil-works/pi-roam/v1";
import type { EditorLanguage } from "./contract.web.ts";

/** Chooses a contributed language by suffix, falling back to the built-in parsers. */
export function languageFor(path: string, languages: readonly EditorLanguage[]): Extension {
	const name = lastName(path).toLowerCase();
	const dot = name.lastIndexOf(".");
	if (dot < 0) return [];
	const suffix = name.slice(dot + 1);
	const contributed = languages.find((language) => language.extensions.includes(suffix));
	if (contributed) return compile(contributed);
	switch (suffix) {
		case "js":
		case "mjs":
		case "cjs":
			return javascript();
		case "jsx":
			return javascript({ jsx: true });
		case "ts":
		case "mts":
		case "cts":
			return javascript({ typescript: true });
		case "tsx":
			return javascript({ jsx: true, typescript: true });
		case "css":
			return css();
		case "html":
		case "htm":
			return html();
		case "md":
		case "markdown":
			return markdown();
		default:
			return [];
	}
}

function compile(language: EditorLanguage): Extension {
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
