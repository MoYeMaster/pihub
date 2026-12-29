// Registers file suffixes for the editor's native parsers.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { EditorLanguages } from "../../forge/editor/contract.web.ts";

export default defineFacet((_host, self) => {
	self.contribute(EditorLanguages, [
		{ kind: "parser", parser: "html", extensions: ["html", "htm"] },
		{ kind: "parser", parser: "css", extensions: ["css"] },
	]);
});
