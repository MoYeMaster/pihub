// Contribute GDScript token rules without loading a second copy of CodeMirror.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { EditorLanguages, editorLanguage } from "../../forge/editor/contract.web.ts";

export default defineFacet((_host, self) => {
	self.contribute(EditorLanguages, [
		editorLanguage({
			kind: "stream",
			extensions: ["gd"],
			start: "root",
			states: {
				root: [
					{ match: /\s+/ },
					{ match: /#.*/, token: "comment" },
					{ match: /[r&^]?"""/, token: "string", next: "tripleDouble" },
					{ match: /[r&^]?'''/, token: "string", next: "tripleSingle" },
					{ match: /[r&^]?"(?:\\.|[^"\\])*"?/, token: "string" },
					{ match: /[r&^]?'(?:\\.|[^'\\])*'?/, token: "string" },
					{ match: /@[\p{ID_Start}_][\p{ID_Continue}_]*/u, token: "meta" },
					{ match: /[%$][\p{ID_Start}_][\p{ID_Continue}_]*/u, token: "atom" },
					{ match: /(?:true|false)(?!\p{ID_Continue})/u, token: "bool" },
					{ match: /(?:null|INF|NAN|PI|TAU)(?!\p{ID_Continue})/u, token: "atom" },
					{
						match: /(?:class|class_name|const|enum|func|signal|var)(?!\p{ID_Continue})/u,
						token: "definitionKeyword",
					},
					{
						match: /(?:and|as|assert|await|break|breakpoint|continue|elif|else|extends|for|if|in|is|match|not|or|pass|preload|return|self|static|super|void|when|while|yield)(?!\p{ID_Continue})/u,
						token: "keyword",
					},
					{
						match: /(?:bool|float|int|String|Array|Dictionary|Callable|Signal|Variant|StringName|NodePath|RID|Color|Quaternion|Plane|Basis|Projection|AABB|Vector[234]i?|Rect2i?|Transform[23]D|Packed(?:Byte|Int32|Int64|Float32|Float64|String|Vector[234]|Color)Array)(?!\p{ID_Continue})/u,
						token: "typeName",
					},
					{
						match: /(?:0x[\da-fA-F_]+|0b[01_]+|(?:\d[\d_]*(?:\.[\d_]+)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?)/,
						token: "number",
					},
					{ match: /[\p{ID_Start}_][\p{ID_Continue}_]*/u, token: "variableName" },
					{ match: /(?:->|\*\*=?|<<=?|>>=?|&&|\|\||:=|[-+*/%&|^~<>!=]=?)/, token: "operator" },
					{ match: /[(){}[\].,:;]/, token: "punctuation" },
				],
				tripleDouble: [
					{ match: /"""/, token: "string", next: "root" },
					{ match: /(?:\\.|[^"\\])+|./, token: "string" },
				],
				tripleSingle: [
					{ match: /'''/, token: "string", next: "root" },
					{ match: /(?:\\.|[^'\\])+|./, token: "string" },
				],
			},
		}),
	]);
});
