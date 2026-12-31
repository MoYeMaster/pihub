// Exercises the React request lifecycle with real mounts, file switches and a remount.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { type DialogueAction, type DialogueRead, type DialogueState, readDialogue, useDialogueQuery } from "../dialogue-query.ts";

function Patch({ read, file, record = "session:1:1", revision = 0 }: { read: DialogueRead; file: string; record?: string; revision?: number }) {
	const { state, previous, reload } = useDialogueQuery<{ output: string }>(read, "dialogue-patch", record, file, revision);
	return createElement("div", null,
		createElement("p", null, state.kind === "ready" ? state.output : state.kind === "failed" ? state.error : state.kind),
		createElement("span", { "data-previous": "" }, previous?.output),
		createElement("button", { onClick: reload, type: "button" }, "Retry"));
}

it("cancels a switched file, retries a failure, and reads again after remount", async (test) => {
	const dom = new JSDOM("<main></main>");
	const previous = Object.getOwnPropertyDescriptors(globalThis);
	Object.defineProperties(globalThis, {
		window: { configurable: true, value: dom.window },
		document: { configurable: true, value: dom.window.document },
		IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true },
	});
	const container = dom.window.document.querySelector("main")!;
	const root = createRoot(container);
	test.after(async () => {
		try { await act(() => root.unmount()); } finally {
			dom.window.close();
			for (const name of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"] as const) {
				if (previous[name]) Object.defineProperty(globalThis, name, previous[name]);
				else Reflect.deleteProperty(globalThis, name);
			}
		}
	});
	const reads: { record: string; file: string; signal: AbortSignal; resolve: (value: string) => void }[] = [];
	const read: DialogueRead = async <T>(input: Parameters<DialogueRead>[0], signal: AbortSignal) => {
		const pending = Promise.withResolvers<string>();
		reads.push({ record: input.path, file: input.text, signal, resolve: pending.resolve });
		return JSON.parse(await pending.promise) as DialogueState<T>;
	};
	await act(() => root.render(createElement(Patch, { read, file: "a.txt" })));
	await act(() => root.render(createElement(Patch, { read, file: "b.txt" })));
	assert.equal(reads[0]!.file, "a.txt");
	assert.ok(reads[0]!.signal.aborted);
	assert.equal(container.querySelector("p")?.textContent, "loading");
	await act(() => reads[0]!.resolve('{"kind":"ready","output":"old patch"}'));
	assert.equal(container.querySelector("p")?.textContent, "loading");
	await act(() => reads[1]!.resolve('{"kind":"failed","error":"Git timed out"}'));
	assert.equal(container.querySelector("p")?.textContent, "Git timed out");
	await act(() => container.querySelector("button")!.click());
	await act(() => reads[2]!.resolve('{"kind":"ready","output":"current patch"}'));
	assert.equal(container.querySelector("p")?.textContent, "current patch");
	await act(() => root.render(null));
	await act(() => root.render(createElement(Patch, { read, file: "b.txt" })));
	assert.equal(reads.length, 4);
	await act(() => reads[3]!.resolve('{"kind":"missing"}'));
	assert.equal(container.querySelector("p")?.textContent, "missing");

	const previousOutput = () => container.querySelector("[data-previous]")?.textContent;
	await act(() => root.render(createElement(Patch, { read, file: "b.txt", record: "session:2:1" })));
	assert.equal(reads[4]?.record, "session:2:1");
	await act(() => reads[4]!.resolve('{"kind":"ready","output":"child"}'));
	await act(() => root.render(createElement(Patch, { read, file: "b.txt", record: "session:2:1", revision: 1 })));
	assert.equal(previousOutput(), "child", "same conversation refresh retains the known result while loading");
	await act(() => root.render(createElement(Patch, { read, file: "b.txt", record: "session:1:1" })));
	assert.equal(reads[6]?.record, "session:1:1");
	assert.equal(previousOutput(), "", "parent cannot borrow the child's last result");
	assert.ok(reads[5]!.signal.aborted);
	await act(() => reads[5]!.resolve('{"kind":"ready","output":"late child"}'));
	assert.equal(container.querySelector("p")?.textContent, "loading");
	assert.equal(previousOutput(), "");
	await act(() => reads[6]!.resolve('{"kind":"ready","output":"parent"}'));
	assert.equal(container.querySelector("p")?.textContent, "parent");
});

const action: DialogueAction = async (call) => {
	try { return { kind: "done", value: await call(BACKGROUND_CONTEXT) }; }
	catch (error) { return { kind: "failed", error: String(error) }; }
};

it("settles a dialogue list, including an empty list, instead of treating it as untyped loading", async () => {
	const signal = new AbortController().signal;
	const input = { op: "dialogue-list", path: "session:2", text: "", version: "" };
	const query = async () => '{"results":[],"pending":[],"writable":true}';
	assert.deepEqual(await readDialogue(query, action, input, signal), { kind: "ready", results: [], pending: [], writable: true });
	assert.deepEqual(await readDialogue(async () => '{"kind":"missing"}', action, input, signal), { kind: "missing" });
	const failed = await readDialogue(async () => '{"unexpected":true}', action, input, signal);
	assert.equal(failed.kind, "failed");
});


it("cancellation settles the read even if a remote query never completes", async () => {
	const controller = new AbortController();
	const never = Promise.withResolvers<string>();
	const begun = readDialogue(() => never.promise, action, { op: "dialogue-list", path: "session:2", text: "", version: "" }, controller.signal);
	controller.abort();
	assert.deepEqual(await begun, { kind: "failed", error: "读取差异已取消。" });
	never.resolve('{"results":[],"pending":[]}');
});
