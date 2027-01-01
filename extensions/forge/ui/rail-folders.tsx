import { Button, SideNavigation } from "@earendil-works/elanor-react";
import type { KindName, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  ArrowUpwardIcon, CheckIcon, ChevronRightIcon, DeleteIcon, EditIcon, ErrorLine, FolderIcon, FolderOpenIcon,
  Menu, MoreHorizIcon, SheetFrame, createPortal,
} from "@earendil-works/pi-roam/v1/web";
import { type RailModel, type RailRow, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { type DragEvent, Fragment, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import { rowReference, SidebarReferenceButton, useAddToChatOption } from "./sidebar-chat.tsx";
import { InlineSidebarName, SidebarContextMenu, type SidebarOption } from "./sidebar-menu.tsx";
import type { useRailFolders } from "./rail-folders-state.ts";
import {
  canMoveNode, folderIdOfGroup, groupKey, isGroupKey, parentOf, RAIL_ROOT,
  reconcileTree, type RailFolder as Folder,
} from "./rail-tree.ts";

export function railItemKey(row: RailRow) {
  return row.kind === "thing" ? `thing:${row.thing}` : `session:${row.workspace}`;
}

export function canCategorize(row: RailRow, workspace: WorkspaceId, hasTabView: (kind: KindName) => boolean) {
  if (row.kind === "thing") return row.workspace === workspace && row.letIn && !row.hidden && row.from === null && hasTabView(row.thingKind);
  if (row.workspaceKind === SessionWorkspace.name) return row.presence.kind === "present" && row.path.at(-2) === workspace;
  return true;
}

type Layout = ReturnType<typeof useRailFolders>;
export type FolderEdit =
  | { kind: "name"; folder?: Folder; item?: string }
  | { kind: "move"; item: string; name: string };

export function FolderEditor({ editing, layout, change }: {
  editing: Extract<FolderEdit, { kind: "move" }>; layout: Layout; change: (editing?: FolderEdit) => void;
}) {
  const current = layout.parentOf(editing.item);
  const move = async (parent?: string) => { if (await layout.assign(editing.item, parent)) change(); };
  return (
    <SheetFrame title="移到组" onClose={() => change()}>
      <div className="forge-ui-folder-picker">
        <p>{editing.name}</p>
        <ErrorLine text={layout.error} />
        {layout.folders.filter(({ id }) => layout.canAssign(editing.item, id)).map(({ id, name }) => (
          <Button key={id} hierarchy="tertiary" iconStart={current === id ? <CheckIcon /> : <FolderIcon />}
            onClick={() => move(id)}>{name}</Button>
        ))}
        {current && <Button hierarchy="tertiary" iconStart={<ArrowUpwardIcon />} onClick={() => move()}>移到顶层</Button>}
        <Button hierarchy="tertiary" disabled={!layout.ready} iconStart={<FolderOpenIcon />} onClick={() => change({ kind: "name", item: editing.item })}>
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
      pending={layout.pending || !layout.ready} error={error ?? layout.error} cancel={onClose} commit={(name) => {
        setError(undefined);
        if (layout.folders.some((folder) =>
          folder.id !== editing.folder?.id && folder.name.localeCompare(name, undefined, { sensitivity: "accent" }) === 0)) {
          setError("已有同名组。");
          return;
        }
        const save = editing.folder ? layout.rename(editing.folder.id, name) : layout.add(name, editing.item);
        void save.then((saved) => { if (saved) onClose(); });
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

type DropTarget = { parent: string; targetKey?: string; placement?: "before" | "after" | "inside" };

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
  const rows: RailRow[] = [
    ...(things.kind === "ready" ? things.content.filter((row) => !row.hidden && hasTabView(row.thingKind)) : []),
    ...(level?.sessions ?? []),
    ...(level?.places.filter((row) => workspace !== model.root || row.kind !== "workspace" ||
      row.workspaceKind !== Project.name) ?? []),
  ];
  const rowByKey = new Map(rows.filter((row) => !layout.wasRemoved(railItemKey(row))).map((row) => [railItemKey(row), row]));
  const itemKeys = rows.map(railItemKey).filter((key) => !layout.wasRemoved(key));
  const tree = reconcileTree(layout.folders, layout.tree, itemKeys);
  const folderById = useMemo(() => new Map(layout.folders.map((folder) => [folder.id, folder])), [layout.folders]);
  const rowModel = useMemo<RailModel>(() => ({
    ...model,
    menus: {
      ...model.menus,
      menu(row, levels) {
        const menu = model.menus.menu(row, levels);
        if (menu.kind !== "ready") return menu;
        return { ...menu, end: menu.end.map((item) => {
          if (item.kind !== "dialog" || item.dialog.kind !== "remove") return item;
          const dialog = item.dialog;
          return { ...item, dialog: { ...dialog, async remove(ctx) {
            const answer = await dialog.remove(ctx);
            await layout.confirmRemoval(railItemKey(row));
            return answer;
          } } };
        }) };
      },
    },
  }), [model, layout]);

  const drag = useRef<string | undefined>(undefined);
  const [dragging, setDragging] = useState<string>();
  const [drop, setDrop] = useState<DropTarget>();
  const finish = () => { drag.current = undefined; setDragging(undefined); setDrop(undefined); };
  const addToChat = useAddToChatOption();

  function dropAt(event: DragEvent<HTMLElement>): DropTarget | undefined {
    if (!(event.target instanceof Element)) return undefined;
    const node = event.target.closest<HTMLElement>("[data-forge-rail-node]");
    if (node && event.currentTarget.contains(node)) {
      const key = node.dataset.forgeRailNode!;
      const bounds = node.getBoundingClientRect();
      const ratio = bounds.height > 0 ? (event.clientY - bounds.top) / bounds.height : 0.5;
      if (ratio > 0.25 && ratio < 0.75) {
        const parent = isGroupKey(key) ? folderIdOfGroup(key)! : key;
        if (tree[parent] === undefined) return undefined;
        return { parent, targetKey: key, placement: "inside" };
      }
      const where = parentOf(tree, key);
      if (!where) return undefined;
      return { parent: where.parent, targetKey: key,
        placement: ratio < 0.5 ? "before" : "after" };
    }
    const container = event.target.closest<HTMLElement>("[data-forge-rail-container]");
    if (!container || !event.currentTarget.contains(container)) return undefined;
    const parent = container.dataset.forgeRailContainer!;
    if (tree[parent] === undefined) return undefined;
    return { parent, placement: "inside" };
  }

  function renderChildren(container: string, className: string, id: string, closed: boolean) {
    const content = (tree[container] ?? []).filter(hasVisibleNode).map(renderNode);
    const containerTarget = drop?.placement === "inside" && drop.parent === container && drop.targetKey === undefined;
    return (
      <div id={id} className={className} data-forge-rail-container={container}
        data-drop-target={containerTarget || undefined} hidden={closed}>
        {content.length > 0 ? <SideNavigation.Root><SideNavigation.List>{content}</SideNavigation.List></SideNavigation.Root> : null}
      </div>
    );
  }

  function drawRow(row: RailRow) {
    const key = railItemKey(row);
    const draggable = layout.ready && canCategorize(row, workspace, hasTabView);
    const workspaceType = row.kind !== "workspace" ? undefined
      : row.workspaceKind === SessionWorkspace.name ? "session" : "place";
    const reference = row.kind === "thing" || row.presence.kind !== "inert"
      ? addToChat(() => [rowReference(model, row)]) : undefined;
    const childKeys = tree[key] ?? [];
    const hasChildren = childKeys.some(hasVisibleNode);
    const closed = layout.closed(key);
    const childrenId = `forge-rail-children-${key.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
    const inside = drop?.parent === key && drop.placement === "inside" &&
      (drop.targetKey === undefined || drop.targetKey === key);
    return (
      <SideNavigation.Item className="forge-ui-rail-item-node" key={key}
        data-coding-item={row.kind === "thing" ? row.thing : row.workspace}
        data-coding-item-of={workspaceType} data-forge-rail-item-node={key}>
        <div className="forge-ui-rail-item" data-drop-target={inside || undefined}>
          <div className="forge-ui-rail-item-line" data-forge-rail-node={key}
            data-forge-drop={drop?.targetKey === key ? drop.placement : undefined}
            draggable={draggable || undefined} data-forge-rail-item={draggable ? key : undefined}
            data-forge-dragging={dragging === key || undefined}>
            {hasChildren ? (
              <button type="button" className="forge-ui-rail-item-toggle" aria-label={`${closed ? "展开" : "折叠"} ${row.name}`}
                aria-expanded={!closed} aria-controls={childrenId} onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  layout.toggleNode(key);
                }}><ChevronRightIcon className="forge-ui-disclosure" /></button>
            ) : <span className="forge-ui-rail-item-toggle-placeholder" aria-hidden="true" />}
            <ProjectReferenceRow name={row.name} option={reference}>
              <RailRowView model={rowModel} row={row} />
            </ProjectReferenceRow>
          </div>
          {renderChildren(key, "forge-ui-rail-children", childrenId, closed)}
        </div>
      </SideNavigation.Item>
    );
  }

  function renderFolder(folder: Folder) {
    const key = groupKey(folder.id);
    const content = tree[folder.id] ?? [];
    const childRows = content.flatMap((child) => {
      const row = rowByKey.get(child);
      return row ? [row] : [];
    });
    const FolderMark = folder.closed ? FolderIcon : FolderOpenIcon;
    const reference = addToChat(() => [`组：${folder.name}`, ...childRows.flatMap((row) => [" ", rowReference(model, row)])]);
    const items: SidebarOption[] = [
      reference,
      { id: "move", title: "移到组…", Icon: FolderOpenIcon,
        run: () => edit({ kind: "move", item: key, name: folder.name }) },
      { id: "rename", title: "重命名组…", Icon: EditIcon, run: () => edit({ kind: "name", folder }) },
      { id: "remove", title: "移除组", Icon: DeleteIcon, run: async () => { await layout.remove(folder.id); } },
    ];
    const inside = drop?.placement === "inside" && drop.parent === folder.id &&
      (drop.targetKey === undefined || drop.targetKey === key);
    return (
      <SideNavigation.Item className="forge-ui-rail-group-node" key={key} data-forge-rail-group-item={folder.id}>
        <div className="forge-ui-rail-folder" data-forge-rail-folder={folder.id} data-drop-target={inside || undefined}>
          <SidebarContextMenu target={{ kind: "category", workspace, name: folder.name, folder: folder.id }} items={items}>
            <div className="forge-ui-rail-folder-line" data-forge-rail-node={key}
              data-forge-drop={drop?.targetKey === key ? drop.placement : undefined}
              draggable={layout.ready} data-forge-rail-item={layout.ready ? key : undefined} data-forge-dragging={dragging === key || undefined}>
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
          {renderChildren(folder.id, "forge-ui-rail-folder-items", `forge-category-${folder.id}`, folder.closed === true)}
        </div>
      </SideNavigation.Item>
    );
  }

  function hasVisibleNode(key: string): boolean {
    return isGroupKey(key) || rowByKey.has(key) || (tree[key] ?? []).some(hasVisibleNode);
  }

  function renderNode(key: string): ReactNode {
    if (isGroupKey(key)) {
      const folder = folderById.get(folderIdOfGroup(key)!);
      return folder ? renderFolder(folder) : null;
    }
    const row = rowByKey.get(key);
    return row ? drawRow(row) : <Fragment key={key}>{(tree[key] ?? []).map(renderNode)}</Fragment>;
  }

  const rootContent = (tree[RAIL_ROOT] ?? []).filter(hasVisibleNode).map(renderNode);
  const draggedParent = dragging ? parentOf(tree, dragging)?.parent : undefined;
  return (
    <div className="forge-ui-project-items" data-coding-level={workspace} data-coding-places={workspace}
      onDragStart={(event) => {
        if (!(event.target instanceof Element)) return;
        const sourceRow = event.target.closest<HTMLElement>("[data-forge-rail-item]");
        const item = sourceRow?.dataset.forgeRailItem;
        if (!item || !event.currentTarget.contains(sourceRow)) return;
        drag.current = item;
        event.dataTransfer.setData("application/x-forge-project-item", "1");
        event.dataTransfer.effectAllowed = "move";
        setDragging(item);
      }}
      onDragEnd={finish}
      onDragOver={(event) => {
        if (!drag.current) return;
        const next = dropAt(event);
        if (!next || !canMoveNode(tree, layout.folders, drag.current, next.parent)) {
          setDrop(undefined);
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDrop(next);
      }}
      onDragLeave={(event) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setDrop(undefined);
      }}
      onDrop={(event) => {
        const item = drag.current;
        if (!item) return;
        const next = dropAt(event);
        if (!next || !canMoveNode(tree, layout.folders, item, next.parent)) return;
        event.preventDefault();
        const anchor = next.targetKey && (next.placement === "before" || next.placement === "after")
          ? { key: next.targetKey, side: next.placement } : undefined;
        void layout.move(item, next.parent, itemKeys, anchor);
        finish();
      }}
      onClickCapture={(event) => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          !(event.target instanceof Element)) return;
        const sessionLink = event.target.closest<HTMLElement>('[data-coding-item-of="session"] a[data-coding-row]');
        if (sessionLink) {
          const row = rowByKey.get(`session:${sessionLink.dataset.codingRow}`);
          if (row?.kind === "workspace" && openSession(row.workspace, row.name)) event.preventDefault();
          return;
        }
        const link = event.target.closest<HTMLAnchorElement>("a[data-coding-thing]");
        const id = link?.dataset.codingThing;
        if (id && openThing(id)) event.preventDefault();
      }}>
      {editing && !editing.folder && <FolderNameForm editing={editing} layout={layout} onClose={() => edit()} />}
      <div className="forge-ui-uncategorized" data-forge-rail-container={RAIL_ROOT}
        data-drop-target={drop?.parent === RAIL_ROOT && drop.targetKey === undefined && drop.placement === "inside" || undefined}>
        {dragging && draggedParent && draggedParent !== RAIL_ROOT && <p className="forge-ui-root-drop">拖到此处移到项目顶层</p>}
        {rootContent.length > 0 && <SideNavigation.Root><SideNavigation.List>{rootContent}</SideNavigation.List></SideNavigation.Root>}
        <div className="forge-ui-project-blank-context" />
      </div>
    </div>
  );
}
