import { IconButton, Modal } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import {
  ChevronLeftIcon, CloseIcon, Settings, type SettingsTarget, ViewHostProvider,
  homePath, replaceAddress, useHostedRoute, useLinkHref, useLinks, useRegistry, useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute } from "@earendil-works/pi-roam/v1/web/chrome";
import {
  CommandScopeProvider, ModalRoutes, type ModalRouteProps, openModalRoute, pageOf, useOverlayCommandScope,
} from "@earendil-works/pi-roam/v1/web/kit";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { ProjectFolderSetting } from "./project-creator.tsx";
import { LayoutPreferences, ui } from "./settings.tsx";
import { utilityDestination, UtilityView } from "./utility-view.tsx";

export const settingsModal = ui.modalRoute("settings");

type SettingsPage =
  | { kind: "target"; target: SettingsTarget }
  | { kind: "plugins" | "inbox" | "personal"; piece: readonly string[] }
  | { kind: "layout" };

const inboxList: SettingsPage = { kind: "inbox", piece: ["~inbox"] };

export const settingsRoute = {
  parse(segments: readonly string[]) {
    const [first, second] = segments;
    let value: SettingsPage;
    if (first === "plugins" || first === "inbox" || first === "personal") {
      value = { kind: first, piece: segments.slice(1) };
      if (first === "inbox" && !second) value = inboxList;
    } else if (first === "layout" && segments.length === 1) value = { kind: "layout" };
    else {
      if (!first || segments.length > 2) return undefined;
      value = { kind: "target", target: second
        ? { kind: "thing", workspace: first as WorkspaceId, thing: second as ThingId }
        : { kind: "workspace", workspace: first as WorkspaceId } };
    }
    return { value, inner: [] };
  },
  format(page: SettingsPage): readonly string[] {
    if (page.kind === "layout") return ["layout"];
    if (page.kind !== "target") return [page.kind, ...page.piece];
    const { target } = page;
    return target.kind === "thing" ? [target.workspace, target.thing] : [target.workspace];
  },
};

function addressOf(page: string, value: SettingsPage) {
  const segments = [settingsModal, ...settingsRoute.format(value)].map(encodeURIComponent).join("/");
  return `${page}${page.includes("?") ? "&" : "?"}modal=${segments}`;
}

function modalPart(url: URL) {
  return url.search.slice(1).split("&").find((field) => field.startsWith("modal="))?.slice(6);
}

function personalDestination(url: URL): SettingsPage | undefined {
  const [id, ...piece] = modalPart(url)?.split("/") ?? [];
  if (id !== MeModalRoute) return undefined;
  try {
    return { kind: "personal", piece: piece.map(decodeURIComponent) };
  } catch {
    return undefined;
  }
}

function showSettings(page: SettingsPage) {
  if (personalDestination(new URL(location.href))) {
    replaceAddress(addressOf(pageOf(location.pathname + location.search), page));
  } else {
    openModalRoute(settingsModal, settingsRoute.format(page));
  }
}

export function openSettings(target: SettingsTarget) {
  showSettings({ kind: "target", target });
}

export function openLayoutSettings() {
  showSettings({ kind: "layout" });
}

export function openInbox() {
  showSettings(inboxList);
}

function settingsLinkTarget(path: string): SettingsTarget | undefined {
  if (!/^\/(?:at\/)?w\/[^/]+/.test(path)) return undefined;
  const session = path.match(/\/-\/~side\/pi\.coding\.session-settings(?:\/thing\/([^/]+))?$/);
  const suffix = session?.[0] ?? path.match(/(?:\/-\/~settings|\/settings)$/)?.[0];
  if (!suffix) return undefined;
  const parts = path.slice(0, -suffix.length).split("/");
  const directThing = parts.at(-2) === "t";
  const workspace = parts.at(directThing ? -3 : -1);
  const thing = session?.[1] ?? (directThing ? parts.at(-1) : undefined);
  if (!workspace || workspace === "w") return undefined;
  return thing
    ? { kind: "thing", workspace: decodeURIComponent(workspace) as WorkspaceId, thing: decodeURIComponent(thing) as ThingId }
    : { kind: "workspace", workspace: decodeURIComponent(workspace) as WorkspaceId };
}

function settingsDestination(url: URL, path: string): SettingsPage | undefined {
  if (url.searchParams.has("modal")) return personalDestination(url);
  try {
    const tool = utilityDestination(url, path);
    if (tool) return { kind: tool.utility, piece: tool.piece };
    const target = settingsLinkTarget(path);
    return target ? { kind: "target", target } : undefined;
  } catch {
    return undefined;
  }
}

/** Keep anchors and commands on the workspace that opened the popup. */
export function SettingsLinkPolicy() {
  const href = useLinkHref();
  useEffect(() => {
    const basePath = new URL(href("/"), location.href).pathname.replace(/\/$/, "");
    const localPath = (url: URL) => url.origin === location.origin &&
      (url.pathname === basePath || url.pathname.startsWith(`${basePath}/`))
      ? url.pathname.slice(basePath.length) || "/" : undefined;
    const destination = (url: URL) => {
      const path = localPath(url);
      return path === undefined ? undefined : settingsDestination(url, path);
    };
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const link = event.composedPath().find((part) => part instanceof HTMLAnchorElement);
      if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      const page = destination(new URL(link.href));
      if (!page || (page.kind === "plugins" && link.closest("[data-forge-sidebar-plugins]"))) return;
      event.preventDefault();
      showSettings(page);
    };
    const navigate = (event: NavigateEvent) => {
      if (!event.cancelable || event.navigationType !== "push" || !event.destination.sameDocument) return;
      const page = destination(new URL(event.destination.url));
      if (!page) return;
      event.preventDefault();
      queueMicrotask(() => showSettings(page));
    };
    const migrateLegacyPage = () => {
      const current = new URL(location.href);
      const bare = new URL(pageOf(current.pathname + current.search), current.origin);
      const personal = personalDestination(current);
      const page = destination(bare);
      if (!page && !personal) return;
      const previous = window.navigation?.entries().slice(0, window.navigation.currentEntry?.index ?? 0).reverse()
        .map((entry) => entry.url && new URL(entry.url))
        .find((url): url is URL => !!url && localPath(url) !== undefined && url.searchParams.get("app") === CodingApp &&
          !destination(new URL(pageOf(url.pathname + url.search), url.origin)));
      const workbench = !page ? bare.pathname + bare.search
        : page.kind === "inbox" ? (bare.pathname.split("/-/~inbox")[0] || href("/")) + (bare.search || `?app=${CodingApp}`)
        : previous ? pageOf(previous.pathname + previous.search) : href(homePath([], CodingApp));
      const existing = modalPart(current);
      if (existing && !personal) {
        replaceAddress(`${workbench}${workbench.includes("?") ? "&" : "?"}modal=${existing}`);
      } else {
        const next = personal ?? page;
        if (next) replaceAddress(addressOf(workbench, next));
      }
    };
    document.addEventListener("click", click, true);
    window.navigation?.addEventListener("navigate", navigate);
    window.navigation?.addEventListener("currententrychange", migrateLegacyPage);
    migrateLegacyPage();
    return () => {
      document.removeEventListener("click", click, true);
      window.navigation?.removeEventListener("navigate", navigate);
      window.navigation?.removeEventListener("currententrychange", migrateLegacyPage);
    };
  }, [href]);
  return null;
}

const workspaceSettings = (workspace: WorkspaceId): SettingsPage => ({
  kind: "target", target: { kind: "workspace", workspace },
});

function parentSettings(page: SettingsPage, global: WorkspaceId | undefined, workspaceParent?: WorkspaceId | null): SettingsPage | undefined {
  switch (page.kind) {
    case "inbox":
      return page.piece.length > 1 ? inboxList : undefined;
    case "plugins":
      if (page.piece[2] === "topic") return { kind: "plugins", piece: page.piece.slice(0, 2) };
      if (page.piece.length > 1) return { kind: "plugins", piece: [] };
      break;
    case "target":
      if (page.target.kind === "thing") return workspaceSettings(page.target.workspace);
      if (workspaceParent) return workspaceSettings(workspaceParent);
      if (page.target.workspace === global || workspaceParent === null) return undefined;
      break;
  }
  return global ? workspaceSettings(global) : undefined;
}

export function SettingsDialog({ close, route }: ModalRouteProps<SettingsPage>) {
  const page = route.value;
  const body = useRef<HTMLDivElement>(null);
  const pageKey = JSON.stringify(settingsRoute.format(page));
  const target = page.kind === "target" ? page.target : undefined;
  const place = useWorkspace(target?.kind === "workspace" ? target.workspace : undefined, ["info"] as const);
  const info = place.kind === "ready" ? place.held.data.info : undefined;
  const pi = useWorkspace(PI_WORKSPACE, ["info"] as const);
  const global = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
  const previous = parentSettings(page, global, info?.parent);
  const links = useLinks();
  const host = useMemo(() => ({
    open: (target: Parameters<typeof links.open>[0], to?: Parameters<typeof links.open>[1]) => {
      if (to?.kind === "settings" && (target.kind === "workspace" || target.kind === "thing")) openSettings(target);
      else links.open(target, to);
    },
  }), [links]);
  const hasProjectLayout = info?.kind === Project.name;
  const title = page.kind === "plugins" ? "插件" : page.kind === "inbox" ? "收件箱" : page.kind === "layout"
    ? "工作台布局" : hasProjectLayout ? "项目设置" : "设置";
  const back = () => {
    const detailClose = page.kind === "inbox"
      ? body.current?.querySelector<HTMLButtonElement>("[data-request-pane] [data-sheet-close]") : undefined;
    if (detailClose) detailClose.click();
    else if (previous) showSettings(previous);
    else close();
  };
  useLayoutEffect(() => {
    const scroller = body.current?.parentElement;
    if (scroller) scroller.scrollTop = 0;
  }, [pageKey]);

  if (page.kind === "personal") return <PersonalSettings piece={page.piece} onClose={back} />;
  return (
    <SettingsFrame title={title} onClose={back} hasParent={!!previous}>
      <ViewHostProvider value={host}>
        <div className="forge-ui-settings-content" data-forge-settings-page={page.kind} key={pageKey} ref={body}>
          {global && (page.kind === "layout" || (page.kind === "plugins" && !page.piece.length)) &&
            <button className="forge-ui-settings-up" type="button" onClick={back}>
              <ChevronLeftIcon />全局设置
            </button>}
          {(page.kind === "plugins" || page.kind === "inbox") &&
            <UtilityView utility={page.kind} piece={page.piece} onPiece={(piece) => showSettings({ kind: page.kind, piece })} onClose={back} />}
          {page.kind === "layout" && <LayoutPreferences />}
          {target && <>
            {hasProjectLayout && (
              <section className="forge-ui-project-layout-settings" aria-label="项目布局">
                <h2>项目布局</h2>
                <LayoutPreferences workspace={target.workspace} />
                <ProjectFolderSetting workspace={target.workspace} />
              </section>
            )}
            <Settings target={target} />
          </>}
        </div>
      </ViewHostProvider>
    </SettingsFrame>
  );
}

function SettingsFrame({ title, hasParent, onClose, children }: {
  title: string; hasParent: boolean; onClose: () => void; children: ReactNode;
}) {
  const scope = useOverlayCommandScope();
  return (
    <Modal.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Modal.Portal>
        <Modal.Backdrop variant="blur" />
        <Modal.Viewport>
          <Modal.Popup data-sheet-frame="modal" className="forge-ui-settings-frame" ref={scope.ref}>
            <header className="forge-ui-settings-head">
              <Modal.Title>{title}</Modal.Title>
              <Modal.Close render={<IconButton data-sheet-close="" aria-label={hasParent ? "返回上一级" : "关闭"} />}>
                <CloseIcon />
              </Modal.Close>
            </header>
            <div className="forge-ui-settings-scroll">
              <CommandScopeProvider scope={scope}>{children}</CommandScopeProvider>
            </div>
          </Modal.Popup>
        </Modal.Viewport>
      </Modal.Portal>
    </Modal.Root>
  );
}

function PersonalSettings({ piece, onClose }: { piece: readonly string[]; onClose: () => void }) {
  const entry = useRegistry(ModalRoutes)?.get(MeModalRoute)?.value;
  const route = useHostedRoute(entry?.route, entry ? piece : [], (next) => showSettings({ kind: "personal", piece: next }));
  return entry ? <entry.component route={route} close={onClose} /> : null;
}
