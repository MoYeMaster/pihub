import { sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { type PaneConversation, usePaneConversations } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useRef, useState } from "react";
import { readHistory } from "./history.ts";
import type { Row } from "./records.ts";

const NO_CONVERSATIONS: readonly PaneConversation[] = [];
export type Report = { name: string; rows: Row[]; problem?: string };
export function Reader({ id, report }: { id: WorkspaceId; report: (reports: Report[]) => void }) {
	const hold = usePaneConversations(sessionOf(id));
	const [results, set] = useState<Record<string, Report>>({});
	const cb = useRef(report);
	cb.current = report;
	const list = hold.kind === "ready" ? hold.conversations : NO_CONVERSATIONS;
	useEffect(() => {
		if (hold.kind === "failed" || hold.kind === "unavailable")
			cb.current([{ name: "会话", rows: [], problem: "会话不可访问" }]);
		else if (list.length && list.every((c) => results[c.conversation]))
			cb.current(list.map((c) => results[c.conversation]));
	}, [hold.kind, results, list]);
	const next = list.find((c) => !results[c.conversation]);
	useEffect(() => {
		const t = setTimeout(() => cb.current([{ name: "会话", rows: [], problem: "读取超时" }]), 45000);
		return () => clearTimeout(t);
	}, []);
	return next ? (
		<Read
			key={next.conversation}
			id={id}
			conversation={next}
			done={(r) => set((old) => ({ ...old, [next.conversation]: r }))}
		/>
	) : null;
}
function Read({
	id,
	conversation,
	done,
}: {
	id: WorkspaceId;
	conversation: PaneConversation;
	done: (r: Report) => void;
}) {
	const h = useHeld(
		AgentConversation,
		{ session: sessionOf(id), conversation: conversation.conversation },
		[] as const,
	);
	const held = h.kind === "ready" ? h.held : undefined;
	const read = held?.can.read;
	const action = useAction(held);
	const name = conversation.kind === "main" ? "主对话" : conversation.name;
	useEffect(() => {
		if (h.kind === "loading") return;
		if (!read) {
			done({ name, rows: [], problem: "无权读取" });
			return;
		}
		let live = true;
		void action
			.run(async (ctx) => ({
				name,
				rows: await readHistory(
					(query) => read.entries(query, ctx),
					() => live,
				),
			}))
			.then((r) => {
				if (live)
					done(
						r.kind === "done" ? r.value : { name, rows: [], problem: r.kind === "failed" ? r.error : "正在占用" },
					);
			});
		return () => {
			live = false;
		};
	}, [h.kind, read, name, action.run, done]);
	return null;
}
