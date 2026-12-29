import { Markdown } from "@earendil-works/elanor-markdown/react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useEffect, useState } from "react";
import css from "./board.module.css";
import type { Task } from "./contract.ts";
import { Links } from "./links.tsx";

function localPath(value: string) {
	if (!value.trim()) return "";
	const u = new URL(value.trim(), window.location.origin);
	if (u.origin !== window.location.origin || !/^\/(?:at\/)?w\/[\w-]+(?:\/[\w-]+)*\/?$/.test(u.pathname)) throw Error();
	return u.pathname;
}
export function Details({
	task,
	save,
	pending,
	workspace,
	board,
	dirty,
}: {
	dirty: (v: boolean) => void;
	board: string;
	workspace: WorkspaceId;
	task: Task;
	save?: (t: Task) => Promise<boolean>;
	pending: boolean;
}) {
	const [copied, copy] = useState(false);
	const [draft, set] = useState<Task>();
	const [tags, tagText] = useState("");
	const [preview, toggle] = useState(false);
	const [error, warn] = useState("");
	const editing = draft !== undefined;
	useEffect(() => {
		dirty(editing);
		return () => dirty(false);
	}, [editing, dirty]);
	const begin = () => {
		set(task);
		tagText(task.tags?.join(", ") ?? "");
		toggle(false);
		warn("");
	};
	async function commit() {
		if (!draft || !save) return;
		let session: string;
		let canvas: string;
		try {
			session = localPath(draft.session || "");
			canvas = localPath(draft.canvas || "");
		} catch {
			warn("请粘贴本实例内的会话或白板页面地址");
			return;
		}
		if (
			await save({
				...draft,
				session,
				canvas,
				tags: [
					...new Set(
						tags
							.split(/[,，]/)
							.map((tag) => tag.trim())
							.filter(Boolean),
					),
				],
			})
		)
			set(undefined);
	}
	if (!draft || !save)
		return (
			<div className={css.detail}>
				{task.details ? <Markdown text={task.details} /> : <p>还没有任务说明</p>}
				{task.session && (
					<a href={task.session} target="_blank" rel="noreferrer">
						打开会话 ↗
					</a>
				)}
				{task.canvas && (
					<a href={task.canvas} target="_blank" rel="noreferrer">
						打开白板 ↗
					</a>
				)}
				{task.subtasks?.length ? (
					<ul>
						{task.subtasks.map((item, i) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: a read-only list has no row-local state.
							<li key={i}>
								{item.done ? "✓ " : "○ "}
								{item.title}
							</li>
						))}
					</ul>
				) : null}
				<Links workspace={workspace} task={task} />
				<button
					type="button"
					onClick={async () => {
						await navigator.clipboard.writeText(
							JSON.stringify({ kind: "forge.space.board", workspace, board, task }),
						);
						copy(true);
					}}
				>
					{copied ? "已复制" : "复制任务上下文"}
				</button>
				{save && (
					<button type="button" onClick={begin}>
						编辑详情
					</button>
				)}
			</div>
		);
	return (
		<div className={css.detail}>
			<button type="button" onClick={() => toggle(!preview)}>
				{preview ? "继续编写" : "预览"}
			</button>
			{preview ? (
				<Markdown text={draft.details || ""} />
			) : (
				<textarea
					aria-label="Markdown 详情"
					value={draft.details || ""}
					maxLength={32768}
					placeholder="用 Markdown 编写任务说明…"
					onChange={(e) => set({ ...draft, details: e.target.value })}
					onKeyDown={(e) => {
						if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
							e.preventDefault();
							void commit();
						}
					}}
				/>
			)}
			<label>
				标签（逗号分隔）
				<input value={tags} maxLength={655} onChange={(e) => tagText(e.target.value)} />
			</label>
			<label>
				截止日期
				<input type="date" value={draft.due ?? ""} onChange={(e) => set({ ...draft, due: e.target.value })} />
			</label>
			{draft.subtasks?.map((item, i, items) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: controlled fields address a position in the draft.
				<div key={i}>
					<input
						type="checkbox"
						aria-label={`完成子任务 ${i + 1}`}
						checked={item.done}
						onChange={(e) =>
							set({
								...draft,
								subtasks: items.map((sub, j) => (j === i ? { ...sub, done: e.target.checked } : sub)),
							})
						}
					/>
					<input
						aria-label={`子任务 ${i + 1}`}
						maxLength={160}
						value={item.title}
						onChange={(e) =>
							set({
								...draft,
								subtasks: items.map((sub, j) => (j === i ? { ...sub, title: e.target.value } : sub)),
							})
						}
					/>
					<button type="button" onClick={() => set({ ...draft, subtasks: items.filter((_, j) => j !== i) })}>
						移除子任务
					</button>
				</div>
			))}
			<button
				type="button"
				disabled={(draft.subtasks?.length ?? 0) >= 40}
				onClick={() => set({ ...draft, subtasks: [...(draft.subtasks ?? []), { title: "", done: false }] })}
			>
				添加子任务
			</button>
			<Links workspace={workspace} task={draft} set={set} />
			<input
				aria-label="关联会话"
				placeholder="会话页面链接"
				value={draft.session || ""}
				onChange={(e) => set({ ...draft, session: e.target.value })}
			/>
			<input
				aria-label="关联白板"
				placeholder="白板页面链接"
				value={draft.canvas || ""}
				onChange={(e) => set({ ...draft, canvas: e.target.value })}
			/>
			{error && <p role="alert">{error}</p>}
			{draft.revision !== task.revision && <p>任务已更新，请先复制草稿后重新编辑。</p>}
			<button
				type="button"
				disabled={pending || draft.revision !== task.revision || draft.subtasks?.some((sub) => !sub.title.trim())}
				onClick={() => void commit()}
			>
				保存详情
			</button>
			<button type="button" disabled={pending} onClick={() => set(undefined)}>
				取消
			</button>
		</div>
	);
}
