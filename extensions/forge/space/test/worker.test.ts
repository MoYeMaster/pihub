import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, TEST_PLACES, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

it("real session worker can create, add, list and change tasks", async () => {
	const server = await testServer(
		{ plugins: [TEST_PLACES, TEST_MODEL_PROVIDER, fileURLToPath(new URL("../", import.meta.url))] },
		ctx,
	);
	try {
		await owner(server, ctx);
		const h = await testHarness(server, { plugins: [fileURLToPath(new URL("../", import.meta.url))] }, ctx);
		try {
			const code = `
    const {board}=await tools.forge__space__board__make({name:"Board"});
    await tools.forge__space__board__add({board,title:"abc",stage:0,priority:3});
    const {tasks}=await tools.forge__space__board__list({board});
    await tools.forge__space__board__change({board,...tasks[0],stage:2,details:"# Plan"});
    const {canvas}=await tools.forge__space__canvas__make({name:"Canvas"});
    await tools.forge__space__canvas__note({canvas,x:10,y:40,body:"## Section"});
    const {nodes}=await tools.forge__space__canvas__list({canvas});
    await tools.forge__space__canvas__organize({canvas,nodes:[{...nodes[0],revision:2,x:100}]});
    nodes[0]=(await tools.forge__space__canvas__list({canvas})).nodes[0];
    return {nodes,...await tools.forge__space__board__list({board})};
   `;
			h.respond([
				fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxText("ok")]),
			]);
			assert.equal((await h.ask("go", ctx)).status, "done");
			const result = h
				.results()
				.filter((r) => r.tool === "codemode")
				.at(-1)!;
			assert.ok(!result.isError, result.text);
			const data = JSON.parse(result.text.slice(result.text.indexOf("{")));
			assert.equal(data.nodes[0].body, "## Section");
			assert.equal(data.nodes[0].x, 100);
			assert.deepEqual(data.tasks, [{ id: 1, revision: 2, details: "# Plan", title: "abc", stage: 2, priority: 3 }]);
		} finally {
			await h.close(ctx);
		}
	} finally {
		await server.close(ctx);
	}
});
