import { useProjectGit } from "./git-workbench.tsx";
import { HoverTip } from "./tooltip.tsx";
import { appendedPath, bool, checkValue, lastName, lit, obj, opt, pathBelow, SessionId, sessionOf, str, union, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files, type FileContent } from "@earendil-works/pi-roam/v1/files";
import { ChatBubbleIcon, CloseIcon, DescriptionIcon, ErrorLine, HostedView, TerminalIcon, plugin, slotOf, useAction, useComponent, useHeld, useHost, usePageSlot, useRegistry, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { SessionFrame } from "@earendil-works/pi-roam/v1/web/coding";
import { FilePane, FileViewers, TextFileEditor, TextFileSaveTarget } from "@earendil-works/pi-roam/v1/web/files";
import { CommandScopeProvider, useKeyedCommandScopes, useViewOrder } from "@earendil-works/pi-roam/v1/web/kit";
import { PaneShown, usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { createContext, useCallback, useEffect, useState } from "react";
import { dockZoomOf, type DockZone } from "./dock-splitter.tsx";
import { ui } from "./settings.tsx";
import { TabDraft } from "./tab-draft.tsx";
import { FeedbackService, type ConversationChangeTab, type GitDiff } from "./contract.web.ts";
import { RegionContextMenu } from "./context-menu.tsx";
import { ProjectViewer } from "./project-viewer.tsx";

export type ChatFile = { session: SessionId; machine: MachineId; path: string };

export type ProjectTab = { id: string; title: string } & (
  | { kind: "thing"; thing: ThingId; piece: readonly string[] }
  | { kind: "terminal"; thing: ThingId; piece: readonly string[] }
  | { kind: "file"; machine: MachineId; path: string; diff?: boolean }
  | { kind: "git-diff"; change: GitDiff }
  | { kind: "conversation-diff"; workspace: WorkspaceId; record: string; file?: string }
  | { kind: "draft"; place: WorkspaceId }
  | { kind: "session"; session: SessionId }
  | ({ kind: "session-file" } & ChatFile)
);
export const EmbeddedSession = createContext<{ session: SessionId; zone: DockZone; viewTools?: HTMLElement | null } | null>(null);

const tabFields = { id: str(), title: str() };
const RestorableTab = union([
  obj({ ...tabFields, kind: lit("session"), session: SessionId }),
  obj({ ...tabFields, kind: lit("session-file"), session: SessionId, machine: MachineId, path: str() }),
  obj({ ...tabFields, kind: lit("file"), machine: MachineId, path: str(), diff: opt(bool()) }),
]);

// The phone shows a single zone. Keep this choice out of the stored desktop zoom.
export const PhoneZone = ui.pageSlot<DockZone | null>("phone-zone", { initial: null });

const ProjectTabs = ui.pageSlot("project-tabs", {
  initial: { tabs: [] as ProjectTab[], active: null as string | null },
  stored: {
    version: 1,
    parse(value) {
      if (!value || typeof value !== "object" || !("tabs" in value) || !Array.isArray(value.tabs)) return undefined;
      // New navigation tabs can be reopened by their IDs. Drafts and terminal launches are live requests.
      const tabs = (value.tabs as unknown[]).filter((tab): tab is ProjectTab => checkValue(RestorableTab, tab) === undefined);
      const selected = "active" in value ? value.active : undefined;
      return { tabs, active: tabs.find(({ id }) => id === selected)?.id ?? null };
    },
  },
});
export const CurrentProject = ui.pageSlot("current-project", { initial: null as WorkspaceId | null });
export const RuntimeLaunch = plugin("forge.runtime").pageSlot("launch-request", {
  initial: null as { workspace: WorkspaceId; thing: ThingId; id: string } | null,
});

/** Open or select a conversation in another project's session dock before showing that project. */
export function useOpenProjectSessionTab() {
  const host = useHost();
  return (workspace: WorkspaceId, session: WorkspaceId, title: string) => {
    openProjectTab(host, workspace, "session", sessionTab(session, title));
  };
}

function projectTabsPart(workspace: WorkspaceId | undefined, zone: DockZone) {
  return zone === "session" ? `session:${workspace ?? ""}` : workspace ?? "";
}

function sessionTab(workspace: WorkspaceId, title: string): ProjectTab {
  return { kind: "session", id: `session:${workspace}`, session: sessionOf(workspace), title };
}

function openProjectTab(host: ReturnType<typeof useHost>, workspace: WorkspaceId | undefined, preferred: DockZone, tab: ProjectTab) {
  const other = preferred === "session" ? "workspace" : "session";
  const preferredSlot = slotOf(host, ProjectTabs, projectTabsPart(workspace, preferred));
  const otherSlot = slotOf(host, ProjectTabs, projectTabsPart(workspace, other));
  const matches = (item: ProjectTab) => item.id === tab.id ||
    (item.kind === "session" && tab.kind === "session" && item.session === tab.session);
  const local = preferredSlot.read().tabs.find(matches);
  const remote = local ? undefined : otherSlot.read().tabs.find(matches);
  const existing = local ?? remote;
  const slot = remote ? otherSlot : preferredSlot;
  slot.set((state) => {
    if (!existing) return { tabs: [...state.tabs, tab], active: tab.id };
    // A new terminal launch replaces the request in its existing tab.
    if (tab.kind === "terminal") return { tabs: state.tabs.map((item) => item === existing ? tab : item), active: tab.id };
    return existing.id === state.active ? state : { ...state, active: existing.id };
  });
  if (window.matchMedia("(width < 48rem)").matches) {
    slotOf(host, PhoneZone, workspace ?? "").set(remote ? other : preferred);
    return;
  }
  if (remote) {
    const zoom = dockZoomOf(host, workspace);
    if (zoom.read() !== null) zoom.set(other);
  }
}

export function useProjectTabs(workspace: WorkspaceId | undefined, zone: DockZone = "workspace") {
  const feedback = useRegistry(FeedbackService);
  const [state, set] = usePageSlot(ProjectTabs, projectTabsPart(workspace, zone));
  const host = useHost();
  const open = useCallback((tab: ProjectTab) => openProjectTab(host, workspace, zone, tab), [host, workspace, zone]);
  return {
    tabs: state.tabs,
    active: state.tabs.find((tab) => tab.id === state.active),
    open,
    openDiff: (change: GitDiff) => open({ kind: "git-diff", id: `git:${JSON.stringify(change)}`, change,
      title: change.mode === "show" ? `提交 ${change.path.slice(0, 8)}` : change.mode === "all-index" ? "暂存的更改" :
        change.mode === "all-tree" ? "工作区更改" : `${change.path.split("/").at(-1)} · Diff` }),
    openConversationDiff: (target: ConversationChangeTab) => open({
      kind: "conversation-diff", id: `dialogue:${target.record}:${target.file ?? ""}`, workspace: target.workspace,
      record: target.record, ...(target.file ? { file: target.file } : {}),
      title: target.title ?? (target.file ? `${target.file.split("/").at(-1)} · Diff` : "对话更改"),
    }),
    toggleDiff: (id: string) => set((previous) => ({ ...previous, tabs: previous.tabs.map((tab) =>
      tab.id === id && tab.kind === "file" ? { ...tab, diff: !tab.diff } : tab) })),
    draft: (place: WorkspaceId) => open({ kind: "draft", id: `draft:${crypto.randomUUID()}`, title: "新会话", place }),
    session: (workspace: WorkspaceId, title: string) => open(sessionTab(workspace, title)),
    started: (id: string, session: SessionId) => set((previous) => {
      if (!previous.tabs.some((tab) => tab.id === id && tab.kind === "draft")) return previous;
      return { ...previous, tabs: previous.tabs.map((tab) => tab.id === id
        ? { kind: "session", id, session, title: "新会话" } : tab) };
    }),
    select: (id: string | null) => set((previous) => ({ ...previous, active: id })),
    close: async (id: string) => {
      const pane = `[data-forge-editor-place="${CSS.escape(workspace ?? "")}"][data-zone="${zone}"][data-forge-menu-id="${CSS.escape(id)}"]`;
      if (document.querySelector(`${pane} [data-forge-editor-dirty]`) && !(await feedback?.confirm("此标签页有未保存的更改。仍要关闭吗？"))) return;
      set((previous) => {
        const tabs = previous.tabs.filter((tab) => tab.id !== id);
        return { tabs, active: previous.active === id ? tabs.at(-1)?.id ?? null : previous.active };
      });
    },
    piece: (id: string, piece: readonly string[]) => set((previous) => ({
      ...previous, tabs: previous.tabs.map((tab) =>
        tab.id === id && (tab.kind === "thing" || tab.kind === "terminal") ? { ...tab, piece } : tab),
    })),
    updateFileLocation: (machine: MachineId, source: string, destination?: string) => set((previous) => {
      let active = previous.active;
      const tabs = new Map<string, ProjectTab>();
      for (const tab of previous.tabs) {
        const below = tab.kind === "file" && tab.machine === machine ? pathBelow(source, tab.path) : undefined;
        if (!below || tab.kind !== "file") {
          if (!tabs.has(tab.id)) tabs.set(tab.id, tab);
          continue;
        }
        const path = below.reduce<string | undefined>((parent, name) => parent && appendedPath(parent, name), destination);
        if (!path) {
          if (active === tab.id) active = null;
          continue;
        }
        const id = `file:${machine}:${path}`;
        if (active === tab.id) active = id;
        tabs.set(id, { ...tab, id, path, title: lastName(path) || tab.title });
      }
      const open = [...tabs.values()];
      return { tabs: open, active: active ?? (previous.active !== null ? open.at(-1)?.id ?? null : null) };
    }),
  };
}

export function ProjectTabItems({ tabs, existing, zone, workspace }: {
  tabs: ReturnType<typeof useProjectTabs>; existing: readonly { id: ThingId; name: string }[];
  zone: DockZone; workspace?: WorkspaceId;
}) {
  return tabs.tabs.map((tab) => <ProjectTabItem key={tab.id} tabs={tabs} tab={tab} zone={zone} workspace={workspace}
    title={tab.kind === "thing" ? existing.find(({ id }) => id === tab.thing)?.name ?? tab.title : tab.title} />);
}

function ProjectTabItem({ tabs, tab, title: fallback, zone, workspace }: {
  tabs: ReturnType<typeof useProjectTabs>; tab: ProjectTab; title: string;
  zone: DockZone; workspace?: WorkspaceId;
}) {
  const session = useWorkspace(tab.kind === "session" ? tab.session : undefined, ["info"] as const);
  const title = session.kind === "ready" ? session.held.data.info.name || fallback : fallback;
  const Icon = tab.kind === "terminal" ? TerminalIcon : isConversationTab(tab) ? ChatBubbleIcon : DescriptionIcon;
  const selected = tabs.active?.id === tab.id;
  return (
    <RegionContextMenu className="forge-ui-tab" render={<div data-selected={selected || undefined} />}
      target={{ area: "tab", id: tab.id, name: title, zone, workspace }}
      items={[{ id: "close", title: "关闭标签页", Icon: CloseIcon, run: () => tabs.close(tab.id) }]}>
      <HoverTip text={title}><button type="button" role="tab" aria-selected={selected} onClick={() => tabs.select(tab.id)}>
        <Icon /><span>{title}</span>
      </button></HoverTip>
      <button type="button" className="forge-ui-tab-close" aria-label={`关闭 ${title}`} onClick={() => tabs.close(tab.id)}><CloseIcon /></button>
    </RegionContextMenu>
  );
}

export function isConversationTab(tab: ProjectTab | undefined) {
  return tab?.kind === "draft" || tab?.kind === "session";
}

export function ProjectTabPanels({ workspace, tabs, zone, hidden, viewTools, saveTarget }: {
  workspace: WorkspaceId; tabs: ReturnType<typeof useProjectTabs>; zone: DockZone; hidden?: boolean;
  viewTools?: HTMLElement | null; saveTarget?: HTMLElement | null;
}) {
  const editor = useComponent(TextFileEditor);
  return tabs.tabs.filter((tab) => tab.id === tabs.active?.id || isConversationTab(tab) ||
    (editor && (tab.kind === "file" || tab.kind === "session-file"))).map((tab) => {
    const shown = !hidden && tab.id === tabs.active?.id;
    return <div className="forge-ui-pane forge-ui-project-tab-pane" data-zone={zone} data-forge-project-tab={tab.kind}
      data-forge-menu-area={isConversationTab(tab) ? tab.kind === "draft" ? "draft" : "chat" : "workspace"}
      data-forge-menu-id={tab.id}
      data-forge-editor-place={workspace}
      key={tab.id} hidden={!shown} role="tabpanel" aria-label={tab.title}>
      <PaneShown value={shown}><TextFileSaveTarget.Provider value={shown ? saveTarget ?? null : null}>
        <div className="forge-ui-pane-content">
          <ProjectTabContent workspace={workspace} tab={tab} zone={zone} viewTools={viewTools} onPiece={(piece) => tabs.piece(tab.id, piece)}
            onStarted={(session) => tabs.started(tab.id, session)} />
        </div>
      </TextFileSaveTarget.Provider></PaneShown>
    </div>;
  });
}

function ProjectTabContent({ workspace, tab, onPiece, onStarted, viewTools, zone }: {
  workspace: WorkspaceId; tab: ProjectTab; onPiece: (piece: readonly string[]) => void; onStarted: (session: SessionId) => void;
  zone: DockZone; viewTools?: HTMLElement | null;
}) {
  const git = useProjectGit();
  const editor = useComponent(TextFileEditor);
  const shown = usePaneShown();
  if (tab.kind === "file") {
    const diff = tab.diff && git;
    return <>
      {(!diff || editor) && <PaneShown value={shown && !diff}>
        <ProjectFile workspace={workspace} key={tab.id} tab={tab} hidden={!!diff} />
      </PaneShown>}
      {diff && <diff.Diff workspace={workspace} machine={tab.machine} path={tab.path} />}
    </>;
  }
  if (tab.kind === "conversation-diff") return git?.ConversationDiff
    ? <git.ConversationDiff workspace={tab.workspace} record={tab.record} file={tab.file} />
    : <p className="forge-ui-project-status">Git 管理插件未启用。</p>;
  if (tab.kind === "git-diff") return git
    ? <git.Diff workspace={workspace} change={tab.change} />
    : <p className="forge-ui-project-status">Git 管理插件未启用。</p>;
  if (tab.kind === "draft") return <TabDraft place={tab.place} id={tab.id} onStarted={onStarted} />;
  if (tab.kind === "session-file") return <ChatFileView file={tab} />;
  if (tab.kind === "session") return <ProjectSession session={tab.session} id={tab.id} zone={zone} viewTools={viewTools} />;
  return <ProjectThing workspace={workspace} key={tab.id} tab={tab} onPiece={onPiece} />;
}

function ProjectSession({ session, id, zone, viewTools }: { session: SessionId; id: string; zone: DockZone; viewTools?: HTMLElement | null }) {
  const scope = useKeyedCommandScopes("forge-session-tab", [id])(id);
  return <CommandScopeProvider scope={scope}>
    <EmbeddedSession.Provider value={{ session, zone, viewTools }}><SessionFrame session={session} /></EmbeddedSession.Provider>
  </CommandScopeProvider>;
}

/** Uses the native file viewer and access rules of the session that supplied the link. */
function ChatFileView({ file }: { file: ChatFile }) {
  const parts = useRegistry(SessionParts);
  const pane = parts?.find((part) => part.slot === "side" && part.part === FilePane.part);
  const main = useMainConversation(file.session);
  if (pane?.slot !== "side") return null;
  if (main.kind === "loading") return <p className="forge-ui-project-status">正在打开文件…</p>;
  if (main.kind !== "ready") return <p className="forge-ui-project-status">无法读取文件所在的会话。</p>;
  return <pane.component session={file.session} conversation={main.main}
    piece={pane.pieceOf({ machine: file.machine, path: file.path })} onPiece={() => {}} />;
}

function ProjectThing({ workspace, tab, onPiece }: {
  workspace: WorkspaceId;
  tab: Extract<ProjectTab, { kind: "thing" | "terminal" }>;
  onPiece: (piece: readonly string[]) => void;
}) {
  const target = { kind: "thing" as const, workspace, thing: tab.thing };
  const pick = useViewOrder(target, { where: "tab" });
  if (pick.kind === "failed") return <ErrorLine text={pick.error} />;
  if (pick.kind === "loading") return <p className="forge-ui-project-status">正在加载…</p>;
  if (pick.kind !== "view") return <p className="forge-ui-project-status">这个条目没有可用的工作区视图。</p>;
  return <HostedView target={target} view={pick.shown.entry.id} piece={tab.piece} onPiece={onPiece} />;
}

export function ProjectFileActions({ workspace, tab, toggle }: {
  workspace: WorkspaceId; tab: Extract<ProjectTab, { kind: "file" }>; toggle: () => void;
}) {
  const git = useProjectGit();
  return git && <git.Toggle workspace={workspace} machine={tab.machine} path={tab.path} active={!!tab.diff} toggle={toggle} />;
}

function ProjectFile({ workspace, tab, hidden }: { workspace: WorkspaceId; tab: Extract<ProjectTab, { kind: "file" }>; hidden: boolean }) {
  const Editor = useComponent(TextFileEditor);
  const registered = useRegistry(FileViewers);
  const shown = usePaneShown();
  const name = lastName(tab.path);
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  // Markdown and HTML still open in their editors. Text models also offer their source.
  const viewer = Array.from(registered?.values() ?? []).find(({ value }) =>
    (value.holds === "bytes" || value.viewer.startsWith("forge.preview.")) && value.extensions.includes(extension))?.value;
  const [mode, setMode] = useState<"initial" | "source" | "preview">("initial");
  const source = mode === "source";
  const fallback = <ProjectFilePreview workspace={workspace} tab={tab} />;
  const text = Editor ? <Editor workspace={workspace} machine={tab.machine} path={tab.path} fallback={fallback} /> : fallback;
  return (
    <section className="forge-ui-file-preview" aria-label={tab.title} hidden={hidden} style={Editor || viewer ? { flex: 1, minHeight: 0 } : undefined}>
      {viewer?.holds === "text" && <button type="button" onClick={() => setMode(source ? "preview" : "source")}>{source ? "预览模型" : "查看源码"}</button>}
      {viewer && !source && shown && <ProjectViewer workspace={workspace} machine={tab.machine} path={tab.path} viewer={viewer} />}
      {!viewer ? text : viewer.holds === "text" && mode !== "initial" && <div hidden={!source} style={{ height: "calc(100% - 32px)" }}>
        <PaneShown value={shown && source}>{text}</PaneShown>
      </div>}
    </section>
  );
}

function ProjectFilePreview({ workspace, tab }: { workspace: WorkspaceId; tab: Extract<ProjectTab, { kind: "file" }> }) {
  const held = useHeld(Files, { workspace, machine: tab.machine }, [] as const);
  const { run, error } = useAction(held.kind === "ready" ? held.held : undefined);
  const [content, setContent] = useState<FileContent>();
  const files = held.kind === "ready" ? held.held.plain : undefined;
  const git = useProjectGit();
  const [revision, refresh] = useState(0);
  const reloadFile = () => { setContent(undefined); refresh((n) => n + 1); };
  useEffect(() => {
    if (!files) return;
    let live = true;
    void run((ctx) => files.read({ path: tab.path }, ctx)).then((result) => {
      if (live && result.kind === "done") setContent(result.value);
    });
    return () => { live = false; };
  }, [files, run, tab.path, revision]);
  return (
    <>
      {git && <git.Sync workspace={workspace} refresh={reloadFile} />}
      {files && <button type="button" onClick={reloadFile}>刷新文件</button>}
      <ErrorLine text={error ?? (held.kind === "failed" ? held.error : undefined)} />
      {held.kind === "unavailable" && <p>当前没有读取此文件的权限。</p>}
      {content?.kind === "text" && <pre>{content.text}</pre>}
      {content?.kind === "download" && files && (
        <button type="button" onClick={() => void run(async (ctx) => {
          const download = await files.download({ path: tab.path }, ctx);
          window.location.assign(download.url);
        })}>下载文件</button>
      )}
    </>
  );
}
