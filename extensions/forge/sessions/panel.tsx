import { str, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	plugin,
	useAction,
	useArchived,
	useLinks,
	usePageSlot,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import css from "./panel.module.css";
import { Reader, type Report } from "./reader.tsx";
import { totals } from "./records.ts";

const tag = plugin("forge.sessions").pageSlot("labels", {
	initial: "",
	stored: { version: 1, schema: str({ max: 1000 }) },
});
type Session = { workspace: WorkspaceId; name: string };
export function Panel({ workspace }: { workspace: WorkspaceId }) {
	const ws = useWorkspace(workspace, ["children"] as const);
	const make = ws.kind === "ready" ? ws.held.can.make : undefined;
	const [name, setName] = useState("");
	const moreAction = useAction();
	const archive = useArchived(workspace);
	const [q, search] = useState(""),
		[selected, pick] = useState<WorkspaceId>();
	const rows = ws.kind === "ready" ? ws.held.data.children.rows.filter((r) => r.kind === "pi.sessions.session") : [];
	const old =
		archive.kind === "ready"
			? archive.rows.filter((r) => r.parent === workspace && r.kind === "pi.sessions.session")
			: [];
	const current = rows.find((s) => s.workspace === selected);
	return (
		<>
			<header>
				<strong>会话管理</strong>
				{make && (
					<>
						<input
							placeholder="新会话名称"
							maxLength={200}
							value={name}
							onChange={(e) => setName(e.target.value)}
						/>
						<button
							type="button"
							disabled={!name.trim() || moreAction.pending}
							onClick={async () => {
								const result = await moreAction.run((ctx) =>
									make.makeWorkspace({ kind: SessionWorkspace.name, name: name.trim(), input: {} }, ctx),
								);
								if (result.kind === "done") {
									setName("");
									pick(result.value.workspace);
								}
							}}
						>
							创建会话
						</button>
					</>
				)}
				<ErrorLine text={moreAction.error} />
				<input type="search" placeholder="搜索会话名或标签" value={q} onChange={(e) => search(e.target.value)} />
				<small>{rows.length} 个会话</small>
			</header>
			<div className={css.split}>
				<aside>
					{rows.map((s) => (
						<Item key={s.workspace} s={s} q={q} selected={selected === s.workspace} pick={pick} />
					))}
					{!rows.length && <p>此处没有可见会话</p>}
					<details>
						<summary>已归档 · {old.length}</summary>
						{old.map((s) => (
							<Manage key={s.workspace} s={s} parent={workspace} archived />
						))}
						{archive.kind === "ready" && archive.moreAfter && (
							<button type="button" onClick={() => moreAction.run(archive.more)}>
								更多
							</button>
						)}
					</details>
				</aside>
				<section>
					{current ? (
						<Detail key={current.workspace} parent={workspace} s={current} />
					) : (
						<p>选择会话查看历史、工具调用和产物。读取可能启动该会话的原生 Worker。</p>
					)}
				</section>
			</div>
		</>
	);
}
function Item({ s, q, pick, selected }: { s: Session; q: string; pick: (id: WorkspaceId) => void; selected: boolean }) {
	const [label] = usePageSlot(tag, s.workspace);
	return `${s.name} ${label}`.toLowerCase().includes(q.toLowerCase()) ? (
		<button type="button" aria-pressed={selected} onClick={() => pick(s.workspace)}>
			{s.name}
			<br />
			<small>{label}</small>
		</button>
	) : null;
}
function Manage({ s, parent, archived = false }: { s: Session; parent: WorkspaceId; archived?: boolean }) {
	const ws = useWorkspace(parent, [] as const),
		child = useWorkspace(s.workspace, [] as const);
	const move = ws.kind === "ready" ? ws.held.can.move : undefined;
	const rename = child.kind === "ready" ? child.held.can.rename : undefined;
	const action = useAction(ws.kind === "ready" ? ws.held : undefined);
	const links = useLinks();
	return (
		<header>
			{archived ? s.name : <a href={links.href({ kind: "workspace", workspace: s.workspace })}>{s.name} ↗</a>}
			{!archived && rename && (
				<button
					type="button"
					onClick={() => {
						const name = prompt("会话名称", s.name)?.trim();
						if (name) void action.run((ctx) => rename.setName({ name }, ctx));
					}}
				>
					重命名
				</button>
			)}
			{move && (
				<button
					type="button"
					onClick={() => {
						if (archived || confirm("将此会话移入原生归档？"))
							void action.run((ctx) =>
								move.archiveWorkspace({ workspace: s.workspace, archived: !archived }, ctx),
							);
					}}
				>
					{archived ? "恢复" : "归档会话"}
				</button>
			)}
			<ErrorLine text={action.error} />
		</header>
	);
}
function Detail({ s, parent }: { s: Session; parent: WorkspaceId }) {
	const [label, set] = usePageSlot(tag, s.workspace);
	const [reports, report] = useState<Report[]>(),
		[load, start] = useState(false);
	const [q, search] = useState(""),
		[tab, view] = useState("历史"),
		[limit, more] = useState(50);
	const all = reports?.flatMap((c) => c.rows.map((r) => ({ ...r, conversation: c.name }))) || [];
	const rows = all.filter(
		(r) =>
			(tab === "历史" ||
				(tab === "工具" && r.tools.length) ||
				(tab === "产物" && r.files.length) ||
				(tab === "缓存" && r.usage.some((u) => u.cache))) &&
			[r.kind, r.text, ...r.tools, ...r.files].join(" ").toLowerCase().includes(q.toLowerCase()),
	);
	const size = all.reduce((n, r) => n + r.size, 0),
		meter = totals(all.flatMap((r) => r.usage));
	return (
		<>
			<Manage parent={parent} s={s} />
			<header>
				本机标签
				<input
					value={label}
					maxLength={1000}
					onChange={(e) => set(e.target.value)}
					placeholder="例如 设计、待复核"
				/>
				<button
					type="button"
					disabled={load}
					onClick={() => {
						report(undefined);
						start(true);
					}}
				>
					{load ? "正在读取…" : "读取会话"}
				</button>
				{reports && (
					<button
						type="button"
						onClick={() => {
							if (confirm(`释放本页 ${size} 字节的记录快照？会话和文件保持不变。`)) report(undefined);
						}}
					>
						清理本页快照
					</button>
				)}
			</header>
			{load && (
				<Reader
					id={s.workspace}
					report={(r) => {
						report(r);
						start(false);
					}}
				/>
			)}
			{reports && (
				<>
					<p>
						{all.length} 条 · 记录 JSON {(size / 1024).toFixed(1)} KiB · 缓存读写 {meter.cache} tokens · 引用文件{" "}
						{new Set(all.flatMap((r) => r.files)).size} 个
					</p>
					<small>仅统计已读取条目，不含图片字节、外部文件或数据库开销。临时文件和用户文件不会被清理。</small>
					{reports.map(
						(r) =>
							r.problem && (
								<p key={r.name}>
									{r.name} · {r.problem}
								</p>
							),
					)}
					<nav>
						{["历史", "工具", "产物", "缓存"].map((t) => (
							<button type="button" key={t} aria-pressed={tab === t} onClick={() => view(t)}>
								{t}
							</button>
						))}
						<input placeholder="搜索内容、工具或路径" value={q} onChange={(e) => search(e.target.value)} />
					</nav>
					{rows.slice(0, limit).map((r) => (
						<details key={r.id}>
							<summary>
								{r.conversation} #{r.id} · {r.tools.join(", ") || r.kind} ·{" "}
								{tab === "产物" ? r.files.join(", ") : r.text.slice(0, 65)}
							</summary>
							{r.files.map((f) => (
								<p key={f}>
									<code>{f}</code>{" "}
									<button type="button" onClick={() => navigator.clipboard.writeText(f)}>
										复制路径
									</button>
								</p>
							))}
							{r.usage.map((u) => (
								<p key={`${u.id}-${u.provider}-${u.model}-${u.at}`}>
									{u.provider} · {u.model} · 输入 {u.input} / 输出 {u.output} / 缓存 {u.cache}
								</p>
							))}
							<pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{r.text}</pre>
						</details>
					))}
					{!rows.length && <p>没有匹配条目</p>}
					{rows.length > limit && (
						<button type="button" onClick={() => more(limit + 50)}>
							更多
						</button>
					)}
				</>
			)}
		</>
	);
}
