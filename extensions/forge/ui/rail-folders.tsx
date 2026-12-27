import { Button, SideNavigation } from "@earendil-works/elanor-react";
import type { KindName, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  ArrowUpwardIcon, CheckIcon, ChevronRightIcon, DeleteIcon, EditIcon, FolderIcon, FolderOpenIcon,
  Menu, MoreHorizIcon, SheetFrame, createPortal, usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { type RailModel, type RailRow, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { type DragEvent, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import { rowReference, SidebarReferenceButton, useAddToChatOption } from "./sidebar-chat.tsx";
import { InlineSidebarName, SidebarContextMenu, type SidebarOption } from "./sidebar-menu.tsx";
import { ui } from "./settings.tsx";

type Folder = { id: string; name: string; closed?: boolean };
type Folders = { folders: Folder[]; membership: Record<string, string> };
const empty: Folders = { folders: [], membership: {} };
const FolderSlot = ui.pageSlot("project-categories", {
  initial: empty,
  stored: {
    version: 1,
    parse(value: unknown): Folders {
      const saved = value as Partial<Folders> | null;
      const folders = Array.isArray(saved?.folders) ? saved.folders.filter((folder) =>
        folder && typeof folder.id === "string" && typeof folder.name === "string" && folder.name.trim()) : [];
      const ids = new Set(folders.map(({ id }) => id));
      const membership = Object.fromEntries(Object.entries(saved?.membership ?? {}).filter(([, id]) => ids.has(id)));
      return { folders, membership };
    },
  },
});

export function railItemKey(row: RailRow) {
  return row.kind === "thing" ? `thing:${row.thing}` : `session:${row.workspace}`;
}

export function canCategorize(row: RailRow, workspace: WorkspaceId, hasTabView: (kind: KindName) => boolean) {
  return row.kind === "thing"
    ? row.workspace === workspace && row.letIn && !row.hidden && row.from === null && hasTabView(row.thingKind)
    : row.workspaceKind === SessionWorkspace.name && row.presence.kind === "present" && row.path.at(-2) === workspace;
}

export function useRailFolders(workspace: WorkspaceId) {
  const [state, save] = usePageSlot(FolderSlot, workspace);
  return useMemo(() => ({
    ...state,
    assign(key: string, folder?: string) {
      save((previous) => {
        if (folder && !previous.folders.some(({ id }) => id === folder)) return previous;
        const membership = { ...previous.membership };
        if (folder) membership[key] = folder;
        else delete membership[key];
        return { ...previous, membership, folders: previous.folders.map((entry) => entry.id === folder ? { ...entry, closed: false } : entry) };
      });
    },
    add(name: string, item?: string) {
      const id = crypto.randomUUID();
      save((previous) => ({
        folders: [...previous.folders, { id, name }],
        membership: item ? { ...previous.membership, [item]: id } : previous.membership,
      }));
    },
    rename(id: string, name: string) {
      save((previous) => ({ ...previous, folders: previous.folders.map((folder) => folder.id === id ? { ...folder, name } : folder) }));
    },
    toggle(id: string) {
      save((previous) => ({ ...previous, folders: previous.folders.map((folder) => folder.id === id ? { ...folder, closed: !folder.closed } : folder) }));
    },
    remove(id: string) {
      save((previous) => ({
        folders: previous.folders.filter((folder) => folder.id !== id),
        membership: Object.fromEntries(Object.entries(previous.membership).filter(([, folder]) => folder !== id)),
      }));
    },
  }), [state, save]);
}

type Layout = ReturnType<typeof useRailFolders>;
export type FolderEdit =
  | { kind: "name"; folder?: Folder; item?: string }
  | { kind: "move"; row: RailRow };

export function FolderEditor({ editing, layout, change }: {
  editing: Extract<FolderEdit, { kind: "move" }>; layout: Layout; change: (editing?: FolderEdit) => void;
}) {
  const key = railItemKey(editing.row);
  const current = layout.membership[key];
  const move = (id?: string) => { layout.assign(key, id); change(); };
  return (
    <SheetFrame title="移到组" onClose={() => change()}>
      <div className="forge-ui-folder-picker">
        <p>{editing.row.name}</p>
        {layout.folders.map(({ id, name }) => (
          <Button key={id} hierarchy="tertiary" iconStart={current === id ? <CheckIcon /> : <FolderIcon />}
            onClick={() => move(id)}>{name}</Button>
        ))}
        {current && <Button hierarchy="tertiary" iconStart={<ArrowUpwardIcon />} onClick={() => move()}>移出组</Button>}
        <Button hierarchy="tertiary" iconStart={<FolderOpenIcon />} onClick={() => change({ kind: "name", item: key })}>
          新建组…
        </Button>
      </div>
    </SheetFrame>
  );
}

function FolderNameForm({ editing, layout, onClose }: {
  editing: Extract<FolderEdit, { kind: "name" }>; layout: Layout; onClose: () => void;
}) {
  const [error, setError] = useState<string>();
  return (
    <InlineSidebarName label="组名称" initial={editing.folder?.name}
      error={error} cancel={onClose} commit={(name) => {
        if (layout.folders.some((folder) =>
          folder.id !== editing.folder?.id && folder.name.localeCompare(name, undefined, { sensitivity: "accent" }) === 0)) {
          setError("已有同名组。");
          return;
        }
        if (editing.folder) layout.rename(editing.folder.id, name);
        else layout.add(name, editing.item);
        onClose();
      }} />
  );
}

function ProjectReferenceRow({ name, option, children }: { name: string; option?: SidebarOption; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const hasReference = option !== undefined;
  useLayoutEffect(() => {
    const element = row.current;
    if (!element || !hasReference) return;
    const find = () => setActions(element.querySelector("[data-coding-more]")?.parentElement ?? null);
    find();
    const observer = new MutationObserver(find);
    observer.observe(element, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [hasReference]);
  const button = option && <SidebarReferenceButton name={name} option={option} />;
  return <div className="forge-ui-project-reference-row" data-reference-fallback={button && !actions ? "" : undefined} ref={row}>
    {children}
    {button && (actions ? createPortal(button, actions) : button)}
  </div>;
}

export function RailProjectItems({ workspace, path, model, layout, hasTabView, editing, edit, openThing, openSession }: {
  workspace: WorkspaceId;
  path: readonly WorkspaceId[];
  model: RailModel;
  layout: Layout;
  hasTabView: (kind: KindName) => boolean;
  editing?: Extract<FolderEdit, { kind: "name" }>;
  edit: (editing?: FolderEdit) => void;
  openThing: (id: string) => boolean;
  openSession: (session: WorkspaceId, title: string) => boolean;
}) {
  const { source } = model;
  const held = source.useLevel(workspace, path);
  const listing = source.useThings(workspace);
  const grouping = source.useGrouping();
  const things = model.things(workspace, path, listing, grouping);
  const level = held.kind === "ready" ? model.level(held.value) : undefined;
  const rows = [
    ...(things.kind === "ready" ? things.content.filter((row) => !row.hidden && hasTabView(row.thingKind)) : []),
    ...(level?.sessions ?? []),
  ];
  const drag = useRef<string | undefined>(undefined);
  const [dragging, setDragging] = useState<string>();
  // null means the main project list; undefined means no active target.
  const [destination, setDestination] = useState<string | null>();
  const finish = () => { drag.current = undefined; setDragging(undefined); setDestination(undefined); };
  const folderAt = (event: DragEvent<HTMLDivElement>) =>
    event.target instanceof Element ? event.target.closest<HTMLElement>("[data-forge-rail-folder]")?.dataset.forgeRailFolder : undefined;
  const addToChat = useAddToChatOption();
  const drawRow = (row: RailRow) => {
    const key = railItemKey(row);
    const draggable = canCategorize(row, workspace, hasTabView);
    const workspaceType = row.kind !== "workspace" ? undefined
      : row.workspaceKind === SessionWorkspace.name ? "session" : "place";
    const reference = row.kind === "thing" || row.presence.kind !== "inert"
      ? addToChat(() => [rowReference(model, row)]) : undefined;
    return (
      <SideNavigation.Item key={key} data-coding-item={row.kind === "thing" ? row.thing : row.workspace}
        data-coding-item-of={workspaceType}
        draggable={draggable || undefined} data-forge-rail-item={draggable ? key : undefined}
        data-forge-dragging={dragging === key || undefined}>
        <ProjectReferenceRow name={row.name} option={reference}>
          <RailRowView model={model} row={row} />
        </ProjectReferenceRow>
      </SideNavigation.Item>
    );
  };
  return (
    <div className="forge-ui-project-items" data-coding-level={workspace} data-coding-places={workspace}
      onDragStart={(event) => {
        if (!(event.target instanceof Element)) return;
        const sourceRow = event.target.closest<HTMLElement>("[data-forge-rail-item]");
        const item = sourceRow?.dataset.forgeRailItem;
        if (!item || !event.currentTarget.contains(sourceRow)) return;
        drag.current = item;
        event.dataTransfer.setData("application/x-forge-project-item", "1");
        event.dataTransfer.effectAllowed = "copyMove";
        setDragging(item);
      }}
      onDragEnd={finish}
      onDragOver={(event) => {
        if (!drag.current) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDestination(folderAt(event) ?? null);
      }}
      onDragLeave={(event) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setDestination(undefined);
      }}
      onDrop={(event) => {
        const item = drag.current;
        if (!item) return;
        event.preventDefault();
        const folder = folderAt(event);
        if (layout.membership[item] !== folder) layout.assign(item, folder);
        finish();
      }}
      onClickCapture={(event) => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          !(event.target instanceof Element)) return;
        const sessionLink = event.target.closest<HTMLElement>('[data-coding-item-of="session"] a[data-coding-row]');
        if (sessionLink) {
          const row = rows.find((item) => item.kind === "workspace" && item.workspace === sessionLink.dataset.codingRow);
          if (row?.kind === "workspace" && openSession(row.workspace, row.name)) event.preventDefault();
          return;
        }
        const link = event.target.closest<HTMLAnchorElement>("a[data-coding-thing]");
        const id = link?.dataset.codingThing;
        if (id && openThing(id)) event.preventDefault();
      }}>
      {editing && !editing.folder && <FolderNameForm editing={editing} layout={layout} onClose={() => edit()} />}
      {layout.folders.map((folder) => {
        const content = rows.filter((row) => layout.membership[railItemKey(row)] === folder.id && canCategorize(row, workspace, hasTabView));
        const FolderMark = folder.closed ? FolderIcon : FolderOpenIcon;
        const reference = addToChat(() => [`组：${folder.name}`, ...content.flatMap((row) => [" ", rowReference(model, row)])]);
        const items: SidebarOption[] = [
          reference,
          { id: "rename", title: "重命名组…", Icon: EditIcon, run: () => edit({ kind: "name", folder }) },
          { id: "remove", title: "移除组", Icon: DeleteIcon, run: () => layout.remove(folder.id) },
        ];
        return (
          <div className="forge-ui-rail-folder" key={folder.id} data-forge-rail-folder={folder.id} data-drop-target={destination === folder.id || undefined}>
            <SidebarContextMenu target={{ kind: "category", workspace, name: folder.name, folder: folder.id }} items={items}>
              <div className="forge-ui-rail-folder-line">
                {editing?.folder?.id === folder.id ? <FolderNameForm editing={editing} layout={layout} onClose={() => edit()} /> : (
                  <button type="button" className="forge-ui-file-row" aria-expanded={!folder.closed}
                    aria-controls={`forge-category-${folder.id}`} onClick={() => layout.toggle(folder.id)}>
                    <FolderMark /><span>{folder.name}</span><ChevronRightIcon className="forge-ui-disclosure" />
                  </button>
                )}
                {editing?.folder?.id !== folder.id && <SidebarReferenceButton name={folder.name} option={reference} />}
                <Menu.Root>
                  <Menu.Trigger className="forge-ui-icon" aria-label={`${folder.name}的组操作`}><MoreHorizIcon /></Menu.Trigger>
                  <Menu.Portal>
                    <Menu.Positioner align="end" sideOffset={4}>
                      <Menu.Popup className="forge-ui-popup">
                        {items.map(({ id, title, Icon, run, disabled }) => (
                          <Menu.Item key={id} icon={Icon && <Icon />} disabled={disabled} onClick={() => void run()}>{title}</Menu.Item>
                        ))}
                      </Menu.Popup>
                    </Menu.Positioner>
                  </Menu.Portal>
                </Menu.Root>
              </div>
            </SidebarContextMenu>
            <div id={`forge-category-${folder.id}`} className="forge-ui-rail-folder-items" hidden={folder.closed}>
              {content.length > 0 ? <SideNavigation.Root><SideNavigation.List>
                {content.map(drawRow)}
              </SideNavigation.List></SideNavigation.Root> : null}
            </div>
          </div>
        );
      })}
      <div className="forge-ui-uncategorized" data-drop-target={destination === null || undefined}>
        {dragging && layout.membership[dragging] && <p className="forge-ui-root-drop">拖回项目列表</p>}
        <SideNavigation.Root><SideNavigation.List>
          {rows.filter((row) => !layout.membership[railItemKey(row)] || !canCategorize(row, workspace, hasTabView)).map(drawRow)}
          {level?.places.filter((row) => workspace !== model.root || row.kind !== "workspace" || row.workspaceKind !== Project.name).map(drawRow)}
        </SideNavigation.List></SideNavigation.Root>
        <div className="forge-ui-project-blank-context" />
      </div>
    </div>
  );
}

