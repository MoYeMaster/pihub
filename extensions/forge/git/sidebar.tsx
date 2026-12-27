import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { lanes, type Commit } from "./lanes.ts";
import type { Call } from "./web.tsx";
import css from "./sidebar.module.css";

export type GitSidebarPanelProps = {
	call: Call;
	writable: boolean;
	pending: boolean;
	onDiff: (path: string, mode: string) => void;
	revision: string | number;
};

type Change = { file: string; index: string; tree: string };
type Repository = {
	root: string;
	empty?: false;
	files: Change[];
	token: string;
	discardToken: string;
	head: string;
	branch: string;
	branches: string[];
	remotes: string[];
	history: string;
};
type Status = Repository | { root: string; empty: true } | { root: string; parentRoot: string; branch: string; empty?: false };
const sections = ["存储库", "更改", "时间线"] as const;
type Section = (typeof sections)[number];

const paths = {
	down: "m6 9 6 6 6-6",
	right: "m9 18 6-6-6-6",
	more: "M5 12h.01M12 12h.01M19 12h.01",
	refresh: "M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-2l2 3M4 16l2 3a7 7 0 0 0 12-2",
	book: "M4 19V5a2 2 0 0 1 2-2h14v18H6a2 2 0 0 1 0-4h14M8 7h8",
	branch: "M6 7v10M18 7a6 6 0 0 1-6 6h-6M8 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM8 19a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM20 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
	check: "m5 12 4 4L19 6",
	plus: "M12 5v14M5 12h14",
	minus: "M5 12h14",
	undo: "M4 10h10a5 5 0 0 1 0 10h-3M10 4l-6 6 6 6",
	diff: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6ZM14 2v6h6M9 12h6m-3-3v6m-3 3h6",
	file: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6ZM14 2v6h6M8 13h8M8 17h8",
	fetch: "M12 3v12m-5-5 5 5 5-5M5 20h14",
	pull: "M12 4v16m-6-6 6 6 6-6",
	push: "M7 18H6a4 4 0 0 1 0-8 6 6 0 0 1 11-2 5 5 0 0 1 1 10h-1M12 22V12m-3 3 3-3 3 3",
} as const;
type Glyph = keyof typeof paths;
function Icon({ glyph }: { glyph: Glyph }) {
	return (
		<svg aria-hidden="true" className={css.icon} viewBox="0 0 24 24" fill="none" stroke="currentColor"
			strokeWidth={glyph === "more" ? 3 : 1.65} strokeLinecap="round" strokeLinejoin="round">
			<path d={paths[glyph]} />
		</svg>
	);
}
function Tool({ glyph, label, onClick, disabled, expanded }: {
	glyph: Glyph;
	label: string;
	onClick: () => void;
	disabled?: boolean;
	expanded?: boolean;
}) {
	return (
		<button type="button" className={css.tool} title={label} aria-label={label} aria-expanded={expanded}
			disabled={disabled} onClick={onClick}>
			<Icon glyph={glyph} />
		</button>
	);
}
function Partition({ title, open, toggle, tools, children, kind }: {
	title: string;
	open: boolean;
	toggle: () => void;
	tools?: ReactNode;
	children: ReactNode;
	kind: string;
}) {
	const id = useId();
	const area = useRef<HTMLElement>(null);
	const drag = useRef<{ y: number; height: number }>(null);
	const [height, setHeight] = useState<number>();
	const min = 80, max = 640;
	const resize = (value: number) => setHeight(Math.max(min, Math.min(max, Math.round(value))));
	return (
		<section ref={area} className={`${css.part} ${kind} ${open ? "" : css.folded}`} aria-label={title}
			style={open && height ? { height, flex: "0 0 auto" } : undefined}>
			<div className={css.heading}>
				<button type="button" className={css.toggle} aria-expanded={open} aria-controls={id} onClick={toggle}>
					<Icon glyph={open ? "down" : "right"} /> {title}
				</button>
				{tools}
			</div>
			<div id={id} className={css.partBody} hidden={!open}>{children}</div>
			{open && <div role="separator" tabIndex={0} aria-label={`调整${title}高度`} aria-orientation="horizontal"
				aria-controls={id} aria-valuemin={min} aria-valuemax={max} aria-valuenow={height}
				className={css.divider} onDoubleClick={() => setHeight(undefined)}
				onPointerDown={(event) => {
					if (event.button !== 0 || !area.current) return;
					drag.current = { y: event.clientY, height: area.current.offsetHeight };
					event.currentTarget.setPointerCapture(event.pointerId);
				}}
				onPointerMove={(event) => { if (drag.current) resize(drag.current.height + event.clientY - drag.current.y); }}
				onLostPointerCapture={() => { drag.current = null; }}
				onKeyDown={(event) => {
					if (event.key === "Home") setHeight(undefined);
					else if (event.key === "ArrowUp" || event.key === "ArrowDown")
						resize((area.current?.offsetHeight ?? min) + (event.key === "ArrowUp" ? -16 : 16));
					else return;
					event.preventDefault();
				}} />}
		</section>
	);
}
function parseHistory(log: string) {
	const fields = log.split("\0"), commits: Commit[] = [];
	for (let i = 0; i + 5 < fields.length; i += 6) {
		if (!fields[i].trim()) continue;
		commits.push({
			id: fields[i].trim(), parents: fields[i + 1].split(" ").filter(Boolean),
			author: fields[i + 2], date: fields[i + 3], refs: fields[i + 4], title: fields[i + 5],
		});
	}
	return lanes(commits);
}
const isUntracked = ({ index, tree }: Change) => index === "?" && tree === "?";
// Restore applies only to tracked, unstaged paths with an index entry; never remove untracked files.
const canDiscard = ({ index, tree }: Change) => [" ", "M", "A", "T"].includes(index) && ["M", "D", "T"].includes(tree);
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

export function GitSidebarPanel({ call, writable, pending, onDiff, revision }: GitSidebarPanelProps) {
	const [snapshot, setSnapshot] = useState<{ data: Status; revision: string | number; refresh: number }>();
	const [refresh, setRefresh] = useState(0);
	const [loading, setLoading] = useState(true);
	const [mutating, setMutating] = useState(false);
	const inFlight = useRef(false);
	const currentCall = useRef(call);
	useEffect(() => { currentCall.current = call; }, [call]);
	const [statusError, setStatusError] = useState("");
	const [operationError, setOperationError] = useState("");
	const [visible, setVisible] = useState<readonly Section[]>(sections);
	const [closed, setClosed] = useState<string[]>([]);
	const [viewMenu, setViewMenu] = useState(false);
	const [repoMenu, setRepoMenu] = useState(false);
	const [message, setMessage] = useState("");
	const [branchName, setBranchName] = useState("");
	const [remoteChoice, setRemoteChoice] = useState("");
	const [remoteName, setRemoteName] = useState("origin");
	const [remoteAddress, setRemoteAddress] = useState("");

	useEffect(() => {
		if (mutating) return;
		let active = true;
		setLoading(true);
		setStatusError("");
		void (async () => {
			try {
				const data: Status | undefined = await currentCall.current("status");
				if (!data) throw Error("无法读取 Git 状态，请刷新后重试");
				if (active) setSnapshot({ data, revision, refresh });
			} catch (error) {
				if (active) setStatusError(errorText(error));
			} finally {
				if (active) setLoading(false);
			}
		})();
		return () => { active = false; };
	}, [revision, refresh, mutating]);

	const state = snapshot?.data;
	const parent = state && "parentRoot" in state ? state : undefined;
	const repo = state && "files" in state ? state : undefined;
	const graph = useMemo(() => parseHistory(repo?.history ?? ""), [repo?.history]);
	const busy = pending || loading || mutating;
	const locked = !writable || busy || snapshot?.revision !== revision || snapshot?.refresh !== refresh;
	const reload = () => {
		setOperationError("");
		setRefresh((v) => v + 1);
	};
	const toggle = (key: string) => setClosed((v) => v.includes(key) ? v.filter((k) => k !== key) : [...v, key]);
	const staged = repo?.files.filter((f) => f.index !== " " && !isUntracked(f)) ?? [];
	const unstaged = repo?.files.filter((f) => f.tree !== " ") ?? [];
	const discardable = unstaged.filter(canDiscard);
	const remote = repo?.remotes.includes(remoteChoice) ? remoteChoice : repo?.remotes[0] ?? "";
	const commitDisabled = locked || !message.trim() || !staged.length;

	async function operate(work: () => Promise<void>, question?: string) {
		if (locked || inFlight.current || (question && !window.confirm(question))) return;
		inFlight.current = true;
		setMutating(true);
		setOperationError("");
		try {
			await work();
		} catch (error) {
			setOperationError(errorText(error));
		} finally {
			inFlight.current = false;
			setMutating(false);
			setRefresh((v) => v + 1);
		}
	}
	async function write(op: string, path = "", text = "") {
		const version = (op === "discard" || op === "discard-all" ? repo?.discardToken : repo?.token) ?? "";
		const result = await currentCall.current(op, path, text, version, true);
		if (!result?.ok) throw Error("Git 操作未完成，请检查仓库状态后重试");
	}
	const run = (op: string, path = "", text = "", question?: string) => operate(() => write(op, path, text), question);
	const commit = () => {
		if (!commitDisabled) void operate(async () => {
			await write("commit", "", message.trim());
			setMessage("");
		});
	};
	const push = () => {
		if (!remote) {
			showRepoOptions();
			return;
		}
		void run("push", remote, "", `将 ${repo?.branch} 推送到 ${remote}？`);
	};
	function showRepoOptions() {
		setVisible((v) => v.includes("存储库") ? v : [...v, "存储库"]);
		setClosed((v) => v.filter((name) => name !== "存储库"));
		setRepoMenu(true);
	}
	const fetchAll = () => operate(async () => {
		const failures: string[] = [];
		for (const name of repo?.remotes ?? []) {
			try { await write("fetch", name); } catch { failures.push(name); }
		}
		if (failures.length) throw Error(`无法抓取远端：${failures.join("、")}`);
	});

	function fileGroup(index: boolean) {
		const items = index ? staged : unstaged;
		const title = index ? "暂存的更改" : "更改";
		const key = index ? "index" : "tree";
		const open = !closed.includes(key);
		const edit = index ? "取消暂存" : "暂存";
		const editGlyph = index ? "minus" : "plus";
		return (
			<div className={css.group}>
				<div className={css.groupHeading}>
					<button type="button" className={css.toggle} aria-expanded={open} onClick={() => toggle(key)}>
						<Icon glyph={open ? "down" : "right"} /> {title}
					</button>
					<Tool glyph="diff" label={`打开全部${title}`} disabled={!items.length} onClick={() => onDiff("", `all-${key}`)} />
					{writable && !index && (
						<Tool glyph="undo" label="放弃所有已跟踪的未暂存更改" disabled={locked || !repo?.discardToken || !discardable.length}
							onClick={() => void run("discard-all", "", "", `放弃 ${discardable.length} 个已跟踪文件的未暂存更改？不会删除未跟踪文件。`)} />
					)}
					{writable && (
						<Tool glyph={editGlyph} label={`${edit}所有更改`} disabled={locked || !items.length}
							onClick={() => void run(index ? "unstage-all" : "stage-all")} />
					)}
					<span className={css.count} aria-label={`${items.length} 个文件`}>{items.length}</span>
				</div>
				{open && items.map((item) => {
					const { file } = item;
					const at = file.lastIndexOf("/");
					const code = isUntracked(item) ? "U" : item[key];
					const showDiff = () => onDiff(file, key);
					const label = isUntracked(item) ? "未跟踪" : ({ M: "已修改", A: "已添加", D: "已删除", T: "类型变更", U: "冲突" }[code] ?? code);
					return (
						<div className={css.fileRow} key={file}>
							<button type="button" className={css.file} title={file} aria-label={`打开更改：${file}，${label}`} onClick={showDiff}>
								<Icon glyph="file" />
								<span className={css.fileLabel}>
									<span className={code === "D" ? css.deleted : undefined}>{file.slice(at + 1)}</span>
									{at >= 0 && <small>{file.slice(0, at)}</small>}
								</span>
							</button>
							<div className={css.rowTools}>
								<Tool glyph="diff" label="打开更改" onClick={showDiff} />
								{writable && !index && canDiscard(item) && (
									<Tool glyph="undo" label="放弃未暂存更改" disabled={locked || !repo?.discardToken}
										onClick={() => void run("discard", file, "", `放弃 ${file} 的未暂存更改？`)} />
								)}
								{writable && <Tool glyph={editGlyph} label={edit} disabled={locked} onClick={() => void run(index ? "unstage" : "stage", file)} />}
							</div>
							<b className={css.code} data-change={code} title={label}>{code}</b>
						</div>
					);
				})}
			</div>
		);
	}

	return (
		<div className={css.sidebar}>
			<div className={css.titleRow} onBlur={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget)) setViewMenu(false);
			}} onKeyDown={(event) => {
				if (event.key === "Escape") {
					setViewMenu(false);
					event.currentTarget.querySelector<HTMLButtonElement>(`button[aria-expanded]`)?.focus();
				}
			}}>
				<span className={css.fill}>源代码管理</span>
				<Tool glyph="refresh" label="刷新 Git 状态" disabled={busy} onClick={reload} />
				<Tool glyph="more" label="切换视图" expanded={viewMenu} onClick={() => setViewMenu(!viewMenu)} />
				{viewMenu && (
					<div className={css.viewMenu} aria-label="切换视图">
						{sections.map((section) => (
							<button type="button" key={section} role="checkbox" aria-checked={visible.includes(section)}
								disabled={visible.length === 1 && visible.includes(section)}
								onClick={() => setVisible((v) => v.includes(section) ? v.filter((name) => name !== section) : [...v, section])}>
								<span className={css.mark}>{visible.includes(section) && <Icon glyph="check" />}</span>
								{section}
							</button>
						))}
					</div>
				)}
			</div>
			{(operationError || statusError) && <div className={css.error} role="alert">{operationError || statusError}</div>}
			{!state && !statusError && <p className={css.hint} role="status">正在读取 Git 状态…</p>}
			{parent && <div className={css.init}>
				<p className={css.hint}>当前目录属于上级 Git 仓库，分支：{parent.branch || "分离 HEAD"}。</p>
				<p className={css.hint} title={parent.parentRoot}>仓库根目录：{parent.parentRoot}</p>
				<p className={css.hint}>在「项目设置」中将项目目录改为这个根目录，即可管理更改。这里不会初始化嵌套仓库或修改上级仓库。</p>
			</div>}
			{state?.empty && (
				<div className={css.init}>
					<p className={css.hint}>此目录还没有 Git 仓库。初始化后，可以暂存文件并创建首次提交。</p>
					<p className={css.hint} title={state.root}>{state.root}</p>
					{writable ? <button type="button" className={css.primary} disabled={locked}
						onClick={() => void run("init", "", "", `在 ${state.root} 初始化 Git 仓库？不会自动暂存或提交文件。`)}>初始化 Git 仓库</button>
						: <p className={css.hint}>初始化需要项目 Editor 权限。</p>}
				</div>
			)}
			{repo && (
				<div className={css.stack}>
					{visible.includes("存储库") && (
						<Partition title="存储库" open={!closed.includes("存储库")} toggle={() => toggle("存储库")} kind={css.repoPart}>
							<div className={css.repoRow}>
								<Icon glyph="book" />
								<span className={css.fill} title={repo.root}>{repo.root.split(/[\\/]/).filter(Boolean).at(-1) ?? repo.root}</span>
								<label className={css.branch} title={repo.branch || "分离 HEAD"}>
									<Icon glyph="branch" />
									<select aria-label="切换分支" value={repo.branch} disabled={locked || !repo.branches.some((b) => b !== repo.branch) || !!repo.files.length}
										onChange={(e) => void run("switch", e.target.value)}>
										{!repo.branches.includes(repo.branch) && <option value={repo.branch}>{repo.branch || "分离 HEAD"}</option>}
										{repo.branches.map((b) => <option key={b}>{b}</option>)}
									</select>
								</label>
								{writable && <Tool glyph="push" label={remote ? `推送到 ${remote}` : "配置远端"} disabled={locked || !repo.branch || !repo.head} onClick={push} />}
								<Tool glyph="more" label="更多仓库操作" expanded={repoMenu} onClick={() => setRepoMenu(!repoMenu)} />
							</div>
							{repoMenu && (
								<div className={css.repoOptions}>
									<p className={css.hint}>{repo.head ? `HEAD · ${repo.head.slice(0, 9)}` : "尚无提交"}{repo.files.length ? " · 切换分支前请清理工作区" : ""}</p>
									{writable && (
										<form className={css.formRow} onSubmit={(e) => {
											e.preventDefault();
											if (branchName.trim() && repo.head) void operate(async () => {
												await write("branch", "", branchName.trim());
												setBranchName("");
											});
										}}>
											<input aria-label="新分支名称" placeholder="新分支名称" value={branchName} maxLength={160}
												disabled={locked || !repo.head} onChange={(e) => setBranchName(e.target.value)} />
											<button disabled={locked || !repo.head || !branchName.trim()}>新建分支</button>
										</form>
									)}
									<div className={css.formRow}>
										<span className={css.remoteLabel}>远端</span>
										<select aria-label="选择远端" value={remote} disabled={busy || !repo.remotes.length} onChange={(e) => setRemoteChoice(e.target.value)}>
											{!remote && <option value="">未配置远端</option>}
											{repo.remotes.map((r) => <option key={r}>{r}</option>)}
										</select>
									</div>
									{writable && (
										<form className={css.remoteForm} onSubmit={(e) => {
											e.preventDefault();
											const name = remoteName.trim();
											if (name && remoteAddress.trim()) void operate(async () => {
												await write("remote", name, remoteAddress.trim());
												setRemoteAddress("");
												setRemoteChoice(name);
											});
										}}>
											<input aria-label="远端地址" placeholder="https://…" value={remoteAddress} disabled={locked} onChange={(e) => setRemoteAddress(e.target.value)} />
											<div className={css.formRow}>
												<input aria-label="远端名称" placeholder="远端名称" value={remoteName} disabled={locked} onChange={(e) => setRemoteName(e.target.value)} />
												<button disabled={locked || !remoteName.trim() || !remoteAddress.trim()}>添加远端</button>
											</div>
										</form>
									)}
								</div>
							)}
						</Partition>
					)}
					{visible.includes("更改") && (
						<Partition title="更改" open={!closed.includes("更改")} toggle={() => toggle("更改")} kind={css.changesPart}
							tools={<>
								<Tool glyph="refresh" label="刷新更改" disabled={busy} onClick={reload} />
							</>}>
							{writable && (
								<form className={`${css.commitForm} ${css.commitInline}`} onSubmit={(e) => { e.preventDefault(); commit(); }}>
									<input aria-label="提交消息" value={message} maxLength={5000} placeholder="提交说明（Ctrl+Enter 提交）"
										disabled={mutating} onChange={(e) => setMessage(e.target.value)} onKeyDown={(e) => {
											if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); commit(); }
										}} />
									<button type="submit" className={`${css.primary} ${css.commitButton}`} disabled={commitDisabled}
										title="提交暂存的更改" aria-label="提交暂存的更改"><Icon glyph="check" /></button>
								</form>
							)}
							<div className={css.entries}>{fileGroup(true)}{fileGroup(false)}</div>
						</Partition>
					)}
					{visible.includes("时间线") && (
						<Partition title="时间线" open={!closed.includes("时间线")} toggle={() => toggle("时间线")} kind={css.timelinePart}
							tools={<>
								{writable && <>
									<Tool glyph="fetch" label="从所有远端抓取" disabled={locked || !repo.remotes.length} onClick={() => void fetchAll()} />
									<Tool glyph="pull" label={remote ? `从 ${remote} 拉取` : "拉取"} disabled={locked || !remote || !repo.branch || !!repo.files.length}
										onClick={() => void run("pull", remote)} />
									<Tool glyph="push" label={remote ? `推送到 ${remote}` : "配置远端"} disabled={locked || !repo.branch || !repo.head} onClick={push} />
								</>}
								<Tool glyph="refresh" label="刷新时间线" disabled={busy} onClick={reload} />
							</>}>
							<div className={css.entries}>
								{!graph.length && <p className={css.hint}>暂无提交记录</p>}
								{graph.map(({ commit: item, column, count, edges }, i) => {
									const x = (lane: number) => lane * 12 + 7;
									const color = (lane: number) => `hsl(${205 + lane * 67} 60% 57%)`;
									const enters = graph[i - 1]?.edges.some(({ to }) => to === column);
									return (
										<button type="button" key={item.id} className={css.graphRow}
											title={[item.title, item.refs, `${item.author} · ${item.date} · ${item.id.slice(0, 8)}`].filter(Boolean).join("\n")}
											onClick={() => onDiff(item.id, "show")}>
											<svg className={css.lanes} aria-hidden="true" width={Math.min(count * 12 + 3, 94)} height="26">
												{enters && <path d={`M${x(column)} 0 V13`} stroke={color(column)} />}
												{edges.map(({ from, to, branch }, e) => (
													<path key={e} d={`M${x(from)} ${branch ? 13 : 0} C${x(from)} 18 ${x(to)} 18 ${x(to)} 26`} fill="none" stroke={color(to)} />
												))}
												<circle cx={x(column)} cy="13" r="3.4" fill={color(column)} />
											</svg>
											<span className={css.fill}>{item.title}{item.author && <small className={css.author}> · {item.author}</small>}</span>
											{item.refs && <small className={css.ref}>{item.refs}</small>}
											<small className={css.hash}>{item.id.slice(0, 7)}</small>
										</button>
									);
								})}
							</div>
						</Partition>
					)}
				</div>
			)}
		</div>
	);
}
