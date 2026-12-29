// Lifecycle for dialogue metadata and per-file queries; stale responses never update a new target.
import { withAbortSignal, type Context } from "@earendil-works/pi-roam/v1";
import { useEffect, useMemo, useState } from "react";
import type { Input } from "./contract.ts";

export type DialogueReply<T> = { kind: "missing" } | ({ kind: "ready" } & T);
export type DialogueState<T> = DialogueReply<T> | { kind: "loading" } | { kind: "failed"; error: string };
export type DialogueRead = <T>(input: Input, signal: AbortSignal) => Promise<DialogueState<T>>;
export type DialogueAction = <T>(call: (ctx: Context) => Promise<T>) => Promise<{ kind: "done"; value: T } | { kind: "failed"; error: string }>;

/** Adapts a Pi action to a cancellable JSON dialogue query. */
export async function readDialogue<T>(query: (input: Input, ctx: Context) => Promise<string>, action: DialogueAction,
	input: Input, signal: AbortSignal): Promise<DialogueState<T>> {
	const deadline = AbortSignal.timeout(22_000);
	const result = await action(async (ctx) => JSON.parse(await query(input, withAbortSignal(AbortSignal.any([signal, deadline]), ctx))) as DialogueReply<T>);
	if (deadline.aborted) return { kind: "failed", error: "读取差异超时，请重试。" };
	return result.kind === "done" ? result.value : result;
}

/** Loads one manifest or patch, and cancels the request on collapse, target change or unmount. */
export function useDialogueQuery<T>(read: DialogueRead | undefined, op: string, record: string, path: string, revision: number) {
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
	return { state, reload: () => setRetry((value) => value + 1) };
}
