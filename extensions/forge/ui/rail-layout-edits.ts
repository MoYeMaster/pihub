// Applies an individual rail edit to the latest server state, never to a client snapshot.
import { invalid } from "@earendil-works/pi-roam/v1";
import type { RailEdit, RailLayout } from "./rail-layout.ts";
import { canMoveNode, folderIdOfGroup, groupKey, isItemKey, moveNode, parentOf, RAIL_ROOT, reconcileTree, removeNode, sameTree } from "./rail-tree.ts";

export function isFolderId(id: string): boolean {
  // Folder ids double as tree object keys; item containers have their own prefix.
  return /^[\w.-]+$/.test(id) && id !== RAIL_ROOT && !Object.hasOwn(Object.prototype, id);
}

export function editLayout(state: RailLayout, edit: RailEdit): RailLayout {
  const { folders, tree, collapsed, removed, placedAtRoot } = state;
  switch (edit.kind) {
    case "add": {
      if (!isFolderId(edit.id) || removed.includes(groupKey(edit.id))) throw conflict("此组已不存在。");
      if (folders.some(({ id }) => id === edit.id)) return state;
      const name = groupName(state, edit.id, edit.name);
      const next = { ...state, folders: [...folders, { id: edit.id, name }],
        tree: { ...tree, [RAIL_ROOT]: [...(tree[RAIL_ROOT] ?? []), groupKey(edit.id)], [edit.id]: [] } };
      return edit.item === undefined ? next : editLayout(next, { kind: "move", key: edit.item, parent: edit.id, visible: [] });
    }
    case "rename": {
      const folder = folders.find(({ id }) => id === edit.id);
      if (!folder) throw conflict("此组已不存在。");
      const name = groupName(state, edit.id, edit.name);
      return name === folder.name ? state : { ...state, folders: folders.map((entry) => entry === folder ? { ...entry, name } : entry) };
    }
    case "fold": {
      const id = folderIdOfGroup(edit.key);
      if (id !== undefined) {
        const folder = folders.find((entry) => entry.id === id);
        return !folder || (folder.closed === true) === edit.closed ? state
          : { ...state, folders: folders.map((entry) => entry === folder ? { ...entry, closed: edit.closed } : entry) };
      }
      if (!isItemKey(edit.key) || removed.includes(edit.key) || (collapsed[edit.key] === true) === edit.closed) return state;
      const next = { ...collapsed };
      if (edit.closed) next[edit.key] = true;
      else delete next[edit.key];
      return { ...state, collapsed: next };
    }
    case "remove-group":
      if (!folders.some(({ id }) => id === edit.id)) return state;
      return { ...state, folders: folders.filter(({ id }) => id !== edit.id),
        tree: removeNode(tree, groupKey(edit.id), edit.id), removed: [...removed, groupKey(edit.id)],
        placedAtRoot: placedAtRoot.filter((key) => key !== groupKey(edit.id)) };
    case "remove-item": {
      if (removed.includes(edit.key)) return state;
      const next = { ...collapsed };
      delete next[edit.key];
      return { ...state, tree: removeNode(tree, edit.key), collapsed: next, removed: [...removed, edit.key],
        placedAtRoot: placedAtRoot.filter((key) => key !== edit.key) };
    }
    case "move": {
      const dead = new Set(removed);
      const id = folderIdOfGroup(edit.key);
      if (dead.has(edit.key) || (id === undefined ? !isItemKey(edit.key) : !folders.some((folder) => folder.id === id))) {
        throw conflict("要移动的条目或组已不存在。");
      }
      const base = reconcileTree(folders, tree, [...edit.visible.filter((key) => !dead.has(key)), ...(id === undefined ? [edit.key] : [])]);
      if (!Object.hasOwn(base, edit.parent) || !canMoveNode(base, folders, edit.key, edit.parent)) {
        throw conflict("目标已改变，或目标位于条目自身的下级。请重试。");
      }
      const anchor = edit.anchor === undefined ? undefined : parentOf(base, edit.anchor.key);
      if (edit.anchor !== undefined && anchor?.parent !== edit.parent) throw conflict("目标位置已改变。请重试。");
      const index = anchor === undefined ? (base[edit.parent]?.length ?? 0) : anchor.index + (edit.anchor?.side === "after" ? 1 : 0);
      const next = moveNode(base, edit.key, edit.parent, index);
      const target = folders.find(({ id }) => id === edit.parent);
      const opened = editLayout(state, { kind: "fold", key: target ? groupKey(target.id) : edit.parent, closed: false });
      const atRoot = placedAtRoot.includes(edit.key);
      const pinned = edit.parent === RAIL_ROOT ? (atRoot ? placedAtRoot : [...placedAtRoot, edit.key])
        : (atRoot ? placedAtRoot.filter((key) => key !== edit.key) : placedAtRoot);
      return sameTree(tree, next) && pinned === placedAtRoot ? opened : { ...opened, tree: next, placedAtRoot: pinned };
    }
  }
}

function groupName(state: RailLayout, id: string, value: string): string {
  const name = value.trim();
  if (!name) throw conflict("组名称不能为空。");
  if (state.folders.some((folder) => folder.id !== id && folder.name.localeCompare(name, undefined, { sensitivity: "accent" }) === 0)) {
    throw conflict("已有同名组。");
  }
  return name;
}

function conflict(message: string) {
  return invalid("args", message);
}
