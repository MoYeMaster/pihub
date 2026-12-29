import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	ArrowBackIcon,
	ChatBubbleIcon,
	CloseIcon,
	createPortal,
	ExpandMoreIcon,
	Menu,
	useKindIcon,
	usePageSlot,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type SessionTabPick, useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { TextFileSaveTarget } from "@earendil-works/pi-roam/v1/web/files";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import {
	groupOf,
	type Pane,
	type PaneId,
	type PaneLayoutProps,
	PaneShown,
	PaneToolbarTarget,
	usePaneShown,
} from "@earendil-works/pi-roam/v1/web/layout";
import {
	type CSSProperties,
	type PointerEvent,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { ChatActions } from "./chat-actions.tsx";
import { ChatFileLinks } from "./chat-file-links.tsx";
import { ChatPresentation, SubagentPresentation } from "./chat-presentation.tsx";
import { RegionContextMenu } from "./context-menu.tsx";
import { DockSplitter, useDockWidth, useDockZoom } from "./dock-splitter.tsx";
import {
	CurrentProject,
	EmbeddedSession,
	isConversationTab,
	ProjectFileActions,
	ProjectTabItems,
	ProjectTabPanels,
	useProjectTabs,
} from "./project-tabs.tsx";
import { NewTabMenu, useNewTabs, useTabViewKind } from "./rail-new.tsx";
import { SessionInfo, sessionInfoPart } from "./session-info.tsx";
import { ui } from "./settings.tsx";
import { DockButton, TabToolbar, useEscapeZoom } from "./tab-actions.tsx";
import { TabStrip, useMainChat } from "./tab-strip.tsx";
import { HoverTip } from "./tooltip.tsx";

const TRANSCRIPT = "transcript";
const LEFT = "session";
const RIGHT = "workspace";
type Zone = typeof LEFT | typeof RIGHT;
const emptyPlacement: string[] = [];
const LeftTabs = ui.pageSlot("left-tabs", {
	initial: emptyPlacement,
	stored: {
		version: 1,
		parse(value: unknown) {
			return Array.isArray(value)
				? value.filter((item): item is string => typeof item === "string")
				: emptyPlacement;
		},
	},
});

export function Dock(props: PaneLayoutProps) {
	const embedded = useContext(EmbeddedSession);
	const route = useRoute();
	if (embedded) return <EmbeddedSessionDock {...props} {...embedded} />;
	const session = route.kind === "target" || route.kind === "at" ? route.target.workspace : undefined;
	return <SessionDock key={session} {...props} session={session} />;
}

function SessionDock(props: PaneLayoutProps & { session?: WorkspaceId }) {
	const { panes, onFocus, onClose, onChange, tree, focused, session } = props;
	const tabs = useSessionTabs();
	const entries = tabs?.entries.filter(({ part }) => part !== sessionInfoPart);
	const hasTabView = useTabViewKind();
	const tabThings = tabs?.things.kind === "ready" ? tabs.things.rows.filter(({ kind }) => hasTabView(kind)) : [];
	const [project] = usePageSlot(CurrentProject);
	const sessionHeld = useWorkspace(session, ["info"] as const);
	const sessionName =
		sessionHeld.kind === "ready" && sessionHeld.held.data.info.kind === SessionWorkspace.name
			? sessionHeld.held.data.info.name
			: undefined;
	const leftCreation = useNewTabs(project ?? undefined, LEFT);
	const rightCreation = useNewTabs(project ?? undefined, RIGHT);
	const width = useDockWidth(project ?? undefined);
	const leftTabs = useProjectTabs(project ?? undefined, LEFT);
	const rightTabs = useProjectTabs(project ?? undefined, RIGHT);
	const [leftKeys, setLeftKeys] = usePageSlot(LeftTabs, session ?? "default");
	const [chatClosed, setChatClosed] = useMainChat(`session:${session ?? "default"}`);
	const [leftPrevious, setLeftPrevious] = useState<PaneId>();
	const [rightPrevious, setRightPrevious] = useState<PaneId>();
	const [position, setPosition] = useState({ x: 0.5, y: 1 });
	const [minimized, setMinimized] = useState(false);
	const [savedZoom, setSavedZoom] = useDockZoom(project ?? undefined);
	const setZoom = useCallback((zone: Zone | "floating" | undefined) => setSavedZoom(zone ?? null), [setSavedZoom]);
	const zoom = savedZoom ?? undefined;
	const [leftTools, setLeftTools] = useState<HTMLSpanElement | null>(null);
	const [rightTools, setRightTools] = useState<HTMLSpanElement | null>(null);
	const [leftViewTools, setLeftViewTools] = useState<HTMLElement | null>(null);
	const [rightViewTools, setRightViewTools] = useState<HTMLElement | null>(null);
	const [leftSaveTarget, setLeftSaveTarget] = useState<HTMLSpanElement | null>(null);
	const [rightSaveTarget, setRightSaveTarget] = useState<HTMLSpanElement | null>(null);
	const workspace = useRef<HTMLDivElement>(null);
	const dragged = useRef<PaneId | undefined>(undefined);
	const previousFocus = useRef<PaneId | undefined>(undefined);

	const transcript = panes.find(({ pane }) => pane === TRANSCRIPT);
	const left = panes.filter(({ pane }) => zoneOf(pane) === LEFT && (!chatClosed || pane !== TRANSCRIPT));
	const right = panes.filter(({ pane }) => zoneOf(pane) === RIGHT);
	const leftActive =
		left.find(({ pane }) => pane === focused) ?? left.find(({ pane }) => pane === leftPrevious) ?? left[0];
	const rightActive =
		right.find(({ pane }) => pane === focused) ??
		right.find(({ pane }) => pane === rightPrevious) ??
		right.find(({ pane }) => groupOf(tree, pane)?.active === pane) ??
		right[0];
	const floating =
		savedZoom !== LEFT &&
		!isConversationTab(leftTabs.active) &&
		!isConversationTab(rightTabs.active) &&
		(leftTabs.active !== undefined || (leftActive !== undefined && leftActive.pane !== TRANSCRIPT)) &&
		!chatClosed &&
		transcript !== undefined;
	const fullscreen = width.drag ? width.drag.zone : zoom === "floating" && (!floating || minimized) ? undefined : zoom;
	useEffect(() => {
		if (leftActive) setLeftPrevious(leftActive.pane);
		if (rightActive) setRightPrevious(rightActive.pane);
	}, [leftActive, rightActive]);
	useLayoutEffect(() => {
		if (previousFocus.current === focused) return;
		previousFocus.current = focused;
		if (!focused || !isSubagentPane(focused)) return;
		const projectTabs = zoneOf(focused) === LEFT ? leftTabs : rightTabs;
		if (projectTabs.active) projectTabs.select(null);
	});

	useEscapeZoom(
		fullscreen !== undefined,
		useCallback(() => setZoom(undefined), [setZoom]),
	);

	function zoneOf(pane: PaneId): Zone {
		if (
			pane === TRANSCRIPT ||
			(savedZoom === LEFT && isSubagentPane(pane)) ||
			leftKeys.includes(pane) ||
			leftKeys.includes(pane.split("/")[0])
		)
			return LEFT;
		return RIGHT;
	}

	function place(key: string, zone: Zone) {
		const without = leftKeys.filter((id) => id !== key);
		if (zone === LEFT && without.length === leftKeys.length) setLeftKeys([...without, key]);
		if (zone === RIGHT && without.length !== leftKeys.length) setLeftKeys(without);
	}

	function move(pane: PaneId, zone: Zone) {
		if (pane === TRANSCRIPT) return;
		if (fullscreen === zoneOf(pane) && fullscreen !== zone) setZoom(undefined);
		place(leftKeys.includes(pane.split("/")[0]) ? pane.split("/")[0] : pane, zone);
		(zone === LEFT ? leftTabs : rightTabs).select(null);
		onFocus(pane, { by: "tab" });
	}

	function showFloatingChat(show: boolean) {
		setMinimized(!show);
		if (!show) setZoom(undefined);
		requestAnimationFrame(() => {
			const selector = show ? ".forge-ui-float-handle" : ".forge-ui-chat-restore";
			workspace.current?.parentElement?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
		});
	}

	function closeChat() {
		setChatClosed(true);
		if (leftTabs.active || leftActive?.pane !== TRANSCRIPT) return;
		const next = left.find(({ pane }) => pane !== TRANSCRIPT);
		if (next) onFocus(next.pane, { by: "tab" });
		else leftTabs.select(leftTabs.tabs.at(-1)?.id ?? null);
	}

	function reopenChat() {
		setChatClosed(false);
		setMinimized(false);
		leftTabs.select(null);
		if (transcript) onFocus(transcript.pane, { by: "tab" });
	}

	function add(pick: SessionTabPick, zone: Zone) {
		const pane = pick.kind === "part" ? `side:${pick.part}` : `thing:${pick.thing}`;
		place(pane, zone);
		(zone === LEFT ? leftTabs : rightTabs).select(null);
		tabs?.open(pick);
	}

	function dragChat(event: PointerEvent<HTMLButtonElement>) {
		const handle = event.currentTarget;
		const bounds = workspace.current?.getBoundingClientRect();
		const card = handle.closest(".forge-ui-pane")?.getBoundingClientRect();
		if (!bounds || !card) return;
		if (event.type === "pointerdown" && event.button === 0) {
			handle.setPointerCapture(event.pointerId);
			handle.dataset.offsetX = String(event.clientX - card.x);
			handle.dataset.offsetY = String(event.clientY - card.y);
		}
		if (event.type !== "pointermove" || !handle.hasPointerCapture(event.pointerId)) return;
		const clamp = (value: number) => Math.min(1, Math.max(0, value));
		const x =
			(event.clientX - bounds.x - Number(handle.dataset.offsetX) - 10) / Math.max(1, bounds.width - card.width - 20);
		const y =
			(event.clientY - bounds.y - Number(handle.dataset.offsetY) - 10) /
			Math.max(1, bounds.height - card.height - 20);
		setPosition({ x: clamp(x), y: clamp(y) });
	}

	return (
		<div
			className="forge-ui-dock"
			data-zoom={fullscreen}
			data-forge-menu-workspace={project ?? undefined}
			style={
				{
					...width.style,
					"--forge-float-x": position.x,
					"--forge-float-y": position.y,
				} as CSSProperties
			}
		>
			{leftCreation.host}
			{rightCreation.host}
			<div className="forge-ui-dock-surface" data-zone={LEFT} aria-hidden="true" />
			<div className="forge-ui-dock-surface" data-zone={RIGHT} aria-hidden="true" />
			<div className="forge-ui-workspace-bounds" ref={workspace} aria-hidden="true" />
			{fullscreen !== "floating" && <DockSplitter {...width} zone={fullscreen} expand={setZoom} />}
			{([LEFT, RIGHT] as const).map((zone) => {
				const group = zone === LEFT ? left : right;
				const projectTabs = zone === LEFT ? leftTabs : rightTabs;
				const creation = zone === LEFT ? leftCreation : rightCreation;
				const active = projectTabs.active ? undefined : zone === LEFT ? leftActive : rightActive;
				const otherZone = zone === LEFT ? RIGHT : LEFT;
				return (
					<section
						aria-label="标签栏"
						className="forge-ui-tabbar"
						data-zone={zone}
						key={zone}
						onDragOver={(event) => {
							if (dragged.current !== undefined) event.preventDefault();
						}}
						onDrop={(event) => {
							const pane = dragged.current;
							if (pane === undefined) return;
							event.preventDefault();
							dragged.current = undefined;
							move(pane, zone);
						}}
					>
						{group.length === 0 && projectTabs.tabs.length === 0 && (
							<span className="forge-ui-zone-label">{zone === LEFT ? "会话" : "工作区"}</span>
						)}
						<TabStrip label={zone === LEFT ? "会话区" : "工作区"}>
							{group.map((item) => {
								const { pane, title: originalTitle, icon: Icon = paneIcon(item), closable } = item;
								const title = pane === TRANSCRIPT && sessionName ? sessionName : originalTitle;
								const close = pane === TRANSCRIPT ? closeChat : closable ? () => onClose([pane]) : undefined;
								const selected = active?.pane === pane;
								const pending = groupOf(tree, pane)?.pending === pane;
								const otherZone = zone === LEFT ? RIGHT : LEFT;
								return (
									<RegionContextMenu
										key={pane}
										target={{ area: "tab", id: pane, name: title, zone, workspace: project ?? undefined }}
										items={[
											...(pane === TRANSCRIPT && creation.newSession
												? [{ id: "new", title: "新建会话", run: creation.newSession }]
												: []),
											...(pane === TRANSCRIPT && creation.openSession
												? [{ id: "open", title: "打开会话…", run: creation.openSession }]
												: []),
											...(closable
												? [
														{
															id: "move",
															title: otherZone === LEFT ? "移到会话区" : "移到工作区",
															run: () => move(pane, otherZone),
														},
													]
												: []),
											...(close ? [{ id: "close", title: "关闭标签页", Icon: CloseIcon, run: close }] : []),
										]}
										render={
											<section
												aria-label={title}
												className="forge-ui-tab"
												data-selected={selected || undefined}
												data-pending={pending || undefined}
												draggable={closable}
												onDragStart={(event) => {
													if (!closable) return;
													dragged.current = pane;
													event.dataTransfer.effectAllowed = "move";
													event.dataTransfer.setData("text/plain", title);
												}}
												onDragEnd={() => {
													dragged.current = undefined;
												}}
												onDrop={(event) => {
													const moving = dragged.current;
													const targetGroup = groupOf(tree, pane);
													if (!moving || !targetGroup || !closable) return;
													event.preventDefault();
													event.stopPropagation();
													dragged.current = undefined;
													if (moving === pane) return;
													const box = event.currentTarget.getBoundingClientRect();
													const after = event.clientX >= box.left + box.width / 2;
													const index = targetGroup.tabs.indexOf(pane);
													const before = after ? (targetGroup.tabs[index + 1] ?? null) : pane;
													if (before === moving) return;
													if (zoneOf(moving) !== zone) move(moving, zone);
													onChange({
														kind: "move",
														pane: moving,
														paneGroup: targetGroup.paneGroup,
														before,
													});
												}}
												onAuxClick={(event) => {
													if (event.button === 1) close?.();
												}}
											/>
										}
									>
										<HoverTip text={title}>
											<button
												type="button"
												role="tab"
												data-tab-key={pane}
												aria-selected={selected}
												onClick={() => {
													projectTabs.select(null);
													onFocus(pane, { by: "tab" });
												}}
												onDoubleClick={() => {
													if (pending) onChange({ kind: "keep", pane });
												}}
											>
												{Icon && <Icon />}
												<span>{title}</span>
												{item.unseen && <i role="img" aria-label="未查看" />}
											</button>
										</HoverTip>
										{close && (
											<button
												type="button"
												className="forge-ui-tab-close"
												aria-label={`关闭 ${title}`}
												onClick={close}
											>
												<CloseIcon />
											</button>
										)}
									</RegionContextMenu>
								);
							})}
							<ProjectTabItems
								tabs={projectTabs}
								existing={creation.existing}
								zone={zone}
								workspace={project ?? undefined}
							/>
						</TabStrip>
						<NewTabMenu toolbar creation={creation} label={zone === LEFT ? "添加会话区标签" : "添加工作区标签"}>
							{zone === LEFT && chatClosed && transcript && (
								<Menu.Item icon={<ChatBubbleIcon />} onClick={reopenChat}>
									重新打开聊天
								</Menu.Item>
							)}
							{(!!entries?.length || tabThings.length > 0 || tabs?.things.kind === "failed") && (
								<Menu.Group>
									<Menu.GroupLabel>会话视图</Menu.GroupLabel>
									{entries?.map(({ part, title, icon: Icon }) => (
										<Menu.Item key={part} icon={<Icon />} onClick={() => add({ kind: "part", part }, zone)}>
											{title}
										</Menu.Item>
									))}
									{tabThings.map(({ thing, name }) => (
										<Menu.Item key={thing} onClick={() => add({ kind: "thing", thing }, zone)}>
											{name}
										</Menu.Item>
									))}
									{tabs?.things.kind === "failed" && <Menu.Item disabled>{tabs.things.error}</Menu.Item>}
								</Menu.Group>
							)}
						</NewTabMenu>
						{active && (
							<TabToolbar
								tab={active}
								zoomed={fullscreen === zone}
								onZoom={() => setZoom(fullscreen === zone ? undefined : zone)}
								onMove={
									active.closable
										? {
												label: otherZone === LEFT ? "移到会话区" : "移到工作区",
												run: () => move(active.pane, otherZone),
											}
										: undefined
								}
								onClose={
									active.pane === TRANSCRIPT
										? closeChat
										: active.closable
											? () => onClose([active.pane])
											: undefined
								}
							>
								<span ref={zone === LEFT ? setLeftTools : setRightTools} />
								<span
									className="forge-ui-editor-save-slot"
									ref={zone === LEFT ? setLeftSaveTarget : setRightSaveTarget}
								/>
								{isSubagentPane(active.pane) && (
									<DockButton
										label="返回主对话"
										icon={ArrowBackIcon}
										onClick={() => {
											reopenChat();
											onClose([active.pane]);
											if (fullscreen === RIGHT) setZoom(LEFT);
										}}
									/>
								)}
								{active.pane === TRANSCRIPT && (
									<>
										{session && (
											<SessionInfo
												session={session}
												openDetails={() => add({ kind: "part", part: sessionInfoPart }, RIGHT)}
											/>
										)}
										<ChatActions
											session={session}
											onNew={creation.newSession}
											onOpen={creation.openSession}
										/>
									</>
								)}
							</TabToolbar>
						)}
						{projectTabs.active && (
							<TabToolbar
								zoomed={fullscreen === zone}
								onZoom={() => setZoom(fullscreen === zone ? undefined : zone)}
								onClose={() => {
									if (projectTabs.active) projectTabs.close(projectTabs.active.id);
								}}
							>
								<span
									className="forge-ui-editor-save-slot"
									ref={zone === LEFT ? setLeftSaveTarget : setRightSaveTarget}
								/>
								{project && projectTabs.active.kind === "file" && (
									<ProjectFileActions
										workspace={project}
										tab={projectTabs.active}
										toggle={() => {
											if (projectTabs.active) projectTabs.toggleDiff(projectTabs.active.id);
										}}
									/>
								)}
								{isConversationTab(projectTabs.active) && (
									<ChatActions
										place={project ?? undefined}
										onNew={creation.newSession}
										onOpen={creation.openSession}
									/>
								)}
								{projectTabs.active.kind === "session" && (
									<span ref={zone === LEFT ? setLeftViewTools : setRightViewTools} />
								)}
							</TabToolbar>
						)}
						{fullscreen === zone && !active && !projectTabs.active && (
							<TabToolbar zoomed onZoom={() => setZoom(undefined)} />
						)}
					</section>
				);
			})}
			{panes.map((item) => {
				const { pane, content, header, keepMounted } = item;
				const isChat = pane === TRANSCRIPT;
				const floats = isChat && floating;
				const zone = zoneOf(pane);
				const destination = fullscreen === zone || fullscreen === "floating" ? zone : zone === LEFT ? RIGHT : LEFT;
				const active = floats || leftActive?.pane === pane || rightActive?.pane === pane;
				const shown =
					active &&
					(floats
						? !minimized && (!fullscreen || fullscreen === "floating")
						: (!fullscreen || fullscreen === zone) && !(zone === LEFT ? leftTabs.active : rightTabs.active));
				if (!active && !keepMounted && !isChat) return null;
				return (
					<div
						className="forge-ui-pane"
						key={pane}
						data-forge-pane={pane}
						data-zone={zone}
						data-chat={isChat || undefined}
						data-floating={floats || undefined}
						hidden={!shown}
						role="tabpanel"
						aria-label={item.title}
						onPointerDown={(event) => {
							if (floats || !shown || event.button !== 0 || pane === focused) return;
							const target = event.target;
							if (
								target instanceof Element &&
								!target.closest(
									"button,a,input,textarea,select,[role=button],[role=treeitem],[contenteditable=true]",
								)
							) {
								onFocus(pane, { by: "press" });
							}
						}}
					>
						{floats && (
							<div className="forge-ui-float-header">
								{fullscreen === "floating" && (
									<span className="forge-ui-float-title">
										<ChatBubbleIcon />
										聊天
									</span>
								)}
								<button
									type="button"
									className="forge-ui-float-handle"
									aria-label="移动聊天小窗"
									hidden={fullscreen === "floating"}
									onPointerDown={dragChat}
									onPointerMove={dragChat}
									onKeyDown={(event) => {
										const step = 0.08;
										switch (event.key) {
											case "ArrowLeft":
												setPosition({ ...position, x: Math.max(0, position.x - step) });
												break;
											case "ArrowRight":
												setPosition({ ...position, x: Math.min(1, position.x + step) });
												break;
											case "ArrowUp":
												setPosition({ ...position, y: Math.max(0, position.y - step) });
												break;
											case "ArrowDown":
												setPosition({ ...position, y: Math.min(1, position.y + step) });
												break;
											default:
												return;
										}
										event.preventDefault();
									}}
								>
									<span />
								</button>
								<TabToolbar
									tab={item}
									zoomed={fullscreen === "floating"}
									onZoom={() => setZoom(fullscreen === "floating" ? undefined : "floating")}
								>
									{session && (
										<SessionInfo
											session={session}
											openDetails={() => add({ kind: "part", part: sessionInfoPart }, RIGHT)}
										/>
									)}
									<ChatActions
										session={session}
										onNew={leftCreation.newSession}
										onOpen={leftCreation.openSession}
									/>
									<DockButton
										label="收起聊天小窗"
										icon={ExpandMoreIcon}
										expanded={true}
										onClick={() => showFloatingChat(false)}
									/>
								</TabToolbar>
							</div>
						)}
						{header}
						<PaneShown value={shown}>
							<PaneToolbarTarget value={shown && !floats ? (zone === LEFT ? leftTools : rightTools) : null}>
								<TextFileSaveTarget.Provider
									value={shown ? (zone === LEFT ? leftSaveTarget : rightSaveTarget) : null}
								>
									<div className="forge-ui-pane-content">
										{session && (isChat || isSubagentPane(pane)) ? (
											<ChatFileLinks
												session={session as SessionId}
												workspace={project ?? undefined}
												destination={destination}
												onOpenFile={fullscreen === "floating" ? () => setZoom(zone) : undefined}
											>
												{isChat ? (
													<ChatPresentation
														session={session as SessionId}
														workspace={project ?? undefined}
														destination={destination}
													>
														{content}
													</ChatPresentation>
												) : (
													<SubagentPresentation
														session={session as SessionId}
														workspace={project ?? undefined}
														destination={destination}
													>
														{content}
													</SubagentPresentation>
												)}
											</ChatFileLinks>
										) : (
											content
										)}
									</div>
								</TextFileSaveTarget.Provider>
							</PaneToolbarTarget>
						</PaneShown>
					</div>
				);
			})}
			{project && (
				<>
					<ProjectTabPanels
						workspace={project}
						tabs={leftTabs}
						zone={LEFT}
						viewTools={leftViewTools}
						saveTarget={leftSaveTarget}
						hidden={!!fullscreen && fullscreen !== LEFT}
					/>
					<ProjectTabPanels
						workspace={project}
						tabs={rightTabs}
						zone={RIGHT}
						viewTools={rightViewTools}
						saveTarget={rightSaveTarget}
						hidden={!!fullscreen && fullscreen !== RIGHT}
					/>
				</>
			)}
			{floating && minimized && !fullscreen && (
				<button
					type="button"
					className="forge-ui-chat-restore"
					aria-expanded={false}
					aria-label="展开聊天小窗"
					onClick={() => showFloatingChat(true)}
				>
					<ChatBubbleIcon />
					<span>让 Pi 做点什么</span>
				</button>
			)}
		</div>
	);
}

/** A session opened as a tab already has a dock around it. Its own views share that tab's content area. */
function EmbeddedSessionDock({
	session,
	panes,
	focused,
	viewTools,
	zone,
}: PaneLayoutProps & { session: SessionId; viewTools?: HTMLElement | null; zone: Zone }) {
	const shown = usePaneShown();
	const [project] = usePageSlot(CurrentProject);
	const [zoom] = useDockZoom(project ?? undefined);
	const active = panes.find(({ pane }) => pane === focused) ?? panes[0];
	const destination = zoom === zone ? zone : zone === LEFT ? RIGHT : LEFT;
	if (!active) return null;
	return (
		<div className="forge-ui-embedded-session">
			{shown && viewTools && createPortal(<SessionViewMenu />, viewTools)}
			{panes
				.filter((item) => item === active || item.keepMounted || item.pane === TRANSCRIPT)
				.map((item) => (
					<div className="forge-ui-pane-content" key={item.pane} hidden={item !== active}>
						<PaneShown value={shown && item === active}>
							{item.header}
							{item.pane === TRANSCRIPT || isSubagentPane(item.pane) ? (
								<ChatFileLinks session={session} workspace={project ?? undefined} destination={destination}>
									{item.pane === TRANSCRIPT ? (
										<ChatPresentation
											session={session}
											workspace={project ?? undefined}
											destination={destination}
										>
											{item.content}
										</ChatPresentation>
									) : (
										<SubagentPresentation
											session={session}
											workspace={project ?? undefined}
											destination={destination}
										>
											{item.content}
										</SubagentPresentation>
									)}
								</ChatFileLinks>
							) : (
								item.content
							)}
						</PaneShown>
					</div>
				))}
		</div>
	);
}

function SessionViewMenu() {
	const tabs = useSessionTabs();
	const iconOf = useKindIcon();
	if (!tabs) return null;
	const current = tabs.views.find(({ shown }) => shown);
	const transcript = tabs.views.find(({ kind }) => kind === "transcript");
	return (
		<>
			{current && transcript && current !== transcript && (
				<DockButton label="返回主对话" icon={ArrowBackIcon} onClick={() => tabs.show(transcript.pane)} />
			)}
			<Menu.Root>
				<HoverTip text="会话视图">
					<Menu.Trigger className="forge-ui-icon" aria-label="会话视图">
						<ExpandMoreIcon />
					</Menu.Trigger>
				</HoverTip>
				<Menu.Portal>
					<Menu.Positioner align="end" sideOffset={6}>
						<Menu.Popup className="forge-ui-popup forge-ui-tab-overflow-menu" data-forge-session-views="">
							<Menu.Group>
								<Menu.GroupLabel>已打开</Menu.GroupLabel>
								{tabs.views.map(({ pane, title, icon: Icon = ChatBubbleIcon, shown }) => (
									<Menu.Item
										key={pane}
										icon={<Icon />}
										data-current={shown || undefined}
										onClick={() => tabs.show(pane)}
									>
										{title}
									</Menu.Item>
								))}
								{current?.closable && (
									<Menu.Item icon={<CloseIcon />} onClick={() => tabs.close([current.pane])}>
										关闭当前视图
									</Menu.Item>
								)}
								{current?.pending && (
									<Menu.Item onClick={() => tabs.keep(current.pane)}>保留当前视图</Menu.Item>
								)}
							</Menu.Group>
							<Menu.Group>
								{tabs.entries.map(({ part, title, icon: Icon }) => (
									<Menu.Item
										key={part}
										icon={<Icon />}
										data-forge-session-view={part}
										onClick={() => tabs.open({ kind: "part", part })}
									>
										{title}
									</Menu.Item>
								))}
								{tabs.things.kind === "ready" &&
									tabs.things.rows.map(({ thing, kind, name }) => {
										const Icon = iconOf(kind);
										return (
											<Menu.Item
												key={thing}
												icon={<Icon />}
												onClick={() => tabs.open({ kind: "thing", thing })}
											>
												{name}
											</Menu.Item>
										);
									})}
								{tabs.things.kind === "failed" && <Menu.Item disabled>{tabs.things.error}</Menu.Item>}
								{tabs.make && (
									<Menu.Item icon={<AddIcon />} onClick={tabs.make}>
										新建会话条目…
									</Menu.Item>
								)}
							</Menu.Group>
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
		</>
	);
}

function isSubagentPane(pane: PaneId) {
	return pane.startsWith("side:pi.subagents.pane/");
}

function paneIcon(pane: Pane) {
	return pane.pane === TRANSCRIPT ? ChatBubbleIcon : undefined;
}
