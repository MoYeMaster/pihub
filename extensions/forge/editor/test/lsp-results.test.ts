// Checks completion conversion without an LSP process.

import assert from "node:assert/strict";
import { it } from "node:test";
import { completionsFor } from "../lsp-results.ts";

it("inserts defaults from numbered snippets without inserting the snippet notation", () => {
	assert.deepEqual(
		completionsFor("<in", 3, [
			{ label: "unsupported", insertText: `\${1|one,two|}`, insertTextFormat: 2 },
			{ label: "input", insertText: `input id="\${1:name}" aria-labelledby="$1">$0`, insertTextFormat: 2 },
			{ label: "$schema", insertText: String.raw`\$schema: { "type": "string" \}`, insertTextFormat: 2 },
			{ label: "ins", insertText: "ins>" },
		]),
		[
			{ label: "input", insert: 'input id="name" aria-labelledby="name">', from: 1, to: 3 },
			{ label: "$schema", insert: '$schema: { "type": "string" }', from: 1, to: 3 },
			{ label: "ins", insert: "ins>", from: 1, to: 3 },
		],
	);
});
