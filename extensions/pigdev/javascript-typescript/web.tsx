// Registers file suffixes for the editor's native parsers.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { EditorLanguages } from "../../forge/editor/contract.web.ts";

export default defineFacet((_host, self) => {
	self.contribute(EditorLanguages, [
		{ kind: "parser", parser: "javascript", extensions: ["js", "mjs", "cjs"] },
		{ kind: "parser", parser: "jsx", extensions: ["jsx"] },
		{ kind: "parser", parser: "typescript", extensions: ["ts", "mts", "cts"] },
		{ kind: "parser", parser: "tsx", extensions: ["tsx"] },
	]);
});
