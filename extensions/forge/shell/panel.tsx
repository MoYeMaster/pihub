import { idOf, type WorkspaceId, type KindName, type ThingId } from "@earendil-works/pi-roam/v1";
import {
	useAction,
	useLinks,
	useWorkspace,
	useManagedThings,
	useThing,
	ErrorLine,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { BoardKind } from "./project-contract.ts";
import { Kind as Git } from "./git-contract.ts";
import { Scope } from "./meter.tsx";
import { featureEntries } from "./features.ts";
type At = { workspace: WorkspaceId; thing: ThingId; kind: KindName; name: string };
function BoardSummary({ workspace, thing, kind, name }: At) {
	const h = useThing(BoardKind, workspace, idOf(BoardKind, { thing, kind }), ["board"] as const);
	const links = useLinks();
	if (h.kind !== "ready") return <small>{name} · 暂无数据</small>;
	const list = h.held.data.board.tasks,
		done = list.filter((t) => t.stage === 2).length;
	return (
		<article>
			<a href={links.href({ kind: "thing", workspace, thing })}>{name}</a>　{done} / {list.length}{" "}
			<progress max={list.length || 1} value={done} />
			{list
				.filter((t) => t.stage !== 2)
				.sort((a, b) => b.priority - a.priority)
				.slice(0, 5)
				.map((t) => (
					<p key={t.id}>
						{t.stage ? "进行中" : "待办"} · {t.title}
					</p>
				))}
		</article>
	);
}
function Repo({ workspace, thing, kind, name }: At) {
	const h = useThing(Git, workspace, idOf(Git, { thing, kind }), [] as const);
	const held = h.kind === "ready" ? h.held : undefined;
	const action = useAction(held);
	const [summary, set] = useState("");
	return (
		<article>
			<button
				disabled={action.pending || !held?.can.read}
				onClick={async () => {
					const read = held?.can.read;
					if (!read) return;
					const r = await action.run((ctx) => read.query({ op: "status", path: "", version: "", text: "" }, ctx));
					if (r.kind === "done") {
						const data = JSON.parse(r.value);
						set(
							data.empty
								? "未初始化"
								: (data.branch || data.head.slice(0, 8)) +
										" · " +
										data.files.length +
										" 个变更 · " +
										data.branches.length +
										" 个分支",
						);
					}
				}}
			>
				刷新 {name}
			</button>{" "}
			{held?.can.read && summary}
			<ErrorLine text={action.error} />
		</article>
	);
}
export function Panel({ workspace }: { workspace: WorkspaceId }) {
	const links = useLinks(),
		ws = useWorkspace(workspace, ["children", "info", "makes"] as const);
	const held = ws.kind === "ready" ? ws.held : undefined;
	const items = useManagedThings(workspace, { from: "here" });
	const things = items.kind === "ready" ? items.rows.filter((t) => !t.hidden && t.letIn && t.available) : [];
	const make = held?.can.make;
	const action = useAction(held);
	const sessions = held?.data.children.rows.filter((s) => s.kind === "pi.sessions.session") || [];
	return (
		<>
			<header>
				<strong>{held?.data.info.present ? held.data.info.name : "项目"} · 工作台</strong>
			</header>
			<nav>
				{featureEntries(things, make && items.kind === "ready" ? held.data.makes : []).map((entry) => {
					if (entry.kind === "open") return (
						<button key={entry.thing} onClick={() => links.open({ kind: "thing", workspace, thing: entry.thing })}>
							{entry.name}
						</button>
					);
					return make ? (
						<button
							key={entry.feature}
							disabled={action.pending}
							onClick={() => action.run((ctx) => make.makeThing({ kind: entry.feature, name: entry.name, input: {} }, ctx))}
						>
							＋ {entry.name}
						</button>
					) : null;
				})}
			</nav>
			<ErrorLine text={action.error} />
			{things
				.filter((t) => t.kind === BoardKind.name)
				.map((t) => (
					<BoardSummary key={t.thing} workspace={workspace} thing={t.thing} kind={t.kind} name={t.name} />
				))}
			{things
				.filter((t) => t.kind === Git.name)
				.map((t) => (
					<Repo key={t.thing} workspace={workspace} thing={t.thing} kind={t.kind} name={t.name} />
				))}
			<article>
				<strong>项目会话 · {sessions.length}</strong>
				<nav>
					{sessions.slice(0, 12).map((s) => (
						<button key={s.workspace} onClick={() => links.open({ kind: "workspace", workspace: s.workspace })}>
							{s.name}
						</button>
					))}
				</nav>
			</article>
			<article>
				<strong>用量概览</strong>
				<Scope workspace={workspace} compact />
			</article>
		</>
	);
}
