// Draws and edits one project task board using its held Thing.
import { useConfirmation } from "./feedback.ts";
import { Button } from "@earendil-works/elanor-react";
import { ErrorLine, type ThingViewProps, useAction } from "@earendil-works/pi-roam/v1/web";
import { useRef, useState } from "react";
import css from "./board.module.css";
import { type BoardKind, defaultColumns, type Task } from "./contract.ts";
import { Details } from "./details.tsx";
import { boardRows, legacy } from "./legacy.ts";

const priorities = ["无优先级", "低", "中", "高"];
export function BoardViewScreen({ held, workspace, thing }: ThingViewProps<typeof BoardKind, ["board"]>) {
	const ask = useConfirmation();
	const { tasks, columns } = held.data.board;
	const stages = columns ?? defaultColumns;
	const [search, setSearch] = useState("");
	const [filter, setFilter] = useState("");
	const [group, setGroup] = useState(false);
	const [columnDraft, setColumns] = useState<{ previous: string[]; text: string }>();
	const dragged = useRef<Task | undefined>(undefined);
	const query = search.trim().toLowerCase();
	const filtered = tasks.filter(
		(t) =>
			(!filter || t.priority === Number(filter)) &&
			(!query || [t.title, t.details ?? "", ...(t.tags ?? [])].some((text) => text.toLowerCase().includes(query))),
	);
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
	const move = (task: Task, stage: number, before?: number) => {
		if (write && !action.pending && !editing) {
			void action.run((ctx) => write.move({ id: task.id, revision: task.revision, stage, before }, ctx));
		}
	};
	const change = async (task: Task) => {
		if (write && (await action.run((ctx) => write.change(task, ctx))).kind === "done") {
			setEdit(undefined);
			return true;
		}
		return false;
	};
	return (
		<section data-forge-controls="" className={css.board} aria-label="项目看板">
			<header>
				<strong>任务进度</strong>{" "}
				{tasks.length ? `${done} / ${tasks.length} · ${Math.round((done * 100) / tasks.length)}%` : "暂无任务"}
				<progress aria-label="任务完成进度" max={tasks.length || 1} value={done} />
			</header>
			<div className={css.filters}>
				<input
					type="search"
					aria-label="搜索任务"
					placeholder="搜索标题、描述或标签"
					value={search}
					onChange={(e) => setSearch(e.target.value)}
				/>
				<select aria-label="筛选优先级" value={filter} onChange={(e) => setFilter(e.target.value)}>
					<option value="">全部优先级</option>
					{priorities.map((name, i) => (
						<option key={name} value={i}>
							{name}
						</option>
					))}
				</select>
				<label>
					<input type="checkbox" checked={group} onChange={(e) => setGroup(e.target.checked)} />
					按优先级分组
				</label>
				{write && (
					<button type="button" onClick={() => setColumns({ previous: stages, text: stages.join("\n") })}>
						编辑列
					</button>
				)}
			</div>
			{write && columnDraft && (
				<form
					onSubmit={async (e) => {
						e.preventDefault();
						const next = columnDraft.text
							.split("\n")
							.map((line) => line.trim())
							.filter(Boolean);
						if (
							(await action.run((ctx) => write.columns({ previous: columnDraft.previous, columns: next }, ctx)))
								.kind === "done"
						)
							setColumns(undefined);
					}}
				>
					<textarea
						aria-label="列名，每行一列"
						value={columnDraft.text}
						onChange={(e) => setColumns({ ...columnDraft, text: e.target.value })}
					/>
					<small>每行一列，前三列对应待办、进行中、已完成；仅从末尾增删列。</small>
					<button type="submit" disabled={action.pending}>
						保存列
					</button>
					<button type="button" onClick={() => setColumns(undefined)}>
						取消
					</button>
				</form>
			)}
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
								if (!(await ask(`导入 ${rows.length} 个任务？已有同标题同状态的任务将跳过。`))) return;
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
			{tasks.length > 0 && !filtered.length && <p role="status" data-forge-state="empty">没有匹配的任务</p>}
			<div className={css.columns}>
				{stages.map((s, i) => {
					const rows = filtered.filter((t) => t.stage === i);
					if (group) rows.sort((a, b) => b.priority - a.priority);
					return (
						// biome-ignore lint/a11y/noStaticElementInteractions: a column receives drops; keyboard moves use card controls.
						<section
							key={s}
							onDragOver={(e) => {
								if (dragged.current) e.preventDefault();
							}}
							onDrop={(e) => {
								e.preventDefault();
								if (dragged.current) move(dragged.current, i);
								dragged.current = undefined;
							}}
						>
							<strong>
								{s} · {rows.length}
							</strong>
							{rows.map((t, index) => (
								<article data-forge-card=""
									key={t.id}
									onDragOver={(e) => {
										if (dragged.current && !group) e.preventDefault();
									}}
									onDrop={(e) => {
										if (group || !dragged.current) return;
										e.preventDefault();
										e.stopPropagation();
										move(dragged.current, i, t.id);
										dragged.current = undefined;
									}}
								>
									{group && rows[index - 1]?.priority !== t.priority && (
										<small>{priorities[t.priority]}</small>
									)}
									{write && (
										<button
											type="button"
											aria-label="拖动任务"
											draggable={!action.pending && !editing}
											onDragStart={(e) => {
												dragged.current = t;
												e.dataTransfer.effectAllowed = "move";
												e.dataTransfer.setData("application/x-forge-space-task", String(t.id));
											}}
											onDragEnd={() => {
												dragged.current = undefined;
											}}
										>
											⠿
										</button>
									)}
									{write && !group && index > 0 && (
										<button
											type="button"
											aria-label="上移任务"
											disabled={action.pending || editing}
											onClick={() => move(t, i, rows[index - 1].id)}
										>
											↑
										</button>
									)}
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
									{t.tags?.length || t.due || t.subtasks?.length ? (
										<small>
											{[
												...(t.tags ?? []),
												t.due,
												t.subtasks?.length
													? `${t.subtasks.filter((sub) => sub.done).length}/${t.subtasks.length}`
													: undefined,
											]
												.filter(Boolean)
												.join(" · ")}
										</small>
									) : null}
									<button
										type="button"
										aria-expanded={expanded === t.id}
										onClick={async () => {
											if (!editing || await ask("放弃尚未保存的详情草稿？"))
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
