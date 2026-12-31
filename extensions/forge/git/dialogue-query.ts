// Lifecycle for dialogue metadata and per-file queries; stale responses never update a new target.
import { withAbortSignal, type Context } from "@earendil-works/pi-roam/v1";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Input } from "./contract.ts";

export type DialogueReply<T> = { kind: "missing" } | ({ kind: "ready" } & T);
export type DialogueState<T> = DialogueReply<T> | { kind: "loading" } | { kind: "failed"; error: string };
export type DialogueRead = <T>(input: Input, signal: AbortSignal) => Promise<DialogueState<T>>;
export type DialogueAction = <T>(call: (ctx: Context) => Promise<T>) => Promise<{ kind: "done"; value: T } | { kind: "failed"; error: string }>;

/** Adapts a Pi action to a cancellable JSON dialogue query. */
export async function readDialogue<T>(query: (input: Input, ctx: Context) => Promise<string>, action: DialogueAction,
	input: Input, signal: AbortSignal): Promise<DialogueState<T>> {
	const deadline = AbortSignal.timeout(22_000);
	const bounded = AbortSignal.any([signal, deadline]);
	const cancelled = (): DialogueState<T> => ({ kind: "failed", error: deadline.aborted ? "读取差异超时，请重试。" : "读取差异已取消。" });
	if (bounded.aborted) return cancelled();
	const stopped = Promise.withResolvers<DialogueState<T>>();
	const stop = () => stopped.resolve(cancelled());
	bounded.addEventListener("abort", stop, { once: true });
	try {
		const pending = action(async (ctx) => {
			const value: unknown = JSON.parse(await query(input, withAbortSignal(bounded, ctx)));
			// The list predates the tagged manifest and patch replies. Normalize at the JSON boundary.
			if (input.op === "dialogue-list") {
				if (value && typeof value === "object" && "kind" in value && value.kind === "missing") return { kind: "missing" } as DialogueReply<T>;
				if (!value || typeof value !== "object" || !("results" in value) || !Array.isArray(value.results) || !("pending" in value) || !Array.isArray(value.pending)) throw Error("对话更改列表格式无效。");
				return { ...value, kind: "ready" } as DialogueReply<T>;
			}
			if (!value || typeof value !== "object" || !("kind" in value) || (value.kind !== "ready" && value.kind !== "missing")) throw Error("对话差异回复格式无效。");
			return value as DialogueReply<T>;
		}).then<DialogueState<T>>((result) => result.kind === "done" ? result.value : result);
		// A disconnected peer may not settle its action when cancelled; the page must still leave loading.
		return await Promise.race([pending, stopped.promise]);
	} finally { bounded.removeEventListener("abort", stop); }
}

/** Loads one manifest or patch, and cancels the request on collapse, target change or unmount. */
export function useDialogueQuery<T>(read: DialogueRead | undefined, op: string, record: string, path: string, revision: number | string) {
	const [retry, setRetry] = useState(0);
	const request = useMemo(() => ({ input: { op, path: record, text: path, version: "" }, revision, retry }), [op, record, path, revision, retry]);
	const [loaded, setLoaded] = useState<{ request: typeof request; read: DialogueRead; state: DialogueState<T> }>();
	useEffect(() => {
		if (!read) return;
		const controller = new AbortController();
		const settle = (state: DialogueState<T>) => {
			if (!controller.signal.aborted) setLoaded({ request, read, state });
		};
		void read<T>(request.input, controller.signal).then(settle, () => settle({ kind: "failed", error: "无法读取差异。" }));
		return () => controller.abort();
	}, [request, read]);
	const state: DialogueState<T> = loaded && loaded.request === request && loaded.read === read ? loaded.state : { kind: "loading" };
	// A list refresh may keep its last cards visible, but never those of a different record, file or Git resource.
	const previous = loaded && loaded.read === read && loaded.request.input.op === op && loaded.request.input.path === record && loaded.request.input.text === path && loaded.state.kind === "ready" ? loaded.state : undefined;
	const reload = useCallback(() => setRetry((value) => value + 1), []);
	return { state, previous, reload };
}
