import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ChatBubbleIcon, CloseIcon, Menu, createPortal } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { useCallback, useLayoutEffect, useState } from "react";
import { ChatActions } from "./chat-actions.tsx";
import { RegionContextMenu } from "./context-menu.tsx";
import { DockSplitter, type DockZone, useDockWidth, useDockZoom } from "./dock-splitter.tsx";
import { isConversationTab, ProjectFileActions, ProjectTabItems, ProjectTabPanels, useProjectTabs } from "./project-tabs.tsx";
import { NewTabMenu, useNewTabs } from "./rail-new.tsx";
import { TabToolbar, useEscapeZoom } from "./tab-actions.tsx";
import { TabStrip, useMainChat } from "./tab-strip.tsx";

/** Fits the built-in draft composer into the dock while no session has been started. */
export function StartDock({ rail, place }: {
  rail: HTMLElement | null; place: WorkspaceId;
}) {
  const route = useRoute();
  const width = useDockWidth(place);
  const left = useProjectTabs(place, "session");
  const right = useProjectTabs(place, "workspace");
  const [chatClosed, setChatClosed] = useMainChat(`start:${place}`);
  const leftCreation = useNewTabs(place, "session");
  const rightCreation = useNewTabs(place, "workspace");
  const [screen, setScreen] = useState<HTMLElement | null>(null);
  const [leftViewTools, setLeftViewTools] = useState<HTMLElement | null>(null);
  const [rightViewTools, setRightViewTools] = useState<HTMLElement | null>(null);
  const [leftSaveTarget, setLeftSaveTarget] = useState<HTMLSpanElement | null>(null);
  const [rightSaveTarget, setRightSaveTarget] = useState<HTMLSpanElement | null>(null);
  const [savedZoom, setSavedZoom] = useDockZoom(place);
  useLayoutEffect(() => {
    const app = rail?.closest('[data-coding-app="desktop"]');
    if (!app) {
      setScreen(null);
      return;
    }
    const selector = "[data-coding-start], [data-coding-project]";
    const find = () => setScreen(app.querySelector<HTMLElement>(":scope > main")?.querySelector<HTMLElement>(selector) ?? null);
    const containsDraft = (node: Node) => node instanceof Element && (node.matches(selector) || node.querySelector(selector) !== null);
    find();
    const observer = new MutationObserver((records) => {
      if (records.some((record) => [...record.addedNodes, ...record.removedNodes].some(containsDraft))) find();
    });
    observer.observe(app, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [rail, route]);
  useLayoutEffect(() => {
    if (!screen) return;
    screen.style.setProperty("--forge-session-width", `${width.width}fr`);
    screen.style.setProperty("--forge-workspace-width", `${100 - width.width}fr`);
    return () => {
      screen.style.removeProperty("--forge-session-width");
      screen.style.removeProperty("--forge-workspace-width");
    };
  }, [screen, width.width]);
  const savedZone = savedZoom === "floating" ? undefined : savedZoom ?? undefined;
  const zoomed = width.drag ? width.drag.zone : savedZone;
  useEscapeZoom(screen !== null && zoomed !== undefined, useCallback(() => setSavedZoom(null), [setSavedZoom]));
  if (!screen) return null;
  const expand = (zone: DockZone | undefined) => setSavedZoom(zone ?? null);
  const closeChat = () => {
    setChatClosed(true);
    if (!left.active) left.select(left.tabs.at(-1)?.id ?? null);
  };
  const reopenChat = () => { setChatClosed(false); left.select(null); };
  return createPortal(
    <div className="forge-ui-start-dock" data-zoom={zoomed} data-left-tab={left.active || chatClosed ? "" : undefined} data-forge-menu-workspace={place}>
      <div className="forge-ui-start-dock-dialogs">{leftCreation.host}{rightCreation.host}</div>
      <div className="forge-ui-dock-surface" data-zone="session" aria-hidden="true" />
      <div className="forge-ui-dock-surface" data-zone="workspace" aria-hidden="true" />
      <DockSplitter {...width} zone={zoomed} expand={expand} />
      <div className="forge-ui-start-tabs" data-zone="session">
        {chatClosed && !left.tabs.length && <span>会话</span>}
        <TabStrip label="会话区">
          {!chatClosed && <RegionContextMenu className="forge-ui-tab" render={<div data-selected={!left.active || undefined} />}
            target={{ area: "tab", id: "transcript", name: "聊天", workspace: place, zone: "session" }}
            items={[
              ...(leftCreation.newSession ? [{ id: "new", title: "新建会话", run: leftCreation.newSession }] : []),
              ...(leftCreation.openSession ? [{ id: "open", title: "打开会话…", run: leftCreation.openSession }] : []),
              { id: "zoom", title: zoomed === "session" ? "退出全屏" : "全屏该标签页",
                run: () => expand(zoomed === "session" ? undefined : "session") },
              { id: "close", title: "关闭标签页", Icon: CloseIcon, run: closeChat },
            ]}>
            <button type="button" role="tab" aria-selected={!left.active} onClick={() => left.select(null)}>
              <ChatBubbleIcon /><span>聊天</span>
            </button>
            <button type="button" className="forge-ui-tab-close" aria-label="关闭 聊天" onClick={closeChat}><CloseIcon /></button>
          </RegionContextMenu>}
          <ProjectTabItems tabs={left} existing={leftCreation.existing} zone="session" workspace={place} />
        </TabStrip>
        <NewTabMenu label="添加会话区标签" toolbar creation={leftCreation}>
          {chatClosed && <Menu.Item icon={<ChatBubbleIcon />} onClick={reopenChat}>重新打开聊天</Menu.Item>}
        </NewTabMenu>
        {(left.active || !chatClosed || zoomed === "session") && <TabToolbar zoomed={zoomed === "session"}
          onZoom={() => expand(zoomed === "session" ? undefined : "session")}
          onClose={left.active ? () => left.close(left.active!.id) : chatClosed ? undefined : closeChat}>
          <span className="forge-ui-editor-save-slot" ref={setLeftSaveTarget} />
          {left.active?.kind === "file" && <ProjectFileActions workspace={place} tab={left.active}
            toggle={() => { if (left.active) left.toggleDiff(left.active.id); }} />}
          {((!left.active && !chatClosed) || isConversationTab(left.active)) && (
            <ChatActions place={place} onNew={leftCreation.newSession} onOpen={leftCreation.openSession} />
          )}
          {left.active?.kind === "session" && <span ref={setLeftViewTools} />}
        </TabToolbar>}
      </div>
      <div className="forge-ui-start-tabs" data-zone="workspace">
        {right.tabs.length === 0
          ? <span>工作区</span>
          : <TabStrip label="工作区">
              <ProjectTabItems tabs={right} existing={rightCreation.existing} zone="workspace" workspace={place} />
            </TabStrip>}
        <NewTabMenu label="添加工作区标签" toolbar creation={rightCreation} />
        {(right.active || zoomed === "workspace") && <TabToolbar zoomed={zoomed === "workspace"}
          onZoom={() => expand(zoomed === "workspace" ? undefined : "workspace")}
          onClose={right.active ? () => right.close(right.active!.id) : undefined}>
            <span className="forge-ui-editor-save-slot" ref={setRightSaveTarget} />
          {right.active?.kind === "file" && <ProjectFileActions workspace={place} tab={right.active}
              toggle={() => { if (right.active) right.toggleDiff(right.active.id); }} />}
            {isConversationTab(right.active) && <ChatActions place={place}
              onNew={rightCreation.newSession} onOpen={rightCreation.openSession} />}
            {right.active?.kind === "session" && <span ref={setRightViewTools} />}
          </TabToolbar>}
      </div>
      <ProjectTabPanels workspace={place} tabs={left} zone="session" viewTools={leftViewTools} saveTarget={leftSaveTarget} hidden={zoomed === "workspace"} />
      <ProjectTabPanels workspace={place} tabs={right} zone="workspace" viewTools={rightViewTools} saveTarget={rightSaveTarget} hidden={zoomed === "session"} />
    </div>,
    screen,
  );
}
