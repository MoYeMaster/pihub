// Chooses the editor's native JSON parser and adds highlighting for JSON with Comments.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { EditorLanguages, editorLanguage } from "../../forge/editor/contract.web.ts";

export default defineFacet((_host, self) => {
	self.contribute(EditorLanguages, [
		{ kind: "parser", parser: "json", extensions: ["json"] },
		editorLanguage({
			kind: "stream",
			extensions: ["jsonc"],
			start: "root",
			states: {
				root: [
					{ match: /\s+/ },
					{ match: /\/\/.*/, token: "comment" },
					{ match: /\/\*/, token: "comment", next: "comment" },
					{ match: /"(?:\\.|[^"\\])*"(?=\s*:)/, token: "propertyName" },
					{ match: /"(?:\\.|[^"\\])*"?/, token: "string" },
					{ match: /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/, token: "number" },
					{ match: /(?:true|false)\b/, token: "bool" },
					{ match: /null\b/, token: "atom" },
					{ match: /[{}[\],:]/, token: "punctuation" },
				],
				comment: [
					{ match: /\*\//, token: "comment", next: "root" },
					{ match: /[^*]+|\*/, token: "comment" },
				],
			},
		}),
	]);
});
