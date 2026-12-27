// Pure tests for workbench shortcuts when only some modules are available.
import assert from "node:assert/strict";
import { it } from "node:test";
import { plugin, type ThingId } from "@earendil-works/pi-roam/v1";
import { featureEntries } from "../features.ts";

it("shows existing modules or creation offers, not missing modules", () => {
	const board = plugin("forge.project").kindName("board");
	const git = plugin("forge.git").kindName("panel");
	const explorer = plugin("forge.explorer").kindName("panel");
	const thing = "existing" as ThingId;
	assert.deepEqual(featureEntries([{ kind: board, thing, name: "Sprint" }], [board, git]), [
		{ kind: "open", thing, name: "Sprint" },
		{ kind: "make", feature: git, name: "Git 管理" },
	]);
	assert.deepEqual(featureEntries([], []), []);
	assert.deepEqual(featureEntries([], [explorer]), [{ kind: "make", feature: explorer, name: "项目文件" }]);
});
