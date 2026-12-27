import { idOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { BoardKind, type ItemId } from "@earendil-works/pi-roam/v1/canvas";
import {
	ErrorLine,
	useAction,
	useLinks,
	useManagedThings,
	useThing,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { Canvas } from "./canvas.ts";
import type { Task } from "./contract.ts";

export function Links({ workspace, task, set }: { workspace: WorkspaceId; task: Task; set?: (v: Task) => void }) {
	const links = useLinks();
	const ws = useWorkspace(workspace, ["children"] as const);
	const sessions =
		ws.kind === "ready" ? ws.held.data.children.rows.filter((row) => row.kind === "pi.sessions.session") : [];
	const managed = useManagedThings(workspace, { kind: BoardKind, from: "here" });
	const boards =
		managed.kind === "ready"
			? managed.rows.map((row) => ({
					...row,
					path: links.href({ kind: "thing", workspace, thing: row.thing }).split("?")[0],
				}))
			: [];
	const resources = useManagedThings(workspace, { kind: Canvas, from: "here" });
	const surfaces =
		resources.kind === "ready"
			? resources.rows.map((row) => ({
					...row,
					path: links.href({ kind: "thing", workspace, thing: row.thing }).split("?")[0],
				}))
			: [];
	const target = surfaces.find((s) => s.path === task.canvas);
	const surface = useThing(Canvas, workspace, target ? idOf(Canvas, target) : undefined, [] as const);
	const surfaceHeld = surface.kind === "ready" ? surface.held : undefined;
	const put = surfaceHeld?.can.write;
	const write = useAction(surfaceHeld);
	const selected = boards.find((b) => b.path === task.canvas);
	const board = useThing(BoardKind, workspace, selected ? idOf(BoardKind, selected) : undefined, [] as const);
	const held = board.kind === "ready" ? board.held : undefined;
	const draw = held?.can.draw;
	const action = useAction(held);
	const [sent, mark] = useState(false);
	if (set)
		return (
			<>
				<select
					aria-label="项目会话"
					value={task.session || ""}
					onChange={(e) => set({ ...task, session: e.target.value })}
				>
					<option value="">选择项目会话</option>
					{sessions.map((s) => (
						<option
							key={s.workspace}
							value={links.href({ kind: "workspace", workspace: s.workspace }).split("?")[0]}
						>
							{s.name}
						</option>
					))}
				</select>
				<select
					aria-label="项目白板"
					value={task.canvas || ""}
					onChange={(e) => set({ ...task, canvas: e.target.value })}
				>
					<option value="">选择项目白板</option>
					{[...boards, ...surfaces].map((b) => (
						<option key={b.thing} value={b.path}>
							{b.name}
						</option>
					))}
				</select>
			</>
		);
	if (target && put)
		return (
			<>
				<button
					type="button"
					disabled={sent || write.pending}
					onClick={async () => {
						const result = await write.run((ctx) =>
							put.put(
								{
									id: crypto.randomUUID(),
									revision: 1,
									x: ((task.id - 1) % 3) * 350,
									y: Math.floor((task.id - 1) / 3) * 260,
									body: `### ${task.title}\n\n${task.details || ""}`.slice(0, 32768),
									kind: "文本",
									machine: "",
									points: [],
								},
								ctx,
							),
						);
						if (result.kind === "done") mark(true);
					}}
				>
					{sent ? "已贴到画布" : "将任务贴到资源画布"}
				</button>
				<ErrorLine text={write.error} />
			</>
		);
	if (!draw || !selected) return null;
	return (
		<>
			<button
				type="button"
				disabled={sent || action.pending}
				onClick={async () => {
					const text = task.title + (task.details ? `\n${task.details}` : "");
					const result = await action.run((ctx) =>
						draw.add(
							{
								items: [
									{
										id: crypto.randomUUID() as ItemId,
										x: ((task.id - 1) % 3) * 360,
										y: Math.floor((task.id - 1) / 3) * 260,
										w: 320,
										h: 220,
										rotation: 0,
										style: { color: "ink", stroke: "thin", fill: "none" },
										body: { kind: "text", size: 16, text: text.slice(0, 600) },
									},
								],
							},
							ctx,
						),
					);
					if (result.kind === "done") mark(true);
				}}
			>
				{sent ? "已贴到白板" : "将任务摘要贴到白板（前 600 字）"}
			</button>
			<ErrorLine text={action.error} />
		</>
	);
}
