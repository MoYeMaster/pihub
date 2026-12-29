import { Button } from "@earendil-works/elanor-react";
import { appendedPath, idOf, pathBelow, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Machine, type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Files, FolderListing } from "@earendil-works/pi-roam/v1/files";
import {
	ChevronRightIcon,
	DeleteIcon,
	DescriptionIcon,
	EditIcon,
	ErrorLine,
	FolderIcon,
	RefreshIcon,
	SheetFrame,
	useAction,
	useComponent,
	useHeld,
	usePageSlot,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { ProjectFileWrites } from "@earendil-works/pi-roam/v1/web/coding";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { createContext, type DragEvent, useContext, useEffect, useRef, useState } from "react";
import { type DockZone, useDockZoom, visibleDockZone } from "./dock-splitter.tsx";
import { SidebarFileOperations } from "./file-creation.ts";
import { useProjectGit } from "./git-workbench.tsx";
import { useProjectTabs } from "./project-tabs.tsx";
import { ui } from "./settings.tsx";
import { fileMention, SidebarReferenceButton, useAddToChatOption } from "./sidebar-chat.tsx";
import { InlineSidebarName, SidebarContextMenu, type SidebarOption, SidebarRowMenu } from "./sidebar-menu.tsx";
import { HoverTip } from "./tooltip.tsx";

export const filesSectionId = "forge.ui.files";
type Kind = "file" | "folder";
type Entry = { directory: string; name: string; path: string; kind: Kind };
type Editor = { kind: Kind; directory: string } | { kind: "rename"; entry: Entry };
type Clipboard = { mode: "copy" | "move"; entry: Entry };
type ToolbarCommand = Kind | "refresh";
const sourceOf = ({ directory, name }: Entry) => ({ directory, name });

const ToolState = ui.pageSlot("file-tools-state", { initial: null as { writable: boolean } | null });
const ToolRequest = ui.pageSlot("file-tools-request", { initial: null as { command: ToolbarCommand } | null });
const ExpandedFolder = ui.pageSlot("file-expanded-folder", { initial: false as boolean });
const LastFolder = ui.pageSlot("file-last-folder", {
	initial: null as string | null,
	stored: { version: 1, parse: (value) => (typeof value === "string" ? value : null) },
});

export function FileToolbar({ workspace }: { workspace: WorkspaceId }) {
	const [state] = usePageSlot(ToolState, workspace);
	const [, request] = usePageSlot(ToolRequest, workspace);
	return (
		<>
			<HoverTip text="新建文件夹">
				<button
					className="forge-ui-icon"
					type="button"
					aria-label="新建文件夹"
					disabled={!state?.writable}
					onClick={() => request({ command: "folder" })}
				>
					<FolderIcon />
				</button>
			</HoverTip>
			<HoverTip text="新建文件">
				<button
					className="forge-ui-icon"
					type="button"
					aria-label="新建文件"
					disabled={!state?.writable}
					onClick={() => request({ command: "file" })}
				>
					<DescriptionIcon />
				</button>
			</HoverTip>
			<HoverTip text="刷新文件管理">
				<button
					className="forge-ui-icon"
					type="button"
					aria-label="刷新文件管理"
					disabled={!state}
					onClick={() => request({ command: "refresh" })}
				>
					<RefreshIcon />
				</button>
			</HoverTip>
		</>
	);
}

export function ProjectFiles({ workspace }: { workspace: WorkspaceId }) {
	const defaults = useNearestDefaults(workspace);
	const devices = useThings(workspace, { kind: ThisDevice });
	const location = defaults.kind === "ready" ? defaults.defaults?.location : undefined;
	const localDevice = devices.kind === "ready" ? devices.rows.at(-1) : undefined;
	const machine =
		location?.kind === "folder"
			? location.location.machine
			: location?.kind === "scratch"
				? location.machine
				: localDevice
					? idOf(Machine, localDevice)
					: undefined;
	const files = useHeld(Files, machine ? { workspace, machine } : undefined, ["home"] as const);
	const home = files.kind === "ready" ? files.held.data.home : undefined;
	const folder =
		location?.kind === "folder" ? location.location.folder : home?.kind === "found" ? home.home : undefined;
	if (defaults.kind === "failed" || files.kind === "failed") {
		return (
			<ErrorLine
				text={defaults.kind === "failed" ? defaults.error : files.kind === "failed" ? files.error : undefined}
			/>
		);
	}
	if (!machine || !folder) {
		return (
			<p className="forge-ui-project-status">
				{files.kind === "unavailable" || home?.kind === "failed" ? "无法读取当前项目目录。" : "正在读取项目目录…"}
			</p>
		);
	}
	return <FileTree key={`${machine}:${folder}`} workspace={workspace} machine={machine} folder={folder} />;
}

const Tree = createContext<ReturnType<typeof useFileTree> | null>(null);

function useFileTree(workspace: WorkspaceId, machine: MachineId, folder: string) {
	const available = useComponent(ProjectFileWrites);
	const files = useHeld(SidebarFileOperations, available ? { workspace, machine } : undefined, [] as const);
	const writer = files.kind === "ready" ? files.held : undefined;
	const action = useAction(writer);
	const git = useProjectGit();
	const [zoom] = useDockZoom(workspace);
	const tabs = useProjectTabs(workspace);
	const sessionTabs = useProjectTabs(workspace, "session");
	const updateTabs = (source: string, destination?: string) => {
		tabs.updateFileLocation(machine, source, destination);
		sessionTabs.updateFileLocation(machine, source, destination);
	};
	const [editor, setEditor] = useState<Editor>();
	const [attempted, setAttempted] = useState(false);
	const [clipboard, setClipboard] = useState<Clipboard>();
	const [deleting, setDeleting] = useState<Entry>();
	const [drop, setDrop] = useState<string>();
	const [lastFolder, setLastFolder] = usePageSlot(LastFolder, JSON.stringify([workspace, machine, folder]));
	const creationFolder = lastFolder && pathBelow(folder, lastFolder) ? lastFolder : folder;
	const moving = useRef<Entry | undefined>(undefined);
	const refresh = useRef(new Map<string, () => void>());
	const [, setToolbar] = usePageSlot(ToolState, workspace);
	const [request, readRequest] = usePageSlot(ToolRequest, workspace);
	const writable = !!writer && !action.pending;
	useEffect(() => {
		setToolbar({ writable });
		return () => setToolbar(null);
	}, [setToolbar, writable]);
	useEffect(() => {
		if (!request) return;
		readRequest(null);
		if (request.command === "refresh")
			refresh.current.forEach((update) => {
				update();
			});
		else if (writable) {
			setAttempted(false);
			setEditor({ kind: request.command, directory: creationFolder });
		}
	}, [creationFolder, readRequest, request, writable]);
	const updateDirectory = (path: string) => refresh.current.get(path)?.();
	const changeEditor = (value?: Editor) => {
		setAttempted(false);
		setEditor(value);
	};
	const relocateLastFolder = (entry: Entry, destination?: string) => {
		if (entry.kind !== "folder") return;
		setLastFolder((current) => {
			const relative = current ? pathBelow(entry.path, current) : undefined;
			if (!relative) return current;
			return (
				relative.reduce<string | undefined>((parent, name) => parent && appendedPath(parent, name), destination) ??
				entry.directory
			);
		});
	};
	const transfer = (data: Clipboard, directory: string, after?: () => void) => {
		if (!writer) return;
		const { entry, mode } = data;
		void action
			.run((ctx) => writer.plain.paste({ source: sourceOf(entry), mode, directory }, ctx))
			.then((result) => {
				if (result.kind !== "done") return;
				if (mode === "move") {
					updateTabs(entry.path, result.value.path);
					relocateLastFolder(entry, result.value.path);
					setClipboard((current) => (current && pathBelow(entry.path, current.entry.path) ? undefined : current));
					if (entry.directory !== directory) updateDirectory(entry.directory);
				}
				after?.();
				updateDirectory(directory);
			});
	};
	const readyToPaste = (directory: string) =>
		writable &&
		!!clipboard &&
		(clipboard.mode !== "move" || clipboard.entry.directory !== directory) &&
		(clipboard.entry.kind !== "folder" || !pathBelow(clipboard.entry.path, directory));
	const canDrop = (directory: string) => {
		const entry = moving.current;
		return (
			!!entry &&
			writable &&
			directory !== entry.directory &&
			(entry.kind !== "folder" || !pathBelow(entry.path, directory))
		);
	};
	const endDrag = () => {
		moving.current = undefined;
		setDrop(undefined);
	};
	const openFile = (entry: Entry, zone: DockZone = "workspace") => {
		const destination = visibleDockZone(zoom, zone);
		(destination === "session" ? sessionTabs : tabs).open({
			kind: "file",
			id: `file:${machine}:${entry.path}`,
			title: entry.name,
			machine,
			path: entry.path,
		});
	};
	const activePaths = [tabs.active, sessionTabs.active].flatMap((tab) =>
		tab?.kind === "file" && tab.machine === machine ? [tab.path] : [],
	);
	const itemActions = (entry: Entry): SidebarOption[] =>
		writer
			? [
					{
						id: "rename",
						title: "重命名",
						Icon: EditIcon,
						disabled: !writable,
						run: () => changeEditor({ kind: "rename", entry }),
					},
					{ id: "copy", title: "复制", run: () => setClipboard({ mode: "copy", entry }) },
					{ id: "cut", title: "剪切", run: () => setClipboard({ mode: "move", entry }) },
					{ id: "delete", title: "删除", Icon: DeleteIcon, disabled: !writable, run: () => setDeleting(entry) },
				]
			: [];
	return {
		workspace,
		machine,
		writer,
		writable,
		action,
		editor,
		changeEditor,
		attempted,
		clipboard,
		deleting,
		setDeleting,
		fileActions: itemActions,
		openFile,
		activePaths,
		drop,
		git,
		refreshAll: () =>
			refresh.current.forEach((update) => {
				update();
			}),
		selectFolder: setLastFolder,
		restoreCreationFolder(from: string, to: string) {
			setLastFolder((current) => (current === from ? to : current));
			setEditor((current) =>
				current?.kind !== "rename" && current?.directory === from ? { ...current, directory: to } : current,
			);
		},
		register(directory: string, update: () => void) {
			refresh.current.set(directory, update);
			return () => {
				if (refresh.current.get(directory) === update) refresh.current.delete(directory);
			};
		},
		pasteAction(directory: string, after?: () => void): SidebarOption {
			return {
				id: "paste",
				title: "粘贴",
				disabled: !readyToPaste(directory),
				run: () => {
					if (clipboard && readyToPaste(directory)) transfer(clipboard, directory, after);
				},
			};
		},
		submit(name: string) {
			if (!writer || !editor || !writable) return;
			setAttempted(true);
			if (editor.kind === "rename") {
				const { entry } = editor;
				void action
					.run((ctx) => writer.plain.rename({ source: sourceOf(entry), name }, ctx))
					.then((result) => {
						if (result.kind !== "done") return;
						updateTabs(entry.path, result.value.path);
						relocateLastFolder(entry, result.value.path);
						if (entry.path !== result.value.path)
							setClipboard((current) =>
								current && pathBelow(entry.path, current.entry.path) ? undefined : current,
							);
						setEditor(undefined);
						updateDirectory(entry.directory);
					});
			} else {
				const { directory, kind } = editor;
				void action
					.run((ctx) => writer.plain.create({ directory, name, kind }, ctx))
					.then((result) => {
						if (result.kind !== "done") return;
						setEditor(undefined);
						updateDirectory(directory);
					});
			}
		},
		deleteEntry() {
			if (!writer || !deleting || !writable) return;
			const entry = deleting;
			void action
				.run((ctx) => writer.plain.remove({ source: sourceOf(entry) }, ctx))
				.then((result) => {
					updateDirectory(entry.directory);
					if (result.kind !== "done") return;
					updateTabs(entry.path);
					relocateLastFolder(entry);
					setClipboard((current) => (current && pathBelow(entry.path, current.entry.path) ? undefined : current));
					setDeleting(undefined);
				});
		},
		dragProps(entry: Entry) {
			return {
				draggable: writable || entry.kind === "file",
				onDragStart(event: DragEvent<HTMLButtonElement>) {
					if (writable) {
						moving.current = entry;
						event.dataTransfer.setData("application/x-forge-file", "1");
					}
					if (entry.kind === "file") {
						event.dataTransfer.setData(
							"application/x-forge-file-reference",
							JSON.stringify({ machine, path: entry.path }),
						);
						event.dataTransfer.effectAllowed = writable ? "copyMove" : "copy";
					} else {
						event.dataTransfer.effectAllowed = "move";
					}
				},
				onDragEnd: endDrag,
			};
		},
		dropProps(directory: string, after: () => void) {
			return {
				onDragOver(event: DragEvent<HTMLDivElement>) {
					if (!moving.current) return;
					event.stopPropagation();
					event.preventDefault();
					const valid = canDrop(directory);
					event.dataTransfer.dropEffect = valid ? "move" : "none";
					setDrop(valid ? directory : undefined);
				},
				onDragLeave(event: DragEvent<HTMLDivElement>) {
					if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
					setDrop((previous) => (previous === directory ? undefined : previous));
				},
				onDrop(event: DragEvent<HTMLDivElement>) {
					const entry = moving.current;
					if (!entry) return;
					event.stopPropagation();
					event.preventDefault();
					if (canDrop(directory)) transfer({ mode: "move", entry }, directory, after);
					endDrag();
				},
			};
		},
	};
}

function FileTree({ workspace, machine, folder }: { workspace: WorkspaceId; machine: MachineId; folder: string }) {
	const tree = useFileTree(workspace, machine, folder);
	const pendingDelete = tree.deleting;
	return (
		<Tree.Provider value={tree}>
			<ErrorLine text={!tree.editor && !pendingDelete ? tree.action.error : undefined} />
			{tree.git && <tree.git.Sync workspace={workspace} refresh={tree.refreshAll} />}
			<FolderRows folder={folder} />
			{pendingDelete && (
				<SheetFrame
					title="删除条目"
					onClose={() => {
						if (!tree.action.pending) tree.setDeleting(undefined);
					}}
				>
					<p>
						永久删除「{pendingDelete.name}」{pendingDelete.kind === "folder" ? "及其所有内容" : ""}？
					</p>
					<ErrorLine text={tree.action.error} />
					<div className="forge-ui-file-confirm-actions">
						<Button
							hierarchy="tertiary"
							disabled={tree.action.pending}
							onClick={() => tree.setDeleting(undefined)}
						>
							取消
						</Button>
						<Button disabled={!tree.writable} onClick={tree.deleteEntry}>
							删除
						</Button>
					</div>
				</SheetFrame>
			)}
		</Tree.Provider>
	);
}

function useTree() {
	const tree = useContext(Tree);
	if (!tree) throw new Error("File tree is unavailable");
	return tree;
}

function FileNameEditor({ label, initial }: { label: string; initial?: string }) {
	const tree = useTree();
	return (
		<InlineSidebarName
			label={label}
			initial={initial}
			pending={tree.action.pending}
			error={tree.attempted ? tree.action.error : undefined}
			cancel={() => tree.changeEditor()}
			commit={tree.submit}
		/>
	);
}

function FolderRows({ folder, entry }: { folder: string; entry?: Entry }) {
	const tree = useTree();
	const { workspace, machine } = tree;
	const addToChat = useAddToChatOption();
	const [expanded, setOpen] = usePageSlot(ExpandedFolder, `${workspace}\0${machine}\0${folder}`);
	const open = !entry || expanded;
	const destination = tree.editor?.kind !== "rename" ? tree.editor?.directory : undefined;
	const relative = destination ? pathBelow(folder, destination) : undefined;
	useEffect(() => {
		if (relative) setOpen(true);
	}, [relative, setOpen]);
	const [screen] = useState(() => crypto.randomUUID());
	const listing = useHeld(
		FolderListing,
		open ? { workspace, machine, path: folder, folders: false, hidden: false, screen } : undefined,
		["entries", "status"] as const,
	);
	const directory = listing.kind === "ready" ? listing.held : undefined;
	const { run, overlap, error } = useAction(directory);
	useEffect(
		() =>
			directory
				? tree.register(folder, () => {
						void overlap((ctx) => directory.plain.refresh({}, ctx));
					})
				: undefined,
		[directory, folder, overlap, tree.register],
	);
	const begin = (kind: Kind) => {
		tree.selectFolder(folder);
		setOpen(true);
		tree.changeEditor({ directory: folder, kind });
	};
	const entries = directory?.data.entries;
	const status = directory?.data.status;
	const child = relative?.[0] !== undefined ? appendedPath(folder, relative[0]) : undefined;
	useEffect(() => {
		if (
			!destination ||
			!child ||
			!directory ||
			!entries ||
			status?.kind !== "read" ||
			entries.rows.some((row) => row.kind === "directory" && row.path === child)
		)
			return;
		if (status.count > entries.rows.length) {
			void run((ctx) => directory.plain.more({}, ctx));
		} else {
			tree.restoreCreationFolder(destination, folder);
		}
	}, [child, destination, directory, entries, folder, run, status, tree.restoreCreationFolder]);
	const editing =
		tree.editor &&
		(tree.editor.kind === "rename"
			? entry && tree.editor.entry.path === entry.path
				? tree.editor
				: undefined
			: tree.editor.directory === folder
				? tree.editor
				: undefined);
	const reference = entry ? addToChat(() => [fileMention(machine, folder, entry.name)]) : undefined;
	const items: SidebarOption[] = [
		...(reference ? [reference] : []),
		...(tree.writer
			? [
					{
						id: "file",
						title: "新建文件",
						Icon: DescriptionIcon,
						disabled: !tree.writable,
						run: () => begin("file"),
					},
					{
						id: "folder",
						title: "新建文件夹",
						Icon: FolderIcon,
						disabled: !tree.writable,
						run: () => begin("folder"),
					},
					...(entry ? tree.fileActions(entry) : []),
					tree.pasteAction(folder, () => setOpen(true)),
				]
			: []),
		...(!entry && directory
			? [
					{
						id: "refresh",
						title: "刷新目录",
						Icon: RefreshIcon,
						run: () => {
							void run((ctx) => directory.plain.refresh({}, ctx));
						},
					},
				]
			: []),
	];
	return (
		<div
			className={!entry ? "forge-ui-file-root" : "forge-ui-file-directory"}
			data-forge-file-drop={tree.drop === folder || undefined}
			{...tree.dropProps(folder, () => setOpen(true))}
		>
			<SidebarContextMenu
				target={{
					kind: "folder",
					workspace,
					machine,
					path: folder,
					directory: folder,
					name: entry?.name ?? "文件管理",
				}}
				items={items}
				blank={!entry}
				omitWithin={!entry ? "button, a, input, select, textarea" : undefined}
			>
				{entry &&
					(editing?.kind === "rename" ? (
						<FileNameEditor key={entry.path} label="文件夹名称" initial={entry.name} />
					) : (
						<div className="forge-ui-file-line">
							<HoverTip text={entry.name}>
								<button
									className="forge-ui-file-row"
									type="button"
									data-forge-file-header=""
									data-forge-file-cut={
										(tree.clipboard?.mode === "move" && tree.clipboard.entry.path === entry.path) || undefined
									}
									aria-expanded={open}
									onClick={() => {
										if (!open) tree.selectFolder(folder);
										setOpen(!open);
									}}
									{...tree.dragProps(entry)}
								>
									<FolderIcon />
									<span>{entry.name}</span>
									<ChevronRightIcon className="forge-ui-disclosure" />
								</button>
							</HoverTip>
							{tree.git && <tree.git.Badge workspace={workspace} machine={machine} path={entry.path} folder />}
							{reference && <SidebarReferenceButton name={entry.name} option={reference} />}
							<SidebarRowMenu name={entry.name} items={items} />
						</div>
					))}
				{open && (
					<div className="forge-ui-folder-rows">
						{editing && editing.kind !== "rename" && (
							<FileNameEditor key={editing.kind} label={editing.kind === "file" ? "文件名称" : "文件夹名称"} />
						)}
						{listing.kind === "loading" && <p className="forge-ui-project-status">正在读取…</p>}
						{listing.kind === "failed" && <ErrorLine text={listing.error} />}
						{listing.kind === "unavailable" && <ErrorLine text="无法读取目录。" />}
						{status?.kind === "failed" && <ErrorLine text={status.details} />}
						<ErrorLine text={error} />
						{entries?.rows.map(({ path, kind, name }) =>
							kind === "directory" ? (
								<FolderRows
									key={path}
									folder={path}
									entry={{ path, directory: folder, kind: "folder", name }}
								/>
							) : (
								<FileRow key={path} entry={{ path, directory: folder, kind: "file", name }} />
							),
						)}
						{directory && entries && status?.kind === "read" && status.count > entries.rows.length && (
							<button
								type="button"
								className="forge-ui-file-row"
								onClick={() => void run((ctx) => directory.plain.more({}, ctx))}
							>
								显示更多…
							</button>
						)}
					</div>
				)}
			</SidebarContextMenu>
		</div>
	);
}

function FileRow({ entry }: { entry: Entry }) {
	const tree = useTree();
	const addToChat = useAddToChatOption();
	if (tree.editor?.kind === "rename" && tree.editor.entry.path === entry.path) {
		return <FileNameEditor label="文件名称" initial={entry.name} />;
	}
	const { workspace, machine } = tree;
	const reference = addToChat(() => [fileMention(machine, entry.path, entry.name)]);
	const items: SidebarOption[] = [
		reference,
		{ id: "open", title: "打开文件", Icon: DescriptionIcon, run: () => tree.openFile(entry) },
		{ id: "open-session", title: "在会话区打开", Icon: DescriptionIcon, run: () => tree.openFile(entry, "session") },
		...(tree.writer
			? [
					{
						id: "new-file",
						title: "新建文件",
						Icon: DescriptionIcon,
						disabled: !tree.writable,
						run: () => tree.changeEditor({ kind: "file", directory: entry.directory }),
					},
					{
						id: "new-folder",
						title: "新建文件夹",
						Icon: FolderIcon,
						disabled: !tree.writable,
						run: () => tree.changeEditor({ kind: "folder", directory: entry.directory }),
					},
					...tree.fileActions(entry),
					tree.pasteAction(entry.directory),
				]
			: []),
	];
	return (
		<SidebarContextMenu target={{ ...entry, workspace, machine }} items={items}>
			<div className="forge-ui-file-line">
				<HoverTip text={entry.name}>
					<button
						className="forge-ui-file-row"
						type="button"
						aria-current={tree.activePaths.includes(entry.path) || undefined}
						data-forge-file-cut={
							(tree.clipboard?.mode === "move" && tree.clipboard.entry.path === entry.path) || undefined
						}
						onClick={() => tree.openFile(entry)}
						{...tree.dragProps(entry)}
					>
						<DescriptionIcon />
						<span>{entry.name}</span>
					</button>
				</HoverTip>
				{tree.git && <tree.git.Badge workspace={workspace} machine={machine} path={entry.path} folder={false} />}
				<SidebarReferenceButton name={entry.name} option={reference} />
				<SidebarRowMenu name={entry.name} items={items} />
			</div>
		</SidebarContextMenu>
	);
}
