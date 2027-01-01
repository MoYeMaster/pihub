// Holds the current workspace's organization and sends individual edits to its native store.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { emptyRailLayout, type RailEdit, RailOrganization } from "./rail-layout.ts";
import { ui } from "./settings.tsx";
import { canMoveNode, groupKey, parentOf, RAIL_ROOT } from "./rail-tree.ts";

const read = ["layout"] as const;
const Folded = ui.pageSlot("project-folded", {
  initial: [] as string[],
  stored: { version: 1, parse: (value: unknown) => Array.isArray(value)
    ? value.filter((key): key is string => typeof key === "string") : undefined },
});

export function useRailFolders(workspace: WorkspaceId, imported: boolean) {
  const hold = useHeld(RailOrganization, { workspace }, read);
  const held = hold.kind === "ready" ? hold.held : undefined;
  const { overlap, error, pending } = useAction(held);
  const readError = hold.kind === "failed" ? hold.error : hold.kind === "unavailable" ? hold.why : undefined;
  const state = held?.data.layout ?? emptyRailLayout;
  const ready = imported && held !== undefined;
  const remote = held?.plain;
  const [folded, setFolded] = usePageSlot(Folded, workspace);
  return useMemo(() => {
    const removed = new Set(state.removed);
    const write = async (edit: RailEdit) => {
      // Native deletion can settle during an import. Its tombstone must still win over the old snapshot.
      if (!remote || (!ready && edit.kind !== "remove-item")) return false;
      return (await overlap((ctx) => remote.edit(edit, ctx))).kind === "done";
    };
    const toggleNode = (key: string) => setFolded((before) => before.includes(key)
      ? before.filter((entry) => entry !== key) : [...before, key]);
    const move = async (edit: Extract<RailEdit, { kind: "move" }>) => {
      if (!await write(edit)) return false;
      if (edit.parent !== RAIL_ROOT) {
        const key = state.folders.some(({ id }) => id === edit.parent) ? groupKey(edit.parent) : edit.parent;
        setFolded((before) => before.includes(key) ? before.filter((entry) => entry !== key) : before);
      }
      return true;
    };
    return {
      ready, error: error ?? readError, pending, folders: state.folders, tree: state.tree, closed: (key: string) => folded.includes(key),
      wasRemoved: (key: string) => removed.has(key),
      confirmRemoval: (key: string) => write({ kind: "remove-item", key }),
      parentOf(key: string) {
        const parent = parentOf(state.tree, key)?.parent;
        return parent === RAIL_ROOT ? undefined : parent;
      },
      canAssign(key: string, parent = RAIL_ROOT) {
        return ready && canMoveNode(state.tree, state.folders, key, parent);
      },
      assign: (key: string, parent = RAIL_ROOT) => move({ kind: "move", key, parent, visible: [] }),
      move: (key: string, parent: string, visible: string[], anchor?: { key: string; side: "before" | "after" }) =>
        move({ kind: "move", key, parent, visible, ...(anchor ? { anchor } : {}) }),
      add: (name: string, item?: string) => write({ kind: "add", id: crypto.randomUUID(), name, ...(item ? { item } : {}) }),
      rename: (id: string, name: string) => write({ kind: "rename", id, name }),
      toggleNode,
      remove: (id: string) => write({ kind: "remove-group", id }),
    };
  }, [state, ready, remote, overlap, error, readError, pending, folded, setFolded]);
}
