import { useProjectGit } from "./git-workbench.tsx";
import { HoverTip } from "./tooltip.tsx";
import { Button, Sidebar } from "@earendil-works/elanor-react";
import { compareNames, PI_WORKSPACE, type RolePlaceRow, RolePlaces, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  AddIcon, AppsIcon, ChatBubbleIcon, ChevronLeftIcon, ChevronRightIcon, DockToRightIcon, EditIcon, FolderIcon, FolderOpenIcon, InboxIcon, KeyboardArrowDownIcon,
  ErrorLine, Menu, RefreshIcon, SettingsIcon, SheetFrame, createPortal, homePath, useLinkHref, useLinks,
  useAction, useHeld, useMe, useMessageText, useNarrowViewport, usePageSlot, useRegistry, useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
  MeModalRoute, TitleBarItem, type TitleBarViewProps, useTitleRowRegion,
} from "@earendil-works/pi-roam/v1/web/chrome";
import { type RailFootModel, type RailModel } from "@earendil-works/pi-roam/v1/web/coding";
import { CommandMenuButton } from "@earendil-works/pi-roam/v1/web/commands";
import { openModalRoute, useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { settingsTitle, ui, useLayoutSettings } from "./settings.tsx";
import { ActivityBar } from "./activity-bar.tsx";
import { RailPlugins } from "./rail-plugins.tsx";
import { RailProjectBrowser } from "./rail-project-browser.tsx";
import { RailShortcuts } from "./rail-shortcuts.tsx";
import { RailNew, useNewTabs, useProjectContentKind } from "./rail-new.tsx";
import { rowReference, useAddToChatOption } from "./sidebar-chat.tsx";
import { CurrentProject, useOpenProjectSessionTab, useProjectTabs } from "./project-tabs.tsx";
import { canCategorize, FolderEditor, type FolderEdit, RailProjectItems, railItemKey } from "./rail-folders.tsx";
import { useRailFolders } from "./rail-folders-state.ts";
import { useRailImport } from "./rail-import.ts";
import { RailSplit } from "./rail-split.tsx";
import { useProjectSidebarTools } from "./sidebar-sections.tsx";
import { openInbox, openLayoutSettings, openSettings } from "./settings-window.tsx";
import { StartDock } from "./start-dock.tsx";
import { useMainChat } from "./tab-strip.tsx";
import { RegionMenuActions, SidebarMenuActions, type SidebarMenuTarget } from "./contract.web.ts";
import { sidebarRegion } from "./context-menu.tsx";
import { InlineSidebarName, SidebarContextMenu, type SidebarOption } from "./sidebar-menu.tsx";
import { ProjectCreator } from "./project-creator.tsx";

const PROJECT_PICKER = "forge.ui.projects";
const SIDEBAR_TOGGLE = "forge.ui.sidebar";
const SEARCH = "pi.coding.search";
const builtInTreeSections = new Set<string>(["pi.coding.pinned-section", "pi.coding.places"]);
const projectList = { under: PI_WORKSPACE, kind: Project.name, containers: false, makes: "", activity: false };
const readProjects = ["list"] as const;
type ProjectHistory = { active: string; recent: string[] };
const emptyHistory: ProjectHistory = { active: "", recent: [] };
const RecentProjects = ui.pageSlot("recent-projects", {
  initial: emptyHistory,
  stored: {
    version: 1,
    parse(value: unknown): ProjectHistory {
      if (!value || typeof value !== "object") return emptyHistory;
      const saved = value as Partial<ProjectHistory>;
      return {
        active: typeof saved.active === "string" ? saved.active : "",
        recent: Array.isArray(saved.recent) ? saved.recent.filter((id) => typeof id === "string").slice(0, 5) : [],
      };
    },
  },
});

export function TitleBar(props: TitleBarViewProps) {
  const { BuiltIn, form, home, items } = props;
  const toggle = items.find((item) => item.id === SIDEBAR_TOGGLE);
  const projects = items.find((item) => item.id === PROJECT_PICKER);
  const [start, setStart] = useState<HTMLDivElement | null>(null);
  const [search, setSearch] = useState<HTMLDivElement | null>(null);
  useTitleRowRegion(start);
  useTitleRowRegion(search);
  if (form === "phone" || (!toggle && !projects)) return <BuiltIn {...props} />;
  return (
    <BuiltIn
      {...props}
      title={null}
      items={items.filter((item) => item !== toggle && item !== projects)}
      home={<>
        <div className="forge-ui-title-start" ref={setStart}><HistoryButtons />{toggle?.node}{projects?.node}{home}</div>
        <div className="forge-ui-title-search" ref={setSearch}><CommandMenuButton>搜索</CommandMenuButton></div>
      </>}
    />
  );
}

function HistoryButtons() {
  const navigation = window.navigation;
  const [availability, setAvailability] = useState({ back: navigation?.canGoBack ?? true, forward: navigation?.canGoForward ?? true });
  useEffect(() => {
    if (!navigation) return;
    const update = () => setAvailability({ back: navigation.canGoBack, forward: navigation.canGoForward });
    navigation.addEventListener("currententrychange", update);
    update();
    return () => navigation.removeEventListener("currententrychange", update);
  }, [navigation]);
  return (
    <div className="forge-ui-history" aria-label="导航历史">
      <HoverTip text="后退"><button className="forge-ui-icon" type="button" aria-label="后退"
        disabled={!availability.back} onClick={() => window.history.back()}><ChevronLeftIcon /></button></HoverTip>
      <HoverTip text="前进"><button className="forge-ui-icon" type="button" aria-label="前进"
        disabled={!availability.forward} onClick={() => window.history.forward()}><ChevronRightIcon /></button></HoverTip>
      <HoverTip text="刷新"><button className="forge-ui-icon" type="button" aria-label="刷新"
        onClick={() => window.location.reload()}><RefreshIcon /></button></HoverTip>
    </div>
  );
}

export function ProjectRail({ model }: { model: RailModel }) {
  const { root, rootPath, source } = model;
  // The current rail root is an address choice, not the boundary of the signed-in person's project catalog.
  const projectHold = useHeld(RolePlaces, projectList, readProjects);
  const projectRows = projectHold.kind === "ready" ? projectHold.held.data.list.rows : undefined;
  const projects = useMemo(() => projectRows?.toSorted(compareNames) ?? [], [projectRows]);
  const projectsById = useMemo(() => new Map<string, RolePlaceRow>(projects.map((row) => [row.workspace, row])), [projects]);
  const rootFacts = source.useFacts(root);
  const route = useRoute();
  const links = useLinks();
  const messageText = useMessageText();
  const narrow = useNarrowViewport();
  const hasTabView = useProjectContentKind();
  const [history, setHistory] = usePageSlot(RecentProjects, root);
  const [layoutSettings] = useLayoutSettings();
  const [opening, setOpening] = useState(false);
  const [addingProject, setAddingProject] = useState(false);
  const [folderEditor, setFolderEditor] = useState<{ workspace: WorkspaceId; editing: FolderEdit }>();
  const [renaming, setRenaming] = useState<WorkspaceId>();
  const [query, setQuery] = useState("");
  const [rail, setRail] = useState<HTMLElement | null>(null);
  const [compactRail, setCompactRail] = useState<HTMLElement | null>(null);
  const pathProject = route.kind === "target" ? route.path.reduce<RolePlaceRow | undefined>((project, workspace) =>
    projectsById.get(workspace) ?? project, undefined) : undefined;
  const active = pathProject ?? projectsById.get(history.active);
  const activeId = active?.workspace;
  const opened = useWorkspace(route.kind === "target" ? route.target.workspace : undefined, ["info"] as const);
  const info = opened.kind === "ready" ? opened.held.data.info : undefined;
  const candidate = info?.kind === SessionWorkspace.name ? info.parent ?? undefined : info?.workspace;
  const nested = source.useFacts(pathProject && candidate !== activeId ? candidate : undefined);
  const at = nested.kind === "ready" && nested.value.kind === Project.name && candidate ? candidate : activeId ?? root;
  const folderPath = route.kind === "target" && route.path.includes(at)
    ? route.path.slice(0, route.path.indexOf(at) + 1) : active?.path.map(({ workspace }) => workspace) ?? rootPath;
  const [, setCurrentProject] = usePageSlot(CurrentProject);
  useLayoutEffect(() => { setCurrentProject(at); }, [at, setCurrentProject]);
  const leftTabs = useProjectTabs(at, "session");
  const openProjectSessionTab = useOpenProjectSessionTab();
  const [, setStartChatClosed] = useMainChat(`start:${at}`);
  const routedSession = route.kind === "target" || route.kind === "at" ? route.target.workspace : undefined;
  const [routedChatClosed, setRoutedChatClosed] = useMainChat(`session:${routedSession ?? "default"}`);
  const showMainChat = () => { setStartChatClosed(false); leftTabs.select(null); };
  const selectedSession = leftTabs.active?.kind === "session" ? leftTabs.active : undefined;
  const hasLocalSelection = leftTabs.active !== undefined;
  const openSession = (session: WorkspaceId, title: string) => {
    if (narrow) {
      leftTabs.session(session, title);
      return true;
    }
    if (routedSession === session) { setRoutedChatClosed(false); leftTabs.select(null); }
    else leftTabs.session(session, title);
    return true;
  };
  const creation = useNewTabs(at, undefined, showMainChat);
  const projectName = at === root ? "全局" : creation.name || active?.name || "项目";
  const project = source.useFacts(at === root ? undefined : at);
  const renameProject = project.kind === "ready" ? project.value.may.rename?.setName : undefined;
  const nameAction = useAction();
  const menuActions = useRegistry(SidebarMenuActions);
  const regionActions = useRegistry(RegionMenuActions);
  const addToChat = useAddToChatOption();
  const projectLevel = source.useLevel(at, folderPath);
  const latestSession = projectLevel.kind === "ready" ? model.level(projectLevel.value).sessions[0] : undefined;
  const toolSession = selectedSession ? { workspace: selectedSession.session, name: selectedSession.title }
    : info?.kind === SessionWorkspace.name && info.parent === at
    ? { workspace: info.workspace }
    : latestSession?.kind === "workspace" ? { workspace: latestSession.workspace, name: latestSession.name } : undefined;
  const tools = useProjectSidebarTools(at, toolSession);
  const git = useProjectGit();
  const migrationReady = useRailImport();
  const folders = useRailFolders(at, migrationReady);
  const editFolder = useCallback((editing?: FolderEdit) => {
    setFolderEditor(editing ? { workspace: at, editing } : undefined);
  }, [at]);
  const canMakeProject = rootFacts.kind === "ready" && rootFacts.value.makes.includes(Project.name);
  const recent = history.recent.flatMap((id) => {
    const project = projectsById.get(id);
    return project ? [project] : [];
  });
  const workspaceTarget = (workspace: WorkspaceId) => ({ kind: "workspace" as const, workspace });
  const select = (project: RolePlaceRow | undefined) => {
    const id = project?.workspace ?? "";
    setHistory({ active: id, recent: id ? [id, ...history.recent.filter((item) => item !== id)].slice(0, 5) : history.recent });
    setOpening(false);
    links.open(workspaceTarget(project?.workspace ?? root));
  };
  useEffect(() => {
    const id = pathProject?.workspace;
    if (id && (history.active !== id || history.recent[0] !== id)) {
      setHistory({ active: id, recent: [id, ...history.recent.filter((item) => item !== id)].slice(0, 5) });
    }
  }, [pathProject?.workspace, history, setHistory]);
  useLayoutEffect(() => {
    const sidebar = rail?.closest("[data-coding-sidebar]");
    if (!sidebar) return;
    const compact = () => setCompactRail(sidebar.querySelector<HTMLElement>(":scope > [data-coding-compact-top]"));
    compact();
    const observer = new MutationObserver(compact);
    observer.observe(sidebar, { childList: true });
    return () => observer.disconnect();
  }, [rail]);

  const visibleModel = useMemo<RailModel>(() => ({
    ...model,
    state: {
      ...model.state,
      useSelected(row) {
        const routed = model.state.useSelected(row);
        return hasLocalSelection && row.kind === "workspace" && row.workspaceKind === SessionWorkspace.name
          ? row.workspace === selectedSession?.session : routed && !(row.workspace === routedSession && routedChatClosed);
      },
    },
    menus: {
      ...model.menus,
      menu(row, levels) {
        const menu = model.menus.menu(row, levels);
        if (menu.kind !== "ready") return menu;
        const attach = addToChat(() => [rowReference(model, row)]);
        const attachItem = { id: attach.id, title: settingsTitle.message("addToChat"), kind: "run" as const,
          icon: attach.Icon, danger: false, run: async () => attach.run() };
        const common = row.kind === "workspace" && row.workspaceKind === Project.name
          ? menu.items.filter(({ id }) => id !== "pi.coding.new") : menu.items;
        const items = attach.disabled ? [...common] : [...common, attachItem];
        const target: SidebarMenuTarget | undefined = row.kind === "thing" ?
          { kind: "component", workspace: at, thing: row.thing, thingKind: row.thingKind, name: row.name } :
          row.workspaceKind === SessionWorkspace.name ? { kind: "session", workspace: at, session: row.workspace, name: row.name } : undefined;
        const region = target ? sidebarRegion(target) : { area: "project", id: row.workspace, name: row.name, workspace: at };
        if (folders.ready && canCategorize(row, at, hasTabView)) items.push({
          id: "forge.ui.move-to-folder", kind: "run", title: settingsTitle.message("moveToFolder"), icon: FolderOpenIcon,
          danger: false, run: async () => editFolder({ kind: "move", item: railItemKey(row), name: row.name }),
        });
        if (target) for (const { id, title, icon, appliesTo, run } of menuActions ?? []) {
          if (appliesTo(target)) items.push({ id, title, icon, danger: false, kind: "run", run: async () => run(target) });
        }
        for (const { id, title, icon, appliesTo, disabled, run } of regionActions ?? []) {
          if (appliesTo(region) && !disabled?.(region)) items.push({ id, title, icon, danger: false, kind: "run", run: async () => run(region) });
        }
        return { ...menu, items };
      },
    },
    look(row) {
      const look = model.look(row);
      if (row.kind === "workspace" && row.workspaceKind === SessionWorkspace.name) {
        return { ...look, lead: "icon", icon: { kind: "kind", component: ChatBubbleIcon } };
      }
      // Some feature plugins use Add as their kind icon, including on already-created components.
      if (row.kind === "thing" && look.icon.kind === "kind" && look.icon.component === AddIcon) {
        return { ...look, lead: "icon", icon: { kind: "kind", component: AppsIcon } };
      }
      if (row.kind === "thing") return { ...look, lead: "icon" };
      if (look.lead === "fold") return { ...look, lead: "icon" };
      return look.lead === "disclosure" ? { ...look, lead: look.mark ? "none" : "icon" } : look;
    },
  }), [model, at, hasTabView, editFolder, menuActions, regionActions, addToChat, hasLocalSelection, selectedSession?.session,
    routedSession, routedChatClosed, folders.ready]);
  const browserModel = useMemo(() => ({ ...model, state: visibleModel.state }), [model, visibleModel.state]);
  const newRow = <RailNew compact={compactRail !== null} creation={creation} />;
  const openProjectSettings = () => openSettings(workspaceTarget(at));
  const projectTarget = { kind: "project" as const, workspace: at, name: projectName };
  const projectMenu: SidebarOption[] = [
    { id: "new-folder", title: "新建组", Icon: FolderIcon, disabled: !folders.ready, run: () => editFolder({ kind: "name" }) },
    ...creation.quick,
    ...(creation.more ? [creation.more] : []),
    ...(renameProject ? [{ id: "rename-project", title: "重命名项目…", Icon: EditIcon, run: () => setRenaming(at) }] : []),
    ...(at !== root ? [{ id: "project-info", title: "项目信息…", Icon: SettingsIcon, run: openProjectSettings }] : []),
  ];
  const body = model.sections.filter(({ slot, part }) => slot === "body" && !builtInTreeSections.has(part));
  const drawSection = ({ part, title, component: Section }: (typeof body)[number]) => (
    <section data-coding-section={part} key={part}>
      {title && <h3>{messageText(title)}</h3>}
      <Section model={visibleModel} root={root} />
    </section>
  );

  const itemsPanel = (
    <RailSplit title={projectName} workspace={at} ready={projectLevel.kind === "ready"} tools={tools.available ? tools : null} lower={tools.content}
      titleMenu={(trigger) => <SidebarContextMenu className="forge-ui-project-head-context" target={projectTarget}
        items={projectMenu}>{trigger}</SidebarContextMenu>}
      upperTools={<>
        {!compactRail && newRow}
        <HoverTip text="新建组"><button className="forge-ui-icon" type="button" aria-label="新建组" disabled={!folders.ready}
          onClick={() => editFolder({ kind: "name" })}><FolderIcon /></button></HoverTip>
      </>}
      upperActions={
        <div className="forge-ui-rail-actions" data-coding-rail-actions="">
          {model.sections.filter(({ slot, part }) => slot === "header" && (narrow || part !== SEARCH)).map(({ part, component: Section }) =>
            <Section key={part} model={visibleModel} root={root} />,
          )}
        </div>
      } upper={
        <SidebarContextMenu className="forge-ui-project-context" target={projectTarget} blank
          omitWithin="[data-coding-item], button, a, input, select, textarea" items={projectMenu}>
          {renaming === at && renameProject && <InlineSidebarName label="项目名称" initial={projectName}
            pending={nameAction.pending} error={nameAction.error} cancel={() => setRenaming(undefined)} commit={(name) => {
              void nameAction.run((ctx) => renameProject({ name }, ctx)).then((result) => {
                if (result.kind === "done") setRenaming(undefined);
              });
            }} />}
          <ErrorLine text={folders.error} />
          <RailProjectItems key={at} workspace={at} path={folderPath} model={visibleModel}
            layout={folders} hasTabView={hasTabView} edit={editFolder} openSession={openSession}
            editing={folderEditor?.workspace === at && folderEditor.editing.kind === "name" ? folderEditor.editing : undefined}
            openThing={(thing) => {
              const item = creation.existing.find(({ id }) => id === thing);
              item?.open();
              return item !== undefined;
            }} />
          {body.map(drawSection)}
        </SidebarContextMenu>
      } />
  );

  return (
    <div className="forge-ui-rail" data-coding-rail={root} data-forge-menu-workspace={at} ref={setRail}>
      <StartDock rail={rail} place={at} />
      {git && at !== root && <git.Watch key={at} workspace={at} />}
      <TitleBarItem id={PROJECT_PICKER}>
        <div className="forge-ui-project-title-items"><Menu.Root>
          <HoverTip text={projectName}><Menu.Trigger className="forge-ui-project-trigger" aria-label="切换项目">
            <FolderOpenIcon /><span>{projectName}</span><KeyboardArrowDownIcon />
          </Menu.Trigger></HoverTip>
          <Menu.Portal>
            <Menu.Positioner sideOffset={6} align="start">
              <Menu.Popup className="forge-ui-popup">
                {recent.map((project) => (
                  <Menu.Item key={project.workspace} onClick={() => select(project)} icon={<FolderOpenIcon />}>
                    {project.name}
                  </Menu.Item>
                ))}
                {at !== root && <Menu.Item icon={<SettingsIcon />} onClick={openProjectSettings}>项目设置</Menu.Item>}
                <Menu.Item onClick={() => { setQuery(""); setOpening(true); }}>打开项目…</Menu.Item>
                <Menu.Item onClick={() => select(undefined)}>全局</Menu.Item>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
        {git && at !== root && <git.Branch key={at} workspace={at} openSettings={openProjectSettings} />}
        </div>
      </TitleBarItem>
      {compactRail && createPortal(newRow, compactRail)}
      {creation.host}
      <ActivityBar workspace={at} existing={creation.existing} hidden={layoutSettings.hiddenActivities} panels={{
        conversations: <>
          <h2 className="forge-ui-activity-heading">对话管理</h2>
          <div className="forge-ui-rail-pane-body" data-coding-rail-scroll="">
            <RailProjectBrowser model={browserModel} openSession={(session, title, workspace) => {
              if (workspace === at) return openSession(session, title);
              if (narrow) return false;
              openProjectSessionTab(workspace, session, title);
              links.open(workspaceTarget(workspace));
              return true;
            }} />
          </div>
        </>,
        changes: <>
          <h2 className="forge-ui-activity-heading">更改</h2>
          <div className="forge-ui-rail-pane-body">{tools.changes}</div>
        </>,
        git: tools.git,
        plugins: <RailPlugins />,
        items: itemsPanel,
        files: tools.files,
      }} />
      {folderEditor?.workspace === at && folderEditor.editing.kind === "move" &&
        <FolderEditor editing={folderEditor.editing} layout={folders} change={editFolder} />}
      {opening && (
        <SheetFrame title="打开项目" onClose={() => setOpening(false)}>
          <div className="forge-ui-project-picker">
            <input aria-label="搜索项目" placeholder="搜索项目" value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
            {projectHold.kind === "loading" && <p role="status">正在读取项目…</p>}
            <ErrorLine text={projectHold.kind === "failed" ? projectHold.error : projectHold.kind === "unavailable" ? projectHold.why : undefined} />
            {projects.filter(({ name }) => name.toLowerCase().includes(query.trim().toLowerCase())).map((project) => (
              <Button key={project.workspace} hierarchy="tertiary" iconStart={<FolderOpenIcon />} onClick={() => select(project)}>
                {project.name}
              </Button>
            ))}
            {canMakeProject && <Button hierarchy="tertiary" iconStart={<AddIcon />}
              onClick={() => { setOpening(false); setAddingProject(true); }}>新建项目…</Button>}
          </div>
        </SheetFrame>
      )}
      {addingProject && (
        <ProjectCreator workspace={root} close={() => setAddingProject(false)}
          created={(project) => {
            setAddingProject(false);
            links.open(workspaceTarget(project));
          }}
        />
      )}
    </div>
  );
}

export function RailFoot({ model }: { model: RailFootModel }) {
  const { frame, inbox, settings } = model;
  const compact = frame.kind === "sidebar" && frame.collapsed;
  const me = useMe();
  const href = useLinkHref();
  const pi = useWorkspace(PI_WORKSPACE, ["info"] as const);
  const global = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
  return (
    <div className="forge-ui-foot" data-compact={compact ? "" : undefined}>
      {frame.kind === "sidebar" && (
        <TitleBarItem id={SIDEBAR_TOGGLE}>
          <Sidebar.Trigger className="forge-ui-icon" data-forge-sidebar-toggle=""
            aria-label={compact ? "展开侧边栏" : "收起侧边栏"} aria-expanded={!compact} aria-pressed={undefined}>
            <DockToRightIcon />
          </Sidebar.Trigger>
        </TitleBarItem>
      )}
      {frame.kind === "drawer" && <button type="button" className="forge-phone-home-back" onClick={frame.close}>返回工作台</button>}
      <div className="forge-ui-foot-shortcut"><RailShortcuts /></div>
      <div className="forge-ui-foot-actions">
        {inbox && <HoverTip text={inbox.tip}><button type="button" className="forge-ui-icon" aria-label={inbox.label}
          onClick={frame.kind === "drawer" ? inbox.toggle : openInbox}><InboxIcon /></button></HoverTip>}
        {settings && (
          <Menu.Root>
            <HoverTip text="设置"><Menu.Trigger className="forge-ui-icon" aria-label="设置"><SettingsIcon /></Menu.Trigger></HoverTip>
            <Menu.Portal>
              <Menu.Positioner align="start" side="top" sideOffset={6}>
                <Menu.Popup className="forge-ui-popup">
                  {global && <Menu.Item onClick={() => openSettings({ kind: "workspace", workspace: global })}>全局设置</Menu.Item>}
                  <Menu.Item onClick={openLayoutSettings}>工作台布局</Menu.Item>
                  {me?.kind === "person" && <Menu.Item onClick={() => openModalRoute(MeModalRoute, ["another-device"])}>连接我的其他设备（扫码）</Menu.Item>}
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        )}
        <HoverTip text="主页"><a className="forge-ui-icon" aria-label="主页" href={href(homePath([]))}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M5 8 3 3l6 3a12 12 0 0 1 6 0l6-3-2 5a8 8 0 0 1 2 5c0 5-4 8-9 8s-9-3-9-8a8 8 0 0 1 2-5Z"/><ellipse cx="12" cy="15" rx="5" ry="3"/><path d="M10 15h.5m3 0h.5M8 11h.5m7 0h.5"/></svg></a></HoverTip>
      </div>
    </div>
  );
}

