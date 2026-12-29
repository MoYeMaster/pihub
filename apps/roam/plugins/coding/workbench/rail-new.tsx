import { type KindName, PI_WORKSPACE, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { BoardKind } from "@earendil-works/pi-roam/v1/canvas";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	AddThing,
	AppsIcon,
	ChatBubbleIcon,
	ErrorLine,
	HistoryIcon,
	Menu,
	MoreHorizIcon,
	TerminalIcon,
	useAction,
	useKindIcon,
	useLinks,
	useManagedThings,
	useMessageText,
	useNames,
	usePageSlot,
	useRegistry,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { ThingPages } from "@earendil-works/pi-roam/v1/web/kit";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { ConversationPicker } from "./chat-actions.tsx";
import { type NewTabKind, NewTabKinds } from "./contract.web.ts";
import { type DockZone, useDockZoom, visibleDockZone } from "./dock-splitter.tsx";
import { RuntimeLaunch, useProjectTabs } from "./project-tabs.tsx";
import { HoverTip } from "./tooltip.tsx";

const runtimeKind = "forge.runtime.panel" as KindName;
const explorerKind = "forge.explorer.panel" as KindName;
const board: NewTabKind = { kind: BoardKind.name };
// The legacy workbench's tool records are managed there, outside the project content list.
const workbenchTools = new Set<string>([
	explorerKind,
	"forge.git.panel",
	"forge.sessions.panel",
	"forge.shell.panel",
	"forge.usage.panel",
	runtimeKind,
]);
const workbenchTemplates = new Set<string>(["forge.project.board", "forge.project.canvas"]);

/** Only hosted content views are suitable for opening in a workspace tab. */
export function useTabViewKind(): (kind: KindName) => boolean {
	const pages = useRegistry(ThingPages);
	return useCallback(
		(kind) => {
			const page = pages?.get(kind)?.value;
			return (
				page !== undefined && !page.configuration && page.views.some((view) => view.area === "main" && view.nests)
			);
		},
		[pages],
	);
}

export function useProjectContentKind() {
	const hasTabView = useTabViewKind();
	const registered = useRegistry(NewTabKinds);
	return useCallback(
		(kind: KindName) =>
			!workbenchTools.has(kind) &&
			hasTabView(kind) &&
			(!workbenchTemplates.has(kind) || registered?.some((entry) => entry.kind === kind) === true),
		[hasTabView, registered],
	);
}

export function useNewTabs(workspace?: WorkspaceId, zone?: DockZone, showMainChat?: () => void) {
	const place = useWorkspace(workspace, ["info", "makes"] as const);
	const listed = useManagedThings(workspace ?? PI_WORKSPACE);
	const action = useAction();
	const links = useLinks();
	const names = useNames();
	const text = useMessageText();
	const iconOf = useKindIcon();
	const hasTabView = useProjectContentKind();
	const hasHostedView = useTabViewKind();
	const canOpenTab = useCallback(
		(kind: KindName) => kind !== explorerKind && (zone ? hasHostedView : hasTabView)(kind),
		[zone, hasHostedView, hasTabView],
	);
	const hasRuntimeTab = useRegistry(ThingPages)?.has(runtimeKind);
	const registered = useRegistry(NewTabKinds) ?? [];
	const [zoom] = useDockZoom(workspace);
	const projectTabs = useProjectTabs(workspace, zone ?? visibleDockZone(zoom, "workspace"));
	const [, setRuntimeLaunch] = usePageSlot(RuntimeLaunch);
	const [adding, setAdding] = useState<{ workspace: WorkspaceId; kind?: KindName }>();
	const [addedThing, setAddedThing] = useState<{ workspace: WorkspaceId; thing: ThingId }>();
	const [openingSession, setOpeningSession] = useState(false);
	const facts = place.kind === "ready" ? place.held.data : undefined;
	const make = place.kind === "ready" ? place.held.can.make : undefined;
	const rows = listed.kind === "ready" ? listed.rows : [];
	const newRow = rows.find(
		({ thing, from, letIn, hidden }) =>
			addedThing?.workspace === workspace && addedThing?.thing === thing && from === null && letIn && !hidden,
	);
	useEffect(() => {
		if (!newRow) return;
		setAddedThing(undefined);
		if (canOpenTab(newRow.kind)) {
			projectTabs.open({
				kind: "thing",
				id: `thing:${newRow.thing}`,
				thing: newRow.thing,
				title: newRow.name,
				piece: [],
			});
		}
	}, [newRow, canOpenTab, projectTabs]);
	const runtimePanel = rows.find(({ kind, from, letIn }) => kind === runtimeKind && from === null && letIn);
	const makes = facts?.makes ?? [];
	const kinds = [
		registered.find(({ kind }) => kind === BoardKind.name) ?? board,

		...registered.filter(({ kind }) => kind !== BoardKind.name),
	];
	const entries = [];
	const startSession = (place = workspace) => {
		if (!place) return;
		if (zone) projectTabs.draft(place);
		else {
			showMainChat?.();
			links.open({ kind: "workspace", workspace: place }, { kind: "piece", piece: ["~new", place] });
		}
	};
	if (makes.includes(SessionWorkspace.name)) {
		entries.push({ id: "session", title: "新建会话", Icon: ChatBubbleIcon, run: () => startSession() });
	}
	if (workspace && listed.kind === "ready" && (runtimePanel || makes.includes(runtimeKind)) && hasRuntimeTab) {
		entries.push({
			id: "terminal",
			title: "新建终端",
			Icon: TerminalIcon,
			run: () =>
				void action.run(async (ctx) => {
					const thing =
						runtimePanel?.thing ??
						(make &&
							(
								await make.makeThing(
									{
										kind: runtimeKind,
										name: "终端与进程",
										input: {},
									},
									ctx,
								)
							).thing);
					if (!thing) throw new Error("当前项目无法打开终端与进程。");
					const id = crypto.randomUUID();
					setRuntimeLaunch({ workspace, thing, id });
					projectTabs.open({
						kind: "terminal",
						id: `terminal:${thing}`,
						thing,
						title: "终端",
						piece: ["new", id],
					});
				}),
		});
	}
	for (const { kind, title } of kinds) {
		if (!workspace || !makes.includes(kind) || !hasTabView(kind)) continue;
		entries.push({
			id: kind,
			kind,
			title: title ? text(title) : kind === BoardKind.name ? "新建白板" : `新建 ${names.kind(kind)}`,
			Icon: iconOf(kind),
			run: () => setAdding({ workspace, kind }),
		});
	}
	const opened = rows.filter(({ kind, from, letIn, hidden }) => from === null && letIn && !hidden && canOpenTab(kind));
	const quick = entries.filter(
		({ id }) =>
			id === "session" || id === BoardKind.name || registered.some(({ kind, quick }) => quick && kind === id),
	);
	const more =
		workspace && makes.length > 0
			? {
					id: "more",
					title: "更多条目",
					Icon: MoreHorizIcon,
					run: () => setAdding({ workspace }),
				}
			: undefined;
	const host = (
		<>
			<ErrorLine text={action.error} />
			{workspace && openingSession && (
				<ConversationPicker
					initial={workspace}
					onClose={() => setOpeningSession(false)}
					onOpen={projectTabs.session}
				/>
			)}
			{adding && (
				<AddThing
					workspace={adding.workspace}
					start={adding.kind ? { kind: adding.kind } : undefined}
					instead={
						new Map([
							[
								SessionWorkspace.name,
								(place) => {
									setAdding(undefined);
									startSession(place);
								},
							],
						])
					}
					onClose={() => setAdding(undefined)}
					onAdded={(added) => {
						setAdding(undefined);
						if (added.kind === "thing" && workspace === adding.workspace)
							setAddedThing({ workspace, thing: added.thing });
					}}
				/>
			)}
		</>
	);
	return {
		entries,
		quick,
		more,
		host,
		pending: action.pending,
		name: facts?.info.name,
		openSession: zone && workspace ? () => setOpeningSession(true) : undefined,
		newSession: makes.includes(SessionWorkspace.name) ? () => startSession() : undefined,
		existing: opened.map(({ thing, name, kind }) => {
			const Icon = iconOf(kind);
			return {
				id: thing,
				name,
				Icon: Icon === AddIcon ? AppsIcon : Icon,
				open: () => projectTabs.open({ kind: "thing", id: `thing:${thing}`, thing, title: name, piece: [] }),
			};
		}),
	};
}

type NewTabs = ReturnType<typeof useNewTabs>;

export function NewTabMenu({
	creation,
	label,
	toolbar,
	project,
	children,
}: {
	creation: NewTabs;
	label: string;
	toolbar?: boolean;
	project?: boolean;
	children?: ReactNode;
}) {
	const { existing, pending, name, more } = creation;
	const entries = project ? creation.quick : creation.entries;
	return (
		<Menu.Root>
			<HoverTip text={label}>
				<Menu.Trigger className="forge-ui-icon" aria-label={label} disabled={pending}>
					<AddIcon />
				</Menu.Trigger>
			</HoverTip>
			<Menu.Portal>
				<Menu.Positioner align="start" sideOffset={5}>
					<Menu.Popup className="forge-ui-popup forge-ui-new-menu" data-coding-new-menu="">
						{(entries.length > 0 || more) && (
							<Menu.Group>
								<Menu.GroupLabel>新建到 {name || "全局"}</Menu.GroupLabel>
								{entries.map(({ id, kind, title, Icon: ItemIcon, run }) => (
									<Menu.Item key={id} icon={<ItemIcon />} data-coding-new-entry={kind} onClick={run}>
										{title}
									</Menu.Item>
								))}
								{more && (
									<Menu.Item icon={<MoreHorizIcon />} onClick={more.run}>
										{more.title}
									</Menu.Item>
								)}
							</Menu.Group>
						)}
						{toolbar && existing.length > 0 && (
							<Menu.Group>
								<Menu.GroupLabel>已创建</Menu.GroupLabel>
								{existing.map(({ id, name, Icon: ItemIcon, open }) => (
									<Menu.Item key={id} icon={<ItemIcon />} data-forge-open-thing={id} onClick={open}>
										{name}
									</Menu.Item>
								))}
							</Menu.Group>
						)}
						{toolbar && creation.openSession && (
							<Menu.Item icon={<HistoryIcon />} onClick={creation.openSession}>
								打开会话…
							</Menu.Item>
						)}
						{children}
						{!entries.length && !more && !(toolbar && (existing.length || creation.openSession)) && !children && (
							<Menu.Item disabled>暂无可添加的标签</Menu.Item>
						)}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

export function RailNew({ creation, compact }: { creation: NewTabs; compact: boolean }) {
	if (!creation.quick.length && !creation.more) return null;
	return (
		<div className="forge-ui-new-row" data-compact={compact || undefined}>
			<NewTabMenu creation={creation} label="新建" project />
		</div>
	);
}
