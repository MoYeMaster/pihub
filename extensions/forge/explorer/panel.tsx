import { plugin, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useCapture } from "./focus.ts";
import { useEffect, useRef, useState } from "react";
import { Markdown } from "@earendil-works/elanor-markdown/react";
import type { Props } from "./web.tsx";
import { csvRows } from "./csv.ts";
import css from "./panel.module.css";

// This standalone source only needs the confirmation member of forge.ui's Web contract.
const Feedback = plugin("forge.ui").registry<never, { confirm: (text: string) => Promise<boolean> }>("feedback", { version: 1 });

type Tab = {
	path: string;
	source: string;
	draft: string;
	version: string;
	stamp: string;
	image?: string;
	changed?: boolean;
};
type Row = { name: string; kind: string };
type Hit = { key: string; line: number; fragment: string };
const pathOf = (dir: string, name: string) => (dir ? dir + "/" + name : name);
export function Panel({ workspace, call, pending, writable }: Props) {
	const ask = useRegistry(Feedback)?.confirm ?? window.confirm.bind(window);
	const [dir, cd] = useState(""),
		[root, locate] = useState(""),
		[rows, list] = useState<Row[]>([]);
	const [tabs, set] = useState<Tab[]>([]),
		[key, select] = useState(""),
		[preview, view] = useState(false);
	const [name, rename] = useState(""),
		[query, find] = useState(""),
		[replacement, replace] = useState("");
	const [hits, results] = useState<Hit[]>(),
		[limited, cap] = useState(false),
		[note, hint] = useState("");
	useEffect(() => {
		if (!tabs.some((t) => t.source !== t.draft)) return;
		const guard = (e: BeforeUnloadEvent) => {
			e.preventDefault();
			e.returnValue = true;
		};
		window.addEventListener("beforeunload", guard);
		return () => window.removeEventListener("beforeunload", guard);
	}, [tabs]);
	const input = useRef<HTMLTextAreaElement>(null);
	const tab = tabs.find((t) => t.path === key);
	const dirty = tab && tab.draft !== tab.source;
	const capture = useCapture(workspace, "文件");
	function record(el?: HTMLTextAreaElement) {
		const start = el?.selectionStart ?? 0,
			end = el?.selectionEnd ?? 0;
		capture(
			tab
				? {
						root,
						path: key,
						version: tab.version,
						unsaved: dirty,
						start,
						end,
						selection: el?.value.slice(start, Math.min(end, start + 4096)),
						truncated: end - start > 4096,
					}
				: null,
		);
	}
	useEffect(() => {
		if (tab) record(input.current ?? undefined);
	}, [key, tab?.version, dirty]);
	const patch = (target: string, delta: Partial<Tab>) =>
		set((all) => all.map((t) => (t.path === target ? { ...t, ...delta } : t)));
	async function load(path: string) {
		const data = await call("list", path);
		if (data) {
			list(data.rows);
			cd(path);
			locate(data.root);
			results(undefined);
		}
	}
	useEffect(() => {
		void load("");
	}, []);
	async function open(path: string, reload = false, line = 0) {
		if (!tabs.some((t) => t.path === path) || reload) {
			const data = await call("read", path);
			if (!data) return;
			set((all) => [...all.filter((t) => t.path !== path), { path, ...data, draft: data.source }]);
		}
		select(path);
		view(false);
		hint("");
		if (line)
			setTimeout(() => {
				const el = input.current;
				if (!el || el.dataset.path !== path) return;
				const offset = el.value
					.split("\n")
					.slice(0, line - 1)
					.reduce((n, l) => n + l.length + 1, 0);
				el.focus();
				el.setSelectionRange(offset, offset);
				el.scrollTop = (line - 1) * (Number.parseFloat(getComputedStyle(el).lineHeight) || 21);
			}, 100);
	}
	useEffect(() => {
		if (!tab || tab.image || pending || tab.changed) return;
		let live = true;
		const timer = setInterval(async () => {
			if (document.hidden) return;
			const data = await call("stat", key);
			if (live && data && tab.stamp !== data.stamp) patch(key, { changed: true });
		}, 4500);
		return () => {
			live = false;
			clearInterval(timer);
		};
	}, [key, pending, tab?.stamp, tab?.changed]);
	async function save() {
		if (!tab || !dirty || pending || tab.changed) return;
		const data = await call("save", key, tab.draft, tab.version, true);
		if (data) {
			patch(key, { ...data, source: tab.draft });
			hint("已保存");
		} else hint("保存未完成，请核对磁盘版本");
	}
	async function create(op: string) {
		if (!name.trim()) return;
		const path = pathOf(dir, name.trim());
		if (await call(op, path, "", "", true)) {
			rename("");
			await load(dir);
			if (op === "new") await open(path);
		}
	}
	const ext = key.split(".").pop()?.toLowerCase() || "";
	return (
		<>
			<header>
				<strong>项目文件</strong>
				<small>{root}</small>
				<button disabled={pending} onClick={() => load(dir)}>
					刷新
				</button>
			</header>
			<header>
				<input
					aria-label="搜索内容"
					placeholder="文件名或文本"
					value={query}
					onChange={(e) => find(e.target.value)}
				/>
				<button
					disabled={!query || pending}
					onClick={async () => {
						const r = await call("search", "", query);
						if (r) {
							results(r.rows);
							cap(r.limited);
						}
					}}
				>
					搜索项目
				</button>
				{writable && tab && !tab.image && (
					<>
						<input
							aria-label="替换内容"
							placeholder="替换为"
							value={replacement}
							onChange={(e) => replace(e.target.value)}
						/>
						<button
							disabled={pending || !query || !tab.draft.includes(query)}
							onClick={() => {
								patch(key, { draft: tab.draft.split(query).join(replacement) });
								view(false);
								hint("仅更改当前草稿，保存后生效");
							}}
						>
							替换当前文件
						</button>
					</>
				)}
			</header>
			<div className={css.split} data-forge-split="">
				<aside>
					{writable && (
						<header>
							<input aria-label="新名称" placeholder="新名称" value={name} onChange={(e) => rename(e.target.value)} />
							<button disabled={pending || !name} onClick={() => create("new")}>
								新建文件
							</button>
							<button disabled={pending || !name} onClick={() => create("mkdir")}>
								新建目录
							</button>
						</header>
					)}
					{hits ? (
						<>
							<button onClick={() => results(undefined)}>
								返回目录 · {hits.length} 项{limited ? "（已截断）" : ""}
							</button>
							{!hits.length && <p data-forge-state="empty" role="status">没有匹配的文件</p>}
							{hits.map((h) => (
								<button key={h.key} onClick={() => open(h.key, false, h.line)}>
									{h.key}
									{h.line ? ":" + h.line : ""}
									<br />
									<small>{h.fragment}</small>
								</button>
							))}
						</>
					) : (
						<>
							<strong>{dir || "/"}</strong>
							{dir && <button onClick={() => load(dir.split("/").slice(0, -1).join("/"))}>↑ 上级目录</button>}
							{rows.map((r) => (
								<button
									key={r.name}
									aria-pressed={key === pathOf(dir, r.name)}
									onClick={() => (r.kind === "directory" ? load(pathOf(dir, r.name)) : open(pathOf(dir, r.name)))}
								>
									{r.kind === "directory" ? "▸ " : ""}
									{r.name}
								</button>
							))}
						</>
					)}
				</aside>
				<section>
					<nav>
						{tabs.map((t) => (
							<button key={t.path} aria-pressed={key === t.path} onClick={() => open(t.path)}>
								{t.path}
								{t.source !== t.draft ? " •" : ""}
							</button>
						))}
					</nav>
					{tab && (
						<>
							<header>
								{!tab.image && (
									<>
										<button onClick={() => view(!preview)}>{preview ? "编辑源码" : "预览"}</button>
										{writable && (
											<button disabled={pending || !dirty || tab.changed} onClick={save}>
												保存
											</button>
										)}
										<button
											onClick={async () => {
												const el = input.current;
												const selected = el?.value.slice(el.selectionStart, el.selectionEnd) || "";
												try {
													await navigator.clipboard.writeText(
														JSON.stringify({
															kind: "forge.explorer",
															root,
															path: key,
															version: tab.version,
															unsaved: dirty,
															selection: selected,
														}),
													);
													hint("已复制文件引用和选区");
												} catch {
													hint("复制失败，请检查浏览器剪贴板权限");
												}
											}}
										>
											复制上下文
										</button>
									</>
								)}
								<button disabled={pending}
									onClick={async () => {
										if (!dirty || await ask("丢弃未保存的编辑并重新读取？")) open(key, true);
									}}
								>
									重新读取
								</button>
								<button
									onClick={async () => {
										if (!dirty || await ask("丢弃未保存的编辑并关闭？")) {
											set(tabs.filter((t) => t !== tab));
											select(tabs.find((t) => t !== tab)?.path || "");
										}
									}}
								>
									关闭
								</button>
							</header>
							{tab.changed && <p role="alert">磁盘已变化，请复制草稿后重新读取。</p>}
							{tab.image ? (
								<img alt={key} src={tab.image} style={{ maxWidth: "100%" }} />
							) : preview ? (
								ext === "csv" ? (
									<table>
										<tbody>
											{csvRows(tab.draft).map((row, i) => (
												<tr key={i}>
													{row.map((v, j) => (
														<td key={j}>{v}</td>
													))}
												</tr>
											))}
										</tbody>
									</table>
								) : (
									<Markdown
										text={
											["md", "markdown"].includes(ext)
												? tab.draft
												: "~~~~" + ext.replace(/\W/g, "") + "\n" + tab.draft + "\n~~~~"
										}
									/>
								)
							) : (
								<textarea
									ref={input}
									data-path={key}
									onSelect={(e) => record(e.currentTarget)}
									onFocus={(e) => record(e.currentTarget)}
									key={key}
									aria-label="文件内容"
									spellCheck={false}
									readOnly={!writable}
									value={tab.draft}
									onChange={(e) => {
										const value = e.target.value;
										patch(key, { draft: tab.source.includes("\r\n") ? value.replace(/\n/g, "\r\n") : value });
										hint("");
									}}
									onKeyDown={(e) => {
										if ((e.ctrlKey || e.metaKey) && e.key === "s") {
											e.preventDefault();
											void save();
										}
									}}
								/>
							)}
							<small role="status">{note}</small>
						</>
					)}
				</section>
			</div>
		</>
	);
}
