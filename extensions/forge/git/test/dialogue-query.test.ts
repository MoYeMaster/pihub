// Exercises the React request lifecycle with real mounts, file switches and a remount.
import assert from "node:assert/strict";
import { it } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { type DialogueRead, type DialogueState, useDialogueQuery } from "../dialogue-query.ts";

function Patch({ read, file }: { read: DialogueRead; file: string }) {
	const { state, reload } = useDialogueQuery<{ output: string }>(read, "dialogue-patch", "session:1:1", file, 0);
	return createElement("div", null,
		createElement("p", null, state.kind === "ready" ? state.output : state.kind === "failed" ? state.error : state.kind),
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
	const reads: { file: string; signal: AbortSignal; resolve: (value: string) => void }[] = [];
	const read: DialogueRead = async <T>(input: Parameters<DialogueRead>[0], signal: AbortSignal) => {
		const pending = Promise.withResolvers<string>();
		reads.push({ file: input.text, signal, resolve: pending.resolve });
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
});
