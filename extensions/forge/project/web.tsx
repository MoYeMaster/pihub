import { Button } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AddIcon, ErrorLine, type ThingViewProps, thingPage, useAction } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import css from "./board.module.css";
import { Canvas, CanvasView } from "./canvas.ts";
import { BoardKind, BoardView, type Task } from "./contract.ts";
import { Details } from "./details.tsx";
import { boardRows, legacy } from "./legacy.ts";
import { messages } from "./messages.ts";
import { Surface } from "./surface.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, Canvas, {
		title: messages.message("canvasTitle"),
		icon: AddIcon,
		views: [
			{
				id: CanvasView,
				title: messages.message("canvasTitle"),
				area: "main",
				component: Surface,
				read: ["scene"],
				keepMounted: true,
			},
		],
	});
	thingPage(self, BoardKind, {
		title: messages.message("kindTitle"),
		icon: AddIcon,
		views: [{ id: BoardView, title: messages.message("view"), area: "main", component: Screen, read: ["board"] }],
	});
	self.contribute(Translations, messages.translations);
});

const stages = ["待办", "进行中", "已完成"];
const priorities = ["无优先级", "低", "中", "高"];
function Screen({ held, workspace, thing }: ThingViewProps<typeof BoardKind, ["board"]>) {
	const { tasks } = held.data.board;
	const write = held.can.write;
	const action = useAction(held);
	const [editing, lock] = useState(false);
	const [expanded, expand] = useState<number>();
	const [importNote, report] = useState("");
	const [draft, setDraft] = useState("");
	const [priority, setPriority] = useState(0);
	const [edit, setEdit] = useState<Task>();
	const [remove, setRemove] = useState<Task>();
	const done = tasks.filter((t) => t.stage === 2).length;
	const change = async (task: Task) => {
		if (write && (await action.run((ctx) => write.change(task, ctx))).kind === "done") {
			setEdit(undefined);
			return true;
		}
		return false;
	};
	return (
		<section className={css.board} aria-label="项目看板">
			<header>
				<strong>任务进度</strong>{" "}
				{tasks.length ? `${done} / ${tasks.length} · ${Math.round((done * 100) / tasks.length)}%` : "暂无任务"}
				<progress max={tasks.length || 1} value={done} />
			</header>
			{write && (
				<form
					onSubmit={async (e) => {
						e.preventDefault();
						if (!draft.trim()) return;
						if (
							(await action.run((ctx) => write.add({ title: draft, priority, stage: 0 }, ctx))).kind === "done"
						) {
							setDraft("");
							setPriority(0);
						}
					}}
				>
					<input
						placeholder="添加任务"
						aria-label="任务标题"
						required
						maxLength={160}
						value={draft}
						disabled={action.pending}
						onChange={(e) => setDraft(e.target.value)}
					/>
					<select
						aria-label="新任务优先级"
						value={priority}
						disabled={action.pending}
						onChange={(e) => setPriority(Number(e.target.value))}
					>
						{priorities.map((p, i) => (
							<option key={p} value={i}>
								{p}
							</option>
						))}
					</select>
					<Button type="submit" disabled={!draft.trim() || action.pending}>
						添加
					</Button>
				</form>
			)}
			{write && (
				<details>
					<summary>导入 Forge 看板</summary>
					<input
						aria-label="导入看板"
						type="file"
						accept=".json"
						disabled={action.pending}
						onChange={async (e) => {
							const f = e.target.files?.[0];
							e.target.value = "";
							if (!f) return;
							try {
								const rows = boardRows(await legacy(f), tasks);
								if (rows.length + tasks.length > 500) throw Error("导入后将超过 500 项");
								if (!rows.length) {
									report("没有新任务");
									return;
								}
								if (!confirm(`导入 ${rows.length} 个任务？已有同标题同状态的任务将跳过。`)) return;
								let count = 0;
								for (const row of rows) {
									if ((await action.run((ctx) => write.add(row, ctx))).kind !== "done") break;
									count++;
								}
								report(`已导入 ${count} / ${rows.length}`);
							} catch (e) {
								report(String(e));
							}
						}}
					/>
					{importNote}
				</details>
			)}
			<ErrorLine text={action.error} />
			<div className={css.columns}>
				{stages.map((s, i) => {
					const rows = tasks.filter((t) => t.stage === i).sort((a, b) => b.priority - a.priority);
					return (
						<section key={s}>
							<strong>
								{s} · {rows.length}
							</strong>
							{rows.map((t) => (
								<article key={t.id}>
									{write && edit?.id === t.id ? (
										<form
											onSubmit={(e) => {
												e.preventDefault();
												void change(edit);
											}}
										>
											<input
												aria-label="编辑标题"
												value={edit.title}
												maxLength={160}
												required
												onChange={(e) => setEdit({ ...edit, title: e.target.value })}
											/>
											<button type="submit" disabled={action.pending || !edit.title.trim()}>
												保存
											</button>
											<button type="button" onClick={() => setEdit(undefined)}>
												取消
											</button>
										</form>
									) : (
										<div>{t.title}</div>
									)}
									<button
										type="button"
										aria-expanded={expanded === t.id}
										onClick={() => {
											if (!editing || confirm("放弃尚未保存的详情草稿？"))
												expand(expanded === t.id ? undefined : t.id);
										}}
									>
										{expanded === t.id ? "收起" : t.details ? "查看详情" : "展开详情"}
									</button>
									{expanded === t.id && (
										<Details
											dirty={lock}
											workspace={workspace}
											board={thing}
											task={t}
											save={write ? change : undefined}
											pending={action.pending}
										/>
									)}
									{write ? (
										<footer>
											<select
												aria-label="任务状态"
												disabled={action.pending || (editing && expanded === t.id)}
												value={i}
												onChange={(e) => void change({ ...t, stage: Number(e.target.value) })}
											>
												{stages.map((label, j) => (
													<option key={label} value={j}>
														{label}
													</option>
												))}
											</select>
											<select
												aria-label="任务优先级"
												disabled={action.pending || (editing && expanded === t.id)}
												value={t.priority}
												onChange={(e) => void change({ ...t, priority: Number(e.target.value) })}
											>
												{priorities.map((label, j) => (
													<option key={label} value={j}>
														{label}
													</option>
												))}
											</select>
											<button
												type="button"
												disabled={editing && expanded === t.id}
												onClick={() => setEdit(t)}
											>
												编辑
											</button>
											{remove?.id === t.id ? (
												<>
													<button
														type="button"
														disabled={action.pending}
														onClick={async () => {
															const { id, revision } = remove;
															if (
																(await action.run((ctx) => write.remove({ id, revision }, ctx)))
																	.kind === "done"
															)
																setRemove(undefined);
														}}
													>
														确认删除
													</button>
													<button type="button" onClick={() => setRemove(undefined)}>
														取消
													</button>
												</>
											) : (
												<button
													type="button"
													disabled={editing && expanded === t.id}
													onClick={() => setRemove(t)}
												>
													删除
												</button>
											)}
										</footer>
									) : (
										<small>{priorities[t.priority]}</small>
									)}
								</article>
							))}
						</section>
					);
				})}
			</div>
		</section>
	);
}
