// Checks parser registration against the editor's own CodeMirror state without a browser.

import assert from "node:assert/strict";
import { it } from "node:test";
import { syntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { languageFor } from "../languages.ts";

it("loads the native JSON parser only when its suffix is contributed", () => {
	const doc = '{"name": "pi"}';
	const language = languageFor("config.JSON", [{ kind: "parser", parser: "json", extensions: ["json"] }]);
	assert.equal(
		syntaxTree(EditorState.create({ doc, extensions: language })).toString(),
		'JsonText(Object("{",Property(PropertyName,":",String),"}"))',
	);
	assert.equal(syntaxTree(EditorState.create({ doc, extensions: languageFor("config.JSON", []) })).length, 0);
});
