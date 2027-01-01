// Holds the current workspace's organization and sends individual edits to its native store.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { emptyRailLayout, type RailEdit, RailOrganization } from "./rail-layout.ts";
import { canMoveNode, folderIdOfGroup, groupKey, parentOf, RAIL_ROOT } from "./rail-tree.ts";

const read = ["layout"] as const;

export function useRailFolders(workspace: WorkspaceId, imported: boolean) {
  const hold = useHeld(RailOrganization, { workspace }, read);
  const held = hold.kind === "ready" ? hold.held : undefined;
  const { overlap, error, pending } = useAction(held);
  const readError = hold.kind === "failed" ? hold.error : hold.kind === "unavailable" ? hold.why : undefined;
  const state = held?.data.layout ?? emptyRailLayout;
  const ready = imported && held !== undefined;
  const remote = held?.plain;
  return useMemo(() => {
    const removed = new Set(state.removed);
    const write = async (edit: RailEdit) => {
      // Native deletion can settle during an import. Its tombstone must still win over the old snapshot.
      if (!remote || (!ready && edit.kind !== "remove-item")) return false;
      return (await overlap((ctx) => remote.edit(edit, ctx))).kind === "done";
    };
    const closed = (key: string) => {
      const id = folderIdOfGroup(key);
      return id === undefined ? state.collapsed[key] === true : state.folders.find((folder) => folder.id === id)?.closed === true;
    };
    return {
      ready, error: error ?? readError, pending, folders: state.folders, tree: state.tree, closed,
      wasRemoved: (key: string) => removed.has(key),
      confirmRemoval: (key: string) => write({ kind: "remove-item", key }),
      parentOf(key: string) {
        const parent = parentOf(state.tree, key)?.parent;
        return parent === RAIL_ROOT ? undefined : parent;
      },
      canAssign(key: string, parent = RAIL_ROOT) {
        return ready && canMoveNode(state.tree, state.folders, key, parent);
      },
      assign: (key: string, parent = RAIL_ROOT) => write({ kind: "move", key, parent, visible: [] }),
      move: (key: string, parent: string, visible: string[], anchor?: { key: string; side: "before" | "after" }) =>
        write({ kind: "move", key, parent, visible, ...(anchor ? { anchor } : {}) }),
      add: (name: string, item?: string) => write({ kind: "add", id: crypto.randomUUID(), name, ...(item ? { item } : {}) }),
      rename: (id: string, name: string) => write({ kind: "rename", id, name }),
      toggle: (id: string) => write({ kind: "fold", key: groupKey(id), closed: !closed(groupKey(id)) }),
      toggleNode: (key: string) => write({ kind: "fold", key, closed: !closed(key) }),
      remove: (id: string) => write({ kind: "remove-group", id }),
    };
  }, [state, ready, remote, overlap, error, readError, pending]);
}
