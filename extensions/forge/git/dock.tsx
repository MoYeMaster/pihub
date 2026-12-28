import { Tooltip } from "@earendil-works/elanor-react";
import { type SessionId, pathBelow } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, INPUT_ENTRY, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ChatEntry, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { type AssistantMessage, type ConversationView, type EntryRecord, CheckIcon, ErrorLine, KeyboardArrowDownIcon, Menu, RefreshIcon, createPortal, plugin, useAction, useHeld, usePageSlot, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProjectGit } from "./contract.ts";
import type { GitDiff, ProjectFileTarget, ProjectScope, SidebarProps } from "./ui-contract.ts";
import "./dock.css";
import { GitSidebarPanel } from "./sidebar.tsx";
import { parsePatch, type PatchFile, type PatchHunk } from "./patch.ts";
import { gitMarks, markOf, type GitRow } from "./status.ts";
type Call = (op: string, path?: string, text?: string, version?: string, mutate?: boolean) => Promise<any>;
import css from "./dock.module.css";

type Location = { machine: MachineId; folder: string };
type Snapshot = { root: string; parentRoot?: string; empty?: boolean; head?: string; branch?: string; token?: string; writable: boolean;
	branches?: string[]; files?: GitRow[]; ignored?: string[] };
type Repo = Snapshot & Location;
const app = plugin("forge.git");
const maps = new WeakMap<Repo, ReturnType<typeof gitMarks>>();
function marksOf(repo: Repo) {
	const cached = maps.get(repo);
	if (cached) return cached;
	const marks = gitMarks(repo.files ?? [], repo.ignored ?? []);
	maps.set(repo, marks);
	return marks;
}
const State = app.pageSlot("dock-snapshot", { initial: null as Repo | null });
const Changed = app.pageSlot("dock-revision", { initial: 0 as number });
const withinRepo = (repo: Location & { root?: string }, path: string) =>
	(repo.root && pathBelow(repo.root, path) || pathBelow(repo.folder, path))?.join("/");

function useLocation(workspace: ProjectScope["workspace"]) {
	const defaults = useNearestDefaults(workspace);
	const location = defaults.kind === "ready" ? defaults.defaults?.location : undefined;
	return { defaults, location: location?.kind === "folder" ? location.location : undefined };
}

function useGit(workspace: ProjectScope["workspace"], location?: Location) {
	const held = useHeld(ProjectGit, location ? { workspace, machine: location.machine, folder: location.folder } : undefined, [] as const);
	const plain = held.kind === "ready" ? held.held.plain : undefined;
	const { run, overlap, pending, error } = useAction(held.kind === "ready" ? held.held : undefined);
	const [revision, change] = usePageSlot(Changed, workspace);
	const call: Call = useCallback(async (op, path = "", text = "", version = "", mutate = false) => {
		if (!plain) return;
		const input = { op, path, text, version };
		const result = mutate ? await run((ctx) => plain.apply(input, ctx)) : await overlap((ctx) => plain.query(input, ctx));
		if (result.kind !== "done") return;
		if (mutate) change((n) => n + 1);
		return JSON.parse(result.value);
	}, [plain, run, overlap, change]);
	const talk: Call = useCallback(async (op, path = "", text = "", version = "", mutate = false) => {
		if (!plain) return;
		const input = { op, path, text, version };
		const result = await overlap((ctx) => mutate ? plain.apply(input, ctx) : plain.query(input, ctx));
		if (result.kind === "done") return JSON.parse(result.value);
	}, [plain, overlap]);
	const bump = useCallback(() => change((n) => n + 1), [change]);
	return { call, talk, bump, pending, error, held, revision, ready: !!plain };
}

export function Watch({ workspace }: ProjectScope) {
	const { location } = useLocation(workspace);
	const [repo, save] = usePageSlot(State, workspace);
	const { call, ready, revision } = useGit(workspace, location);
	const machine = location?.machine;
	const folder = location?.folder;
	useEffect(() => () => save(null), [machine, folder, save]);
	useEffect(() => {
		if (!ready || !machine || !folder) return;
		let dead = false;
		let active = false;
		async function refresh() {
			if (dead || active || document.hidden) return;
			active = true;
			try {
				const snapshot: Snapshot | undefined = await call("snapshot");
				if (dead) return;
				save(snapshot ? { ...snapshot, machine: machine!, folder: folder! } : null);
			} finally { active = false; }
		}
		void refresh();
		const timer = setInterval(() => void refresh(), 6000);
		document.addEventListener("visibilitychange", refresh);
		return () => {
			dead = true;
			clearInterval(timer);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, [call, ready, revision, machine, folder, save]);
	useEffect(() => { if (!ready && repo) save(null); }, [ready, repo, save]);
	return null;
}

export function BranchIcon() {
	return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden="true">
		<circle cx="4.5" cy="3.1" r="1.6" /><circle cx="4.5" cy="12.8" r="1.6" /><circle cx="11.5" cy="4.5" r="1.6" />
		<path d="M4.5 4.7v6.5m0-1.4c0-3.3 7-.6 7-3.7" />
	</svg>;
}

export function Branch({ workspace, openSettings }: ProjectScope & { openSettings: () => void }) {
	const [repo] = usePageSlot(State, workspace);
	const [failure, setFailure] = useState<string>();
	const git = useGit(workspace, repo ?? undefined);
	if (!repo) return null;
	const uninitialized = !!repo.empty;
	const branchName = repo.branch || `分离 HEAD${repo.head ? ` · ${repo.head.slice(0, 8)}` : ""}`;
	const name = uninitialized ? "未初始化 Git" : branchName;
	const run = (op: "init" | "switch", branch = "") => {
		setFailure(undefined);
		void git.call(op, branch, "", repo.token, true).then((result) => {
			if (!result) setFailure(op === "init" ? "初始化 Git 仓库失败" : "分支切换失败");
		});
	};
	const dirty = !!repo.files?.length;
	const reason = !repo.writable ? "需要项目 Editor 权限" : dirty ? "切换前请提交或清理工作区更改" : "";
	return <>
		<Menu.Root>
			<Menu.Trigger className={`forge-ui-project-trigger ${css.branch}`}
				aria-label={repo.parentRoot ? `上级 Git 仓库：${name}` : uninitialized ? name : `切换 Git 分支：${name}`}
				title={repo.parentRoot ? `${name} · ${repo.parentRoot}` : name}>
				<BranchIcon /><span>{name}</span><KeyboardArrowDownIcon />
			</Menu.Trigger>
			<Menu.Portal><Menu.Positioner sideOffset={6} align="start"><Menu.Popup className="forge-ui-popup">
				{!repo.parentRoot && reason && <Menu.Item disabled>{reason}</Menu.Item>}
				{repo.parentRoot ? <><div className={css.parentMenu}>
					<strong>当前目录属于上级 Git 仓库</strong>
					<span>{repo.parentRoot}</span>
					<span>在「项目设置」中将目录改为仓库根目录后，即可切换分支及管理更改。</span>
				</div><Menu.Item onClick={openSettings}>打开项目设置…</Menu.Item></> : uninitialized ? <Menu.Item icon={<BranchIcon />} disabled={!repo.writable || git.pending || !git.ready}
					onClick={() => {
						if (window.confirm(`在 ${repo.root} 初始化 Git 仓库？不会自动暂存或提交文件。`)) run("init");
					}}>初始化 Git 仓库…</Menu.Item> : <>
					{!repo.branches?.length && <Menu.Item disabled>首次提交后可切换分支</Menu.Item>}
					{repo.branches?.map((branch) => <Menu.Item key={branch}
						disabled={!!reason || git.pending || !git.ready || branch === repo.branch}
						icon={branch === repo.branch ? <CheckIcon /> : <BranchIcon />}
						onClick={() => run("switch", branch)}>{branch}</Menu.Item>)}
				</>}
			</Menu.Popup></Menu.Positioner></Menu.Portal>
		</Menu.Root>
		{failure && <span className={css.branchError} role="alert"><ErrorLine text={git.error ?? failure} /></span>}
	</>;
}

const labels = { added: "Git：新增", deleted: "Git：删除", modified: "Git：修改", ignored: "Git：忽略" };
export function Badge({ workspace, machine, path }: ProjectFileTarget & { folder: boolean }) {
	const [repo] = usePageSlot(State, workspace);
	const relative = repo?.machine === machine ? withinRepo(repo, path) : undefined;
	const mark = relative && repo ? markOf(marksOf(repo), relative) : undefined;
	return mark ? <span className={css.badge} data-git-mark={mark} title={labels[mark]} aria-label={labels[mark]} role="img" /> : null;
}

export function Sync({ workspace, refresh }: ProjectScope & { refresh: () => void }) {
	const [repo] = usePageSlot(State, workspace);
	const [revision] = usePageSlot(Changed, workspace);
	const stamp = JSON.stringify([repo?.root, repo?.head, repo?.branch, revision]);
	const previous = useRef(stamp);
	useEffect(() => {
		if (previous.current !== stamp) { previous.current = stamp; refresh(); }
	}, [stamp, refresh]);
	return null;
}

function DiffIcon() {
	return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
		<path d="M6.4 2.5h-3v11h3m3.2-11h3v11h-3M7 6h2m-1-1v2m-1 3h2" />
	</svg>;
}

export function Toggle({ workspace, machine, path, active, toggle }: ProjectFileTarget & { active: boolean; toggle: () => void }) {
	const [repo] = usePageSlot(State, workspace);
	if (!active && (!repo || repo.empty || repo.parentRoot || repo.machine !== machine || !withinRepo(repo, path))) return null;
	const label = active ? "返回文件视图" : "查看 Git Diff";
	return <Tooltip.Root><Tooltip.Trigger render={<button type="button" className="forge-ui-icon" aria-label={label}
		aria-pressed={active} onClick={toggle}><DiffIcon /></button>} />
		<Tooltip.Portal><Tooltip.Positioner><Tooltip.Popup data-forge-tooltip="">{label}</Tooltip.Popup></Tooltip.Positioner></Tooltip.Portal>
	</Tooltip.Root>;
}

export function Diff(props: ProjectFileTarget | (ProjectScope & { change: GitDiff })) {
	const { workspace } = props;
	const { location } = useLocation(workspace);
	const [repo] = usePageSlot(State, workspace);
	const git = useGit(workspace, location);
	const [output, setOutput] = useState<string>();
	const [refresh, reload] = useState(0);
	const change = "change" in props ? props.change : undefined;
	const path = "path" in props && location?.machine === props.machine && location
		? withinRepo(location, props.path) ?? (repo?.folder === location.folder ? withinRepo(repo, props.path) : undefined)
		: change?.path;
	const mode = change?.mode;
	const op = !mode ? "file-diff" : mode === "show" ? "show" : mode.startsWith("all-") ? "diff-all" : "diff";
	const text = mode?.replace(/^all-/, "") ?? "";
	const { call, ready, revision } = git;
	const token = repo?.token;
	useEffect(() => {
		setOutput(undefined);
		if (!ready || path === undefined) return;
		let live = true;
		void call(op, path, text).then((result) => { if (live && result) setOutput(result.output); });
		return () => { live = false; };
	}, [call, ready, path, op, text, token, revision, refresh]);
	return <section className={css.diff} aria-label="Git Diff">
		<header><strong>Git Diff</strong><span title={path}>{path}</span>
			<button type="button" className="forge-ui-icon" aria-label="刷新 Diff" title="刷新 Diff" disabled={!ready || git.pending}
				onClick={() => reload((n) => n + 1)}><RefreshIcon /></button></header>
		<ErrorLine text={git.error} />
		{(!location || git.held.kind === "unavailable" || path === undefined) ? <p>当前文件没有可用的项目 Git 视图。</p>
			: git.held.kind === "failed" ? <ErrorLine text={git.held.error} />
			: output === undefined ? !git.error && <p>正在读取差异…</p>
			: !output ? <p>没有可显示的文本差异。</p>
			: <FormattedPatch output={output} />}
	</section>;
}

function IconTip({ label, children }: { label: string; children: ReactElement }) {
	return <Tooltip.Root><Tooltip.Trigger render={children} /><Tooltip.Portal><Tooltip.Positioner>
		<Tooltip.Popup data-forge-tooltip="">{label}</Tooltip.Popup>
	</Tooltip.Positioner></Tooltip.Portal></Tooltip.Root>;
}
function UndoIcon() {
	return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true">
		<path d="M6 3 2.6 6.2 6 9.4M3.2 6.2h5.3a4.3 4.3 0 1 1 0 8.6H6" />
	</svg>;
}
type DialogueReverts = { all?: boolean; files?: string[]; hunks?: string[] };
type PatchRevertActions = {
	pending?: boolean;
	reverts?: DialogueReverts;
	onFile?: (path: string) => void;
	onHunk?: (path: string, index: number) => void;
};
function PatchFileView({ file, actions }: { file: PatchFile; actions?: PatchRevertActions }) {
	const fileReverted = !!(actions?.reverts?.all || actions?.reverts?.files?.includes(file.path));
	return <section className={css.patchFile} data-status={file.status} data-reverted={fileReverted || undefined}>
		<header className={css.patchFileHead}>
			<span className={css.patchStatus} data-status={file.status}>{file.status}</span>
			<strong title={file.path}>{file.path}</strong>
			{file.status === "R" && file.oldPath && <small title={file.oldPath}>来自 {file.oldPath}</small>}
			<span className={css.patchFileCounts}>
				{file.binary ? <small>二进制</small> : <><span className={css.changeAdded}>+{count.format(file.additions)}</span><span className={css.changeRemoved}>-{count.format(file.deletions)}</span></>}
			</span>
			{actions?.onFile && (fileReverted
				? <span className={css.patchReverted}>已撤回</span>
				: <IconTip label="撤回此文件"><button type="button" className={css.patchRevertIcon} disabled={actions.pending}
					aria-label={`撤回文件：${file.path}`} onClick={() => actions.onFile?.(file.path)}><UndoIcon /></button></IconTip>)}
		</header>
		{file.binary && <div className={css.patchBinary}>二进制文件内容不同，无法在此显示文本差异。</div>}
		{file.hunks.map((hunk, index) => <PatchHunkView key={index} file={file} hunk={hunk} index={index} actions={actions}
			hunkReverted={fileReverted || !!actions?.reverts?.hunks?.includes(`${file.path}#${index}`)} />)}
	</section>;
}

function PatchHunkView({ file, hunk, index, actions, hunkReverted }: {
	file: PatchFile; hunk: PatchHunk; index: number; actions?: PatchRevertActions; hunkReverted: boolean;
}) {
	const canRevert = !!(actions?.onHunk && file.status === "M" && !hunkReverted);
	return <div className={css.patchHunk} data-reverted={hunkReverted || undefined}>
		<div className={css.patchHunkHead}>
			<span className={css.patchHunkLabel}>@@ -{hunk.oldStart},{hunk.oldCount} +{hunk.newStart},{hunk.newCount} @@{hunk.section ? ` ${hunk.section}` : ""}</span>
			{hunkReverted && <span className={css.patchReverted}>已撤回</span>}
		</div>
		<div className={css.patchRows}>
			{hunk.lines.map((line, i) => <div key={i} className={css.patchRow} data-kind={line.kind}>
				<span className={css.patchOld} aria-hidden="true">{line.kind === "add" || line.kind === "note" ? "" : line.oldLine}</span>
				<span className={css.patchNew} aria-hidden="true">{line.kind === "remove" || line.kind === "note" ? "" : line.newLine}</span>
				<span className={css.patchSign} aria-hidden="true">{line.kind === "add" ? "+" : line.kind === "remove" ? "-" : line.kind === "note" ? "\\" : " "}</span>
				<code>{line.text || " "}</code>
			</div>)}
		</div>
		{canRevert && <div className={css.hunkRevertCard}>
			<IconTip label="撤回此代码块"><button type="button" className={css.patchRevertIcon} disabled={actions?.pending}
				aria-label={`撤回代码块：${file.path} 第 ${index + 1} 块`}
				onClick={() => actions?.onHunk?.(file.path, index)}><UndoIcon /></button></IconTip>
		</div>}
	</div>;
}

function FormattedPatch({ output, actions }: { output: string; actions?: PatchRevertActions }) {
	const sections = useMemo(() => parsePatch(output), [output]);
	return <div className={css.patch}>
		{sections.map((section, index) => section.kind === "notice"
			? <div key={index} className={css.patchNotice}>{section.lines.map((line, i) => <div key={i}>{line || " "}</div>)}</div>
			: <PatchFileView key={index} file={section.file} actions={actions} />)}
	</div>;
}

type DialogueFile = { path: string; name: string; status: string; additions: number | null; deletions: number | null };
type DialogueSummary = { key: string; title?: string; files: DialogueFile[]; additions: number; deletions: number; reverts?: DialogueReverts };

type ChangeTarget = { readonly id: EntryRecord["id"]; readonly element: HTMLElement };
type ChangeRow = { readonly key: string; readonly anchor: string | undefined; readonly element: HTMLElement };
type ChangeTargets = {
	readonly entries: readonly ChangeTarget[];
	readonly runs: readonly { readonly time: number; readonly element: HTMLElement }[];
	readonly rows: readonly ChangeRow[];
};
const NO_TARGETS: ChangeTargets = { entries: [], runs: [], rows: [] };

function useChangeTargets(root: HTMLElement) {
	const [targets, setTargets] = useState<ChangeTargets>(NO_TARGETS);
	useEffect(() => {
		const collect = () => {
			const found = new Map<EntryRecord["id"], { element: HTMLElement; rank: number }>();
			const runs: { time: number; element: HTMLElement }[] = [];
			const rows: ChangeRow[] = [];
			const add = (id: EntryRecord["id"], element: HTMLElement, rank: number) => {
				if (!Number.isSafeInteger(id) || id < 1) return;
				const previous = found.get(id);
				if (!previous || previous.rank < rank) found.set(id, { element, rank });
			};
			for (const row of root.querySelectorAll<HTMLElement>("[data-row-key]")) {
				const anchor = row.dataset.scrollAnchor;
				const key = row.dataset.rowKey ?? "";
				rows.push({ key, anchor, element: row });
				const answer = row.querySelector<HTMLElement>('[data-transcript-answer="final"]');
				if (answer && anchor?.startsWith("entry:"))
					add(Number(anchor.slice("entry:".length)) as EntryRecord["id"], answer, 3);
				const direct = /^(?:stop|fail|th):(\d+)$/.exec(key);
				if (direct) add(Number(direct[1]) as EntryRecord["id"], row, 2);
				if (anchor?.startsWith("run:t:")) {
					const time = Number(anchor.slice("run:t:".length));
					if (Number.isFinite(time)) runs.push({ time, element: row });
				}
			}
			const entries = [...found].map(([id, { element }]) => ({ id, element }));
			setTargets((previous) => {
				const sameEntries = previous.entries.length === entries.length &&
					previous.entries.every((target, i) => target.id === entries[i]?.id && target.element === entries[i]?.element);
				const sameRuns = previous.runs.length === runs.length &&
					previous.runs.every((target, i) => target.time === runs[i]?.time && target.element === runs[i]?.element);
				const sameRows = previous.rows.length === rows.length &&
					previous.rows.every((row, i) => row.key === rows[i]?.key && row.anchor === rows[i]?.anchor && row.element === rows[i]?.element);
				return sameEntries && sameRuns && sameRows ? previous : { entries, runs, rows };
			});
		};
		const observer = new MutationObserver(collect);
		observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-scroll-anchor", "data-row-key", "data-transcript-answer"] });
		collect();
		return () => observer.disconnect();
	}, [root]);
	return targets;
}

function assistantMessage(entry: EntryRecord): AssistantMessage | undefined {
	if (entry.kind !== "pi.assistant") return undefined;
	return entry.model?.find((part) => part.role === "assistant") as AssistantMessage | undefined;
}
function isTurnEnd(entry: EntryRecord) {
	const message = assistantMessage(entry);
	if (!message) return false;
	// The transcript ends a turn with an answer, a stop or a failure (rows.ts assistantRows).
	if (message.stopReason === "aborted" || message.stopReason === "error") return true;
	return !message.content.some((part) => part.type === "toolCall");
}

function promptTextOf(entry: EntryRecord) {
	if (ChatEntry.is(entry)) return snippet(entry.data.said);
	if (entry.kind !== INPUT_ENTRY && entry.kind !== "pi.user") return "";
	const message = entry.model?.find((part) => part.role === "user");
	if (!message) return "";
	const content = message.content;
	const said = Array.isArray(content) && entry.kind === INPUT_ENTRY ? saidParts(content, entry) : content;
	const text = typeof said === "string" ? said
		: said?.flatMap((part) => part.type === "text" ? [part.text] : []).join(" ") ?? "";
	return snippet(text);
}
function snippet(value: string) {
	return value.trim().replace(/\s+/g, " ").slice(0, 180);
}
function isPromptEntry(entry: EntryRecord, conversation: ConversationKey) {
	if (entry.kind === "pi.reset" || entry.kind === "pi.assistant") return false;
	if (ChatEntry.is(entry)) return true;
	if (entry.kind === INPUT_ENTRY) {
		// The main conversation's prompts are people's; subagent reports and messages between agents continue its turn.
		return conversation === ROOT_MAIN ? inputAuthor(entry)?.kind === "person" : true;
	}
	if (entry.kind === "pi.user") return true;
	return entry.model?.some((message) => message.role === "user") ?? false;
}
const count = new Intl.NumberFormat();
const position = (value: number) => value.toLocaleString();
const titleForFile = (file: string) => `${file.split("/").at(-1) ?? file} · 对话更改`;

function ChangesCard({ summary, openTab, onRevertAll, onRevertFile, pending }: {
	summary: DialogueSummary;
	openTab: (file?: string, title?: string) => void;
	onRevertAll: () => void;
	onRevertFile: (path: string) => void;
	pending: boolean;
}) {
	const [expanded, setExpanded] = useState(false);
	const { files } = summary;
	const allReverted = !!summary.reverts?.all;
	return <div className={css.changeSummary} data-forge-change-summary={summary.key}>
		<div className={css.changeHeading}>
			<button type="button" className={css.changeToggle} aria-expanded={expanded} disabled={!files.length}
				onClick={() => setExpanded(!expanded)}>
				<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
					<path d="m6 3.5 4.5 4.5L6 12.5" />
				</svg>
				<span>{files.length} 个文件已更改</span>
				<span className={css.changeAdded}>+{count.format(summary.additions)}</span>
				<span className={css.changeRemoved}>-{count.format(summary.deletions)}</span>
			</button>
			{allReverted
				? <span className={css.changeReverted}>已撤回</span>
				: <IconTip label="撤回全部更改"><button type="button" className={css.changeOpen}
					aria-label="撤回全部更改" disabled={pending} onClick={onRevertAll}><UndoIcon /></button></IconTip>}
			{files.length > 0 && <Tooltip.Root><Tooltip.Trigger render={<button type="button" className={css.changeOpen}
				aria-label="在标签页中打开对话更改" onClick={() => openTab(undefined, "对话更改")}>
				<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" aria-hidden="true">
					<path d="M6.5 3.5h-3v9h9v-3M9 3.5h3.5V7M12.2 3.8 7.5 8.5" />
				</svg>
			</button>} /><Tooltip.Portal><Tooltip.Positioner><Tooltip.Popup data-forge-tooltip="">在标签页中查看</Tooltip.Popup></Tooltip.Positioner></Tooltip.Portal></Tooltip.Root>}
		</div>
		{expanded && <div className={css.changeFiles} role="list">
			{files.map((file) => {
				const reverted = allReverted || !!summary.reverts?.files?.includes(file.path);
				return <div className={css.changeFileRow} role="listitem" key={file.path}>
					<button type="button" className={css.changeFile} title={file.name} onClick={() => openTab(file.path, titleForFile(file.name))}>
						<span className={css.changeStatus} data-status={file.status}>{file.status}</span>
						<span className={css.changeName}>{file.name}</span>
						<span className={css.changeCounts}>
							{file.additions === null ? <small>二进制</small> : <><span className={css.changeAdded}>+{position(file.additions)}</span> <span className={css.changeRemoved}>-{position(file.deletions ?? 0)}</span></>}
						</span>
					</button>
					{reverted
						? <span className={css.changeFileReverted}>已撤回</span>
						: <IconTip label="撤回此文件"><button type="button" className={css.changeFileRevert} aria-label={`撤回 ${file.name}`} disabled={pending}
							onClick={() => onRevertFile(file.path)}><UndoIcon /></button></IconTip>}
				</div>;
			})}
		</div>}
	</div>;
}

function useTranscriptConversations(root: HTMLElement) {
	const [conversations, setConversations] = useState<ConversationKey[]>([]);
	useEffect(() => {
		const collect = () => {
			const next = [...new Set([...root.querySelectorAll<HTMLElement>("[data-transcript]")]
				.map((element) => element.dataset.transcript as ConversationKey | undefined)
				.filter((value): value is ConversationKey => !!value))];
			setConversations((previous) => previous.length === next.length && previous.every((value, i) => value === next[i])
				? previous : next);
		};
		const observer = new MutationObserver(collect);
		observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-transcript"] });
		collect();
		return () => observer.disconnect();
	}, [root]);
	return conversations;
}

export function ConversationChanges(props: { root: HTMLElement; session: SessionId; workspace?: ProjectScope["workspace"];
	open: (target: { record: string; file?: string; title?: string }) => void }) {
	const conversations = useTranscriptConversations(props.root);
	if (!props.workspace) return null;
	return <>{conversations.map((conversation) => <TrackedChanges key={conversation} {...props}
		workspace={props.workspace!} conversation={conversation} />)}</>;
}

function TrackedChanges({ root, session, workspace, open, conversation }: { root: HTMLElement; session: SessionId;
	workspace: ProjectScope["workspace"]; conversation: ConversationKey;
	open: (target: { record: string; file?: string; title?: string }) => void }) {
	const { location } = useLocation(workspace);
	const { talk, ready, bump, pending: busy } = useGit(workspace, location);
	const [reverting, setReverting] = useState<string>();
	async function revertFromChat(op: string, key: string, text: string, question: string) {
		if (busy || reverting || !window.confirm(question)) return;
		setReverting(key);
		const data = await talk(op, key, text, "", true);
		setReverting(undefined);
		if (data?.key) {
			setResults((previous) => ({ ...previous, [key]: data as DialogueSummary }));
			bump();
		} else window.alert("撤回失败，请检查当前文件内容后再试。");
	}
	const targets = useChangeTargets(root);
	const identity = `${session}:${conversation}`;
	const hold = useHeld(AgentConversation, { session, conversation }, ["view"] as const);
	const view = hold.kind === "ready" ? hold.held.data.view as ConversationView | null : undefined;
	const entries = view?.entries;
	const hasEntries = !!entries;
	const running = !!(view?.docs?.["pi.live"] as { run?: unknown } | undefined)?.run;
	const [results, setResults] = useState<Record<string, DialogueSummary>>({});
	const [pending, setPending] = useState<Set<string>>(() => new Set());
	const triedBaseline = useRef(new Set<string>());
	const triedFinish = useRef(new Set<string>());
	const orphanFinished = useRef(new Set<string>());
	const listed = useRef<string | undefined>(undefined);
	const talkRef = useRef(talk);
	talkRef.current = talk;
	const keyOf = useCallback((turn: EntryRecord["id"]) => `${identity}:${turn}`, [identity]);
	useEffect(() => {
		triedBaseline.current.clear();
		triedFinish.current.clear();
		orphanFinished.current.clear();
	}, [identity]);
	useEffect(() => {
		if (!ready || !hasEntries || !conversation) return;
		const marker = `${session}:${conversation}`;
		if (listed.current === marker) return;
		listed.current = marker;
		let live = true;
		void talkRef.current("dialogue-list").then((data) => {
			if (!live) return;
			if (!data) { if (listed.current === marker) listed.current = undefined; return; }
			setResults((previous) => ({ ...previous, ...Object.fromEntries((data.results as DialogueSummary[]).map((record) => [record.key, record])) }));
			setPending((previous) => new Set([...previous, ...(data.pending as string[])]));
		});
		return () => { live = false; };
	}, [ready, conversation, session, hasEntries]);
	const turn = useMemo(() => {
		const pairs = new Map<EntryRecord["id"], EntryRecord["id"]>();
		const unpaired: EntryRecord["id"][] = [];
		let prompt: EntryRecord["id"] | undefined;
		for (const entry of entries ?? []) {
			if (entry.kind === "pi.reset") {
				if (prompt !== undefined) { unpaired.push(prompt); prompt = undefined; }
				continue;
			}
			// A message sent while a turn is working steers that turn; once that turn is finished, a new message starts the next.
			if (isPromptEntry(entry, conversation)) {
				if (prompt === undefined) prompt = entry.id;
				else if (results[keyOf(prompt)]) { unpaired.push(prompt); prompt = entry.id; }
				continue;
			}
			if (isTurnEnd(entry) && prompt !== undefined) { pairs.set(entry.id, prompt); prompt = undefined; }
		}
		if (prompt !== undefined) unpaired.push(prompt);
		return { pairs, unpaired, active: prompt };
	}, [entries, results, keyOf, conversation]);
	const assistantTargets = useMemo(() => {
		const listed: ChangeTarget[] = [...targets.entries];
		const known = new Set(listed.map((target) => target.id));
		for (const entry of entries ?? []) {
			const message = assistantMessage(entry);
			if (!message || !isTurnEnd(entry) || known.has(entry.id)) continue;
			const run = targets.runs.find((candidate) => candidate.time === message.timestamp);
			if (run) listed.push({ id: entry.id, element: run.element });
		}
		return listed;
	}, [targets, entries]);
	useEffect(() => {
		if (!ready || !entries || !conversation || !running || turn.active === undefined) return;
		const key = keyOf(turn.active);
		if (triedBaseline.current.has(key)) return;
		triedBaseline.current.add(key);
		const source = entries.find((entry) => entry.id === turn.active);
		const title = source ? promptTextOf(source) : "";
		void talk("dialogue-baseline", key, title, undefined, true).then((data) => {
			if (data?.tracked) setPending((previous) => new Set(previous).add(key));
		});
	}, [ready, entries, conversation, running, turn.active, talk, keyOf]);
	const finishing = useRef(false);
	useEffect(() => {
		if (!ready || !entries || !conversation || running || finishing.current) return;
		const prefix = identity + ":";
		const finish = new Set<string>();
		const orphaned = new Set<string>();
		const paired = new Set([...turn.pairs.values(), ...turn.unpaired]);
		for (const prompt of paired) {
			const key = keyOf(prompt);
			if (pending.has(key)) finish.add(key);
		}
		const pendingTurns = [...pending].flatMap((key) => {
			if (!key.startsWith(prefix) || results[key]) return [];
			const turn = Number(key.slice(prefix.length)) as EntryRecord["id"];
			return Number.isSafeInteger(turn) && turn > 0 ? [{ key, turn }] : [];
		}).sort((left, right) => left.turn - right.turn);
		const claimed = new Set<EntryRecord["id"]>();
		for (const target of assistantTargets.filter(({ id }) => !turn.pairs.has(id)).sort((left, right) => left.id - right.id)) {
			const orphan = pendingTurns.findLast(({ key, turn }) =>
				!claimed.has(turn) && !paired.has(turn) && turn < target.id && !results[key]);
			if (!orphan) continue;
			claimed.add(orphan.turn);
			finish.add(orphan.key);
			orphaned.add(orphan.key);
		}
		const keys = [...finish].filter((key) => !triedFinish.current.has(key))
			.map((key) => ({ key, orphan: orphaned.has(key) }));
		if (!keys.length) return;
		finishing.current = true;
		void (async () => {
			try {
				for (const { key, orphan } of keys) {
					triedFinish.current.add(key);
					const data = await talk("dialogue-finish", key, "", undefined, true);
					if (data === undefined) { triedFinish.current.delete(key); continue; }
					if (orphan) orphanFinished.current.add(key);
					setPending((previous) => {
						if (!previous.has(key)) return previous;
						const next = new Set(previous);
						next.delete(key);
						return next;
					});
					if (data?.key) {
						setResults((previous) => ({ ...previous, [data.key]: data }));
						bump();
					}
				}
			} finally {
				finishing.current = false;
			}
		})();
	}, [ready, entries, conversation, running, identity, assistantTargets, turn, pending, results, talk, keyOf, bump]);
	const unpairedTargets = useMemo(() => {
		const promptIds = [...turn.pairs.values(), ...turn.unpaired].sort((left, right) => left - right);
		const used = (row: ChangeRow) => row.key !== "edge" && !row.key.startsWith("head:");
		const previousRow = (end: number) => {
			for (let i = end - 1; i >= 0; i--) if (used(targets.rows[i]!)) return targets.rows[i]!.element;
			return undefined;
		};
		return turn.unpaired.flatMap((prompt) => {
			const key = keyOf(prompt);
			const summary = results[key];
			if (!summary?.files.length) return [];
			const next = promptIds.find((id) => id > prompt);
			let element: HTMLElement | undefined;
			if (next === undefined) element = previousRow(targets.rows.length);
			else {
				const boundary = targets.rows.findIndex((row) => row.anchor === `entry:${next}`);
				if (boundary > 0) element = previousRow(boundary);
			}
			return element ? [{ key, element, summary }] : [];
		});
	}, [turn, results, keyOf, targets.rows]);
	const cards: { key: string; element: HTMLElement; id: string; summary: DialogueSummary }[] = [];
	const seen = new Set<string>();
	for (const { element, id } of assistantTargets) {
		const prompt = turn.pairs.get(id);
		const key = prompt === undefined ? undefined : keyOf(prompt);
		const summary = key ? results[key] : undefined;
		if (!key || !summary || !summary.files.length) continue;
		const meta = `dialogue-files:${id}`;
		seen.add(key);
		cards.push({ key, element, id: meta, summary });
	}
	const pairedPrompts = new Set([...turn.pairs.values(), ...turn.unpaired]);
	const orphans = [...orphanFinished.current].flatMap((key) => {
		const summary = results[key];
		if (!summary?.files.length || pairedPrompts.has(Number(key.slice(identity.length + 1)) as EntryRecord["id"]) || seen.has(key)) return [];
		return [[key, summary] as const];
	}).sort(([left], [right]) => Number(left.slice(identity.length + 1)) - Number(right.slice(identity.length + 1)));
	const unmatched = assistantTargets.filter(({ id }) => !turn.pairs.has(id)).sort((left, right) => left.id - right.id);
	for (const { element, id } of unmatched) {
		const orphan = orphans.findLast(([key]) => !seen.has(key) && Number(key.slice(identity.length + 1)) < id);
		if (!orphan) continue;
		seen.add(orphan[0]);
		cards.push({ key: orphan[0], element, id: `dialogue-files:${id}`, summary: orphan[1] });
	}
	for (const { key, element, summary } of unpairedTargets) {
		if (seen.has(key)) continue;
		seen.add(key);
		cards.push({ key, element, id: `dialogue-files:${key}`, summary });
	}
	return cards.map(({ key, element, id, summary }) => {
		const busyCard = busy || reverting === key;
		return createPortal(<ChangesCard key={key} summary={summary} pending={busyCard}
			openTab={(file, title) => open({ record: key, ...(file ? { file } : {}), ...(title ? { title } : {}) })}
			onRevertAll={() => void revertFromChat("dialogue-revert-all", key, "",
				"撤回这段对话修改的全部文件？文件会恢复为对话开始前的版本，对话之后的修改也会被覆盖。")}
			onRevertFile={(path) => void revertFromChat("dialogue-revert-file", key, path,
				`撤回对话对 ${path} 的修改？当前文件会恢复为对话开始前的版本，对话之后的修改也会被覆盖。`)} />,
			element, id);
	});
}

export function ConversationDiff({ workspace, record, file }: { workspace: ProjectScope["workspace"]; record: string; file?: string }) {
	const { location } = useLocation(workspace);
	const git = useGit(workspace, location);
	const [output, setOutput] = useState<string>();
	const [reverts, setReverts] = useState<DialogueReverts>({});
	const [working, setWorking] = useState(false);
	const [refresh, reload] = useState(0);
	useEffect(() => {
		if (!git.ready || !location) return;
		let live = true;
		void git.talk("dialogue-diff", record, file ?? "").then((data) => {
			if (!live || !data) return;
			setOutput(data.output);
			setReverts(data.reverts ?? {});
		});
		return () => { live = false; };
	}, [git.talk, git.ready, location, record, file, refresh]);
	const busy = working || !!git.pending;
	async function revert(op: string, text: string, question: string) {
		if (busy || !window.confirm(question)) return;
		setWorking(true);
		try {
			const data = await git.talk(op, record, text, "", true);
			if (data?.key) { setReverts(data.reverts ?? {}); git.bump(); }
		} finally { setWorking(false); }
	}
	const revertFile = (path: string) => void revert("dialogue-revert-file", path,
		`撤回对话对 ${path} 的修改？当前文件会恢复为对话开始前的版本，对话之后的修改也会被覆盖。`);
	const revertAll = () => void revert("dialogue-revert-all", "",
		"撤回这段对话修改的全部文件？文件会恢复为对话开始前的版本，对话之后的修改也会被覆盖。");
	const revertHunk = (path: string, index: number) => void revert("dialogue-revert-hunk", JSON.stringify({ file: path, hunk: index }),
		`撤回 ${path} 的这个代码块？只恢复这一块，其他更改不受影响。`);
	const currentReverted = !!(reverts.all || (file && reverts.files?.includes(file)));
	return <section className={css.diff} aria-label="对话更改">
		<header><strong>对话更改</strong><span title={file}>{file ?? "全部文件"}</span>
			{currentReverted
				? <span className={css.patchReverted}>{reverts.all ? "已全部撤回" : "已撤回"}</span>
				: <IconTip label={file ? "撤回此文件" : "撤回全部更改"}><button type="button" className={css.patchRevertIcon} disabled={!git.ready || busy}
					aria-label={file ? "撤回此文件" : "撤回全部更改"}
					onClick={() => file ? revertFile(file) : revertAll()}><UndoIcon /></button></IconTip>}
			<button type="button" className="forge-ui-icon" aria-label="刷新对话差异" title="刷新对话差异"
				disabled={!git.ready || busy} onClick={() => reload((n) => n + 1)}><RefreshIcon /></button></header>
		<ErrorLine text={git.error} />
		{!location ? <p>当前项目没有可用的 Git 目录。</p>
			: git.held.kind === "failed" ? <ErrorLine text={git.held.error} />
			: output === undefined ? !git.error && <p>正在读取差异…</p>
			: !output ? <p>没有可显示的文本差异。</p>
			: <FormattedPatch output={output} actions={{ pending: busy, reverts,
				onFile: file ? undefined : revertFile, onHunk: revertHunk }} />}
	</section>;
}

function OpenInTabIcon() {
	return <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" aria-hidden="true">
		<path d="M6.5 3.5h-3v9h9v-3M9 3.5h3.5V7M12.2 3.8 7.5 8.5" />
	</svg>;
}

function dialogueMeta(key: string) {
	const cut = key.lastIndexOf(":");
	const identity = cut < 0 ? key : key.slice(0, cut);
	const turn = cut < 0 ? "" : key.slice(cut + 1);
	const sep = identity.indexOf(":");
	const session = (sep < 0 ? identity : identity.slice(0, sep)) as SessionId;
	const conversation = sep < 0 ? "" : identity.slice(sep + 1);
	return { identity, session, conversation, turn };
}

type PanelRecord = {
	readonly key: string;
	readonly title?: string;
	readonly turn: EntryRecord["id"];
	readonly ordinal: number;
	readonly files: readonly DialogueFile[];
	readonly additions: number;
	readonly deletions: number;
	readonly reverts: DialogueReverts;
};

type PanelConversation = {
	readonly identity: string;
	readonly session: SessionId;
	readonly conversation: string;
	readonly turns: readonly PanelRecord[];
	readonly additions: number;
	readonly deletions: number;
};
type ConversationTotal = { readonly additions: number; readonly deletions: number };

function dialogueGroups(summaries: readonly DialogueSummary[], dirty: ReadonlySet<string>,
	totals: ReadonlyMap<string, ConversationTotal>): PanelConversation[] {
	const rows = summaries.flatMap((summary) => {
		if (summary.reverts?.all) return [];
		const files = summary.files.filter((file) => dirty.has(file.path) && !summary.reverts?.files?.includes(file.path));
		if (!files.length) return [];
		const meta = dialogueMeta(summary.key);
		const additions = files.reduce((sum, file) => sum + (file.additions ?? 0), 0);
		const deletions = files.reduce((sum, file) => sum + (file.deletions ?? 0), 0);
		return [{ summary, files, additions, deletions, meta }];
	});
	rows.sort((left, right) => left.meta.identity.localeCompare(right.meta.identity) ||
		(Number(left.meta.turn) || 0) - (Number(right.meta.turn) || 0));
	const groups = new Map<string, { identity: string; session: SessionId; conversation: string; rows: typeof rows }>();
	for (const row of rows) {
		const group = groups.get(row.meta.identity);
		if (group) group.rows.push(row);
		else groups.set(row.meta.identity, {
			identity: row.meta.identity, session: row.meta.session, conversation: row.meta.conversation, rows: [row],
		});
	}
	return [...groups.values()].map(({ identity, session, conversation, rows: turns }) => {
		const total = totals.get(identity);
		return {
			identity, session, conversation,
			additions: total?.additions ?? turns.reduce((sum, row) => sum + row.additions, 0),
			deletions: total?.deletions ?? turns.reduce((sum, row) => sum + row.deletions, 0),
			turns: turns.map(({ summary, files, additions, deletions, meta }, index) => ({
				key: summary.key, ...(summary.title ? { title: summary.title } : {}),
				turn: Number(meta.turn) as EntryRecord["id"], ordinal: index + 1,
				files, additions, deletions, reverts: summary.reverts ?? {},
			})),
		};
	});
}

export function ChangesPanel(props: SidebarProps) {
	const { defaults, location } = useLocation(props.workspace);
	if (defaults.kind === "failed") return <ErrorLine text={defaults.error} />;
	if (!location) return <p className={css.panelNote}>{defaults.kind === "ready" ? "请先为项目指定 Git 根目录。" : "正在读取项目目录…"}</p>;
	return <ChangesBrowser key={JSON.stringify([location.machine, location.folder])} {...props} location={location} />;
}

function ChangesBrowser({ workspace, location, openConversationDiff }: SidebarProps & { location: Location }) {
	const git = useGit(workspace, location);
	const [data, setData] = useState<{
		summaries: readonly DialogueSummary[]; dirty: ReadonlySet<string>; writable: boolean;
		totals: ReadonlyMap<string, ConversationTotal>;
	}>();
	const [failure, setFailure] = useState<string>();
	const [manual, reload] = useState(0);
	useEffect(() => {
		if (!git.ready) return;
		let dead = false;
		let active = false;
		const refresh = async () => {
			if (dead || active || document.hidden) return;
			active = true;
			try {
				const snapshot = await git.talk("snapshot");
				if (dead || !snapshot) return;
				const rows = Array.isArray(snapshot.files) ? snapshot.files as { file: string }[] : [];
				let summaries: DialogueSummary[] | undefined = [];
				let totals = new Map<string, ConversationTotal>();
				if (!snapshot.empty) {
					summaries = (await git.talk("dialogue-list"))?.results as DialogueSummary[] | undefined;
					const overview = await git.talk("dialogue-conversations") as
						{ conversations?: readonly ({ identity: string } & ConversationTotal)[] } | undefined;
					if (dead || summaries === undefined || overview === undefined) return;
					totals = new Map((overview.conversations ?? []).map((item) => [item.identity, {
						additions: item.additions, deletions: item.deletions,
					}]));
				}
				if (dead || summaries === undefined) return;
				setData({
					summaries,
					dirty: new Set(rows.map((row) => row.file)),
					writable: !!snapshot.writable,
					totals,
				});
				setFailure(undefined);
			} catch (error) {
				if (!dead) setFailure(error instanceof Error ? error.message : String(error));
			} finally {
				active = false;
			}
		};
		void refresh();
		const timer = setInterval(() => void refresh(), 4000);
		const visible = () => void refresh();
		document.addEventListener("visibilitychange", visible);
		return () => {
			dead = true;
			clearInterval(timer);
			document.removeEventListener("visibilitychange", visible);
		};
	}, [git.ready, git.talk, git.revision, manual]);
	const groups = useMemo(() => dialogueGroups(data?.summaries ?? [], data?.dirty ?? new Set<string>(),
		data?.totals ?? new Map<string, ConversationTotal>()), [data]);
	const writable = !!data?.writable;
	const error = failure ?? git.error ?? (git.held.kind === "failed" ? git.held.error : undefined);
	return <div className={css.changesBrowser} data-forge-changes-browser="">
		<div className={css.browserBar}>
			<span>未提交更改 · 按对话</span>
			<IconTip label="刷新对话更改"><button type="button" className="forge-ui-icon" aria-label="刷新对话更改"
				disabled={!git.ready || !!git.pending} onClick={() => reload((value) => value + 1)}><RefreshIcon /></button></IconTip>
		</div>
		<ErrorLine text={error} />
		{git.held.kind === "failed" ? null
			: !git.ready ? <p className={css.panelNote}>{git.held.kind === "unavailable" ? "需要项目访问和机器使用权限。" : "正在连接项目机器…"}</p>
			: !data ? (!error && <p className={css.panelNote}>正在读取未提交更改…</p>)
			: groups.length === 0 ? <p className={css.panelNote}>没有未提交的对话更改。</p>
			: <div className={css.browserList}>{groups.map((group) => <ConversationGroup key={group.identity} conversation={group}
				talk={git.talk} writable={writable} pending={!!git.pending} openConversationDiff={openConversationDiff}
				onChanged={git.bump} />)}</div>}
	</div>;
}

function ConversationGroup({ conversation, talk, writable, pending, openConversationDiff, onChanged }: {
	conversation: PanelConversation;
	talk: Call;
	writable: boolean;
	pending: boolean;
	openConversationDiff?: SidebarProps["openConversationDiff"];
	onChanged: () => void;
}) {
	const [open, setOpen] = useState(false);
	const held = useWorkspace(conversation.session, ["info"] as const);
	const main = useMainConversation(conversation.session);
	const name = held.kind === "ready" ? held.held.data.info.name || "对话" : "对话";
	const branch = main.kind === "ready" && main.main !== conversation.conversation ? " · 分支 " + conversation.conversation : "";
	const title = name + branch;
	const additions = conversation.additions;
	const deletions = conversation.deletions;
	return <section className={css.conversationGroup} data-forge-change-conversation={conversation.identity}>
		<div className={css.groupHeader}>
			<button type="button" className={css.groupToggle} aria-expanded={open} onClick={() => setOpen(!open)}>
				<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
					<path d="m6 3.5 4.5 4.5L6 12.5" />
				</svg>
				<span className={css.groupName} title={title}>{name}{branch}</span>
				<span className={css.groupCounts}>
					<span className={css.changeAdded}>+{count.format(additions)}</span>
					<span className={css.changeRemoved}>-{count.format(deletions)}</span>
				</span>
			</button>
		</div>
		{open && <div className={css.turnList}>
			{conversation.turns.map((turn) => <DialogueGroup key={turn.key} record={turn} session={conversation.session}
				conversation={conversation.conversation as ConversationKey} title={title}
				talk={talk} writable={writable} pending={pending} openConversationDiff={openConversationDiff}
				onChanged={onChanged} />)}
		</div>}
	</section>;
}

function usePromptTitle(session: SessionId, conversation: ConversationKey, turn: EntryRecord["id"], known?: string) {
	const hold = useHeld(AgentConversation, known ? undefined : { session, conversation }, ["view"] as const);
	const feed = !known && hold.kind === "ready" ? hold.held.can.read : undefined;
	const { overlap } = useAction(feed);
	const [loaded, setLoaded] = useState<string>();
	useEffect(() => {
		if (known || hold.kind !== "ready" || !feed) return;
		const view = hold.held.data.view as ConversationView | null;
		const existing = view?.entries.find((entry) => entry.id === turn);
		if (existing) {
			const text = promptTextOf(existing);
			if (text) setLoaded(text);
			return;
		}
		let live = true;
		void overlap((ctx) => feed.entries({ minEntry: turn, maxEntry: turn, order: "ascending", limit: 1 }, ctx)).then((result) => {
			if (!live || result.kind !== "done") return;
			const entry = (result.value.items as readonly EntryRecord[])[0];
			if (!entry) return;
			const text = promptTextOf(entry);
			if (text) setLoaded(text);
		});
		return () => { live = false; };
	}, [known, hold, feed, overlap, turn]);
	return known || loaded;
}

function DialogueGroup({ record, session, conversation, title, talk, writable, pending, openConversationDiff, onChanged }: {
	record: PanelRecord;
	session: SessionId;
	conversation: ConversationKey;
	title: string;
	talk: Call;
	writable: boolean;
	pending: boolean;
	openConversationDiff?: SidebarProps["openConversationDiff"];
	onChanged: () => void;
}) {
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	const [version, setVersion] = useState(0);
	const promptTitle = usePromptTitle(session, conversation, record.turn, record.title);
	const label = record.title || promptTitle || "对话更改";
	const locked = pending || busy;
	async function act(op: string, text: string, question: string) {
		if (!writable || locked || !window.confirm(question)) return;
		setBusy(true);
		try {
			const result = await talk(op, record.key, text, "", true);
			if (result?.key) {
				setVersion((value) => value + 1);
				onChanged();
			} else window.alert("撤回失败，请检查当前文件内容后再试。");
		} finally {
			setBusy(false);
		}
	}
	const revertAll = () => void act("dialogue-revert-all", "",
		"撤回这段对话修改的全部文件？文件会恢复为对话开始前的版本，对话之后的修改也会被覆盖。");
	const revertFile = (path: string) => void act("dialogue-revert-file", path,
		"撤回对话对 " + path + " 的修改？当前文件会恢复为对话开始前的版本，对话之后的修改也会被覆盖。");
	const revertHunk = (path: string, index: number) => void act("dialogue-revert-hunk", JSON.stringify({ file: path, hunk: index }),
		"撤回 " + path + " 的这个代码块？只恢复这一块，其他更改不受影响。");
	return <section className={css.turnGroup} data-forge-change-group={record.key}>
		<div className={css.groupHeader}>
			<button type="button" className={css.groupToggle} aria-expanded={open} onClick={() => setOpen(!open)}>
				<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
					<path d="m6 3.5 4.5 4.5L6 12.5" />
				</svg>
				<span className={css.groupName} title={label}>{label}</span>
				<span className={css.groupCounts}>
					<span className={css.changeAdded}>+{count.format(record.additions)}</span>
					<span className={css.changeRemoved}>-{count.format(record.deletions)}</span>
				</span>
			</button>
			{writable && <IconTip label="撤回这段对话的全部更改"><button type="button" className={css.changeOpen}
				aria-label="撤回这段对话的全部更改" disabled={locked} onClick={revertAll}><UndoIcon /></button></IconTip>}
			<IconTip label="在新标签页打开对话更改"><button type="button" className={css.changeOpen}
				aria-label="在新标签页打开对话更改" disabled={!openConversationDiff}
				onClick={() => openConversationDiff?.({ record: record.key, title: label + " · 对话更改" })}><OpenInTabIcon /></button></IconTip>
		</div>
		{open && <div className={css.groupFiles} role="list">
			{record.files.map((file) => <DialogueFileRow key={file.path} record={record.key} file={file}
				talk={talk} writable={writable} pending={locked} version={version}
				openConversationDiff={openConversationDiff} onRevertFile={revertFile} onRevertHunk={revertHunk} />)}
		</div>}
	</section>;
}

function DialogueFileRow({ record, file, talk, writable, pending, version, openConversationDiff, onRevertFile, onRevertHunk }: {
	record: string;
	file: DialogueFile;
	talk: Call;
	writable: boolean;
	pending: boolean;
	version: number;
	openConversationDiff?: SidebarProps["openConversationDiff"];
	onRevertFile: (path: string) => void;
	onRevertHunk: (path: string, index: number) => void;
}) {
	const [open, setOpen] = useState(false);
	const counts = file.additions === null
		? <small>二进制</small>
		: <><span className={css.changeAdded}>+{position(file.additions)}</span> <span className={css.changeRemoved}>-{position(file.deletions ?? 0)}</span></>;
	return <div className={css.fileBlock} role="listitem" data-forge-change-file={file.path}>
		<div className={css.changeFileRow}>
			<button type="button" className={css.fileToggle} aria-expanded={open} title={file.path} onClick={() => setOpen(!open)}>
				<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
					<path d="m6 3.5 4.5 4.5L6 12.5" />
				</svg>
				<span className={css.changeStatus} data-status={file.status}>{file.status}</span>
				<span className={css.changeName}>{file.name}</span>
				<span className={css.changeCounts}>{counts}</span>
			</button>
			<IconTip label="在新标签页打开文件差异"><button type="button" className={css.changeOpen}
				aria-label={"在新标签页打开 " + file.name + " 的差异"} disabled={!openConversationDiff}
				onClick={() => openConversationDiff?.({ record, file: file.path, title: file.name + " · 对话更改" })}><OpenInTabIcon /></button></IconTip>
			{writable && <IconTip label="撤回此文件"><button type="button" className={css.changeOpen}
				aria-label={"撤回 " + file.name} disabled={pending} onClick={() => onRevertFile(file.path)}><UndoIcon /></button></IconTip>}
		</div>
		{open && <DialogueFileDiff talk={talk} record={record} file={file.path} version={version} pending={pending}
			onRevertHunk={onRevertHunk} />}
	</div>;
}

function DialogueFileDiff({ talk, record, file, version, pending, onRevertHunk }: {
	talk: Call;
	record: string;
	file: string;
	version: number;
	pending: boolean;
	onRevertHunk: (path: string, index: number) => void;
}) {
	const [state, setState] = useState<{ output?: string; reverts?: DialogueReverts; failed?: boolean }>();
	useEffect(() => {
		let live = true;
		void talk("dialogue-diff", record, file).then((data) => {
			if (!live) return;
			setState(data ? { output: data.output, reverts: data.reverts ?? {} } : { failed: true });
		});
		return () => { live = false; };
	}, [talk, record, file, version]);
	return <div className={css.fileDiff}>
		{state === undefined ? <p className={css.panelNote}>正在读取差异…</p>
			: state.failed ? <p className={css.panelNote}>无法读取差异。</p>
			: !state.output ? <p className={css.panelNote}>没有可显示的文本差异。</p>
			: <FormattedPatch output={state.output} actions={{ pending, reverts: state.reverts ?? {}, onHunk: onRevertHunk }} />}
	</div>;
}

export function Sidebar(props: SidebarProps) {
	const { defaults, location } = useLocation(props.workspace);
	if (defaults.kind === "failed") return <ErrorLine text={defaults.error} />;
	if (!location) return <p className="forge-ui-project-status">{defaults.kind === "ready" ? "请先为项目指定 Git 根目录。" : "正在读取项目目录…"}</p>;
	return <SidebarRepo key={JSON.stringify([location.machine, location.folder])} {...props} location={location} />;
}

function SidebarRepo({ workspace, openDiff, location }: SidebarProps & { location: Location }) {
	const git = useGit(workspace, location);
	const [repo] = usePageSlot(State, workspace);
	const invoke = git.call;
	const call: Call = useCallback((op, ...args) => invoke(op === "status" ? "project-status" : op, ...args), [invoke]);
	if (git.held.kind === "failed") return <ErrorLine text={git.held.error} />;
	if (!git.ready) return <p className="forge-ui-project-status">{git.held.kind === "unavailable" ? "需要项目访问和机器使用权限。" : "正在连接项目机器…"}</p>;
	return <div className={css.sidebarHost}><ErrorLine text={git.error} /><GitSidebarPanel call={call} pending={git.pending} revision={`${git.revision}:${repo?.token ?? ""}`}
		writable={!!repo?.writable && repo.machine === location.machine && repo.folder === location.folder}
		onDiff={(path, mode) => openDiff({ path, mode })} /></div>;
}
