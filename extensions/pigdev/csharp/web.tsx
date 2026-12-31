import { defineFacet } from "@earendil-works/pi-roam/v1";
import { EditorLanguages, editorLanguage } from "../../forge/editor/contract.web.ts";

export default defineFacet((_host, self) => {
	self.contribute(EditorLanguages, [
		editorLanguage({
			kind: "stream",
			extensions: ["cs"],
			start: "root",
			states: {
				root: [
					{ match: /\s+/ },
					{ match: /\/\/.*/, token: "comment" },
					{ match: /\/\*/, token: "comment", next: "block" },
					{ match: /#.*/, token: "meta" },
					{ match: /\$*"""/, token: "string", next: "raw" },
					{ match: /(?:\$?@|@\$)"/, token: "string", next: "verbatim" },
					{ match: /\$?"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?/, token: "string" },
					{ match: /(?:true|false)\b/, token: "bool" },
					{ match: /null\b/, token: "atom" },
					{ match: /(?:class|struct|interface|enum|record|namespace|delegate|event)\b/, token: "definitionKeyword" },
					{
						match:
							/(?:void|bool|byte|sbyte|short|ushort|int|uint|long|ulong|float|double|decimal|char|string|object|var|dynamic|nint|nuint)\b/,
						token: "typeName",
					},
					{
						match:
							/(?:abstract|as|async|await|base|break|case|catch|checked|const|continue|default|do|else|explicit|extern|finally|fixed|for|foreach|get|global|goto|if|implicit|in|init|internal|is|lock|nameof|new|operator|out|override|params|partial|private|protected|public|readonly|ref|required|return|sealed|set|sizeof|stackalloc|static|switch|this|throw|try|typeof|unchecked|unsafe|using|virtual|volatile|when|where|while|with|yield)\b/,
						token: "keyword",
					},
					{ match: /@?[_\p{ID_Start}][_\p{ID_Continue}]*/u, token: "variableName" },
					{ match: /(?:0x[\da-f_]+|0b[01_]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)[ulfdm]*/i, token: "number" },
					{ match: /[-+*/%&|^~<>!=?]/, token: "operator" },
					{ match: /[(){}[\].,:;]/, token: "punctuation" },
				],
				block: [
					{ match: /\*\//, token: "comment", next: "root" },
					{ match: /[^*]+|\*/, token: "comment" },
				],
				raw: [
					{ match: /"""/, token: "string", next: "root" },
					{ match: /[^"]+|"/, token: "string" },
				],
				verbatim: [
					{ match: /""|[^"]+/, token: "string" },
					{ match: /"/, token: "string", next: "root" },
				],
			},
		}),
	]);
});
