// Decodes version-one page slots and merges them without replacing an existing server placement.
import { arr, bool, checkValue, map, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import type { RailLayout } from "./rail-layout.ts";
import { isFolderId } from "./rail-layout-edits.ts";
import { canMoveNode, folderIdOfGroup, groupKey, legacyTree, moveNode, parentOf, RAIL_ROOT, reconcileTree, sameTree } from "./rail-tree.ts";

const legacy = obj({
  folders: arr(obj({ id: str(), name: str(), closed: opt(bool()) })),
  membership: opt(map(str())),
  tree: opt(map(arr(str()))),
  collapsed: opt(map(bool())),
});

export function migrateRailLayout(current: RailLayout, raw: string): { layout: RailLayout; status: "verified" | "conflict" | "unreadable" } {
  const saved = readLegacy(raw);
  if (saved === undefined) return { layout: current, status: "unreadable" };
  const source = saved.tree ?? legacyTree(saved.folders, saved.membership ?? {});
  const incoming = reconcileTree(saved.folders, source, []);
  const dead = new Set(current.removed);
  const placedAtRoot = new Set(current.placedAtRoot);
  const existing = new Map(current.folders.map((folder) => [folder.id, folder]));
  const folders = [...current.folders, ...saved.folders.filter(({ id }) => !existing.has(id) && !dead.has(groupKey(id)))];
  let tree = current.tree;
  // Work from the top down, so a new node can be placed under a parent imported by this same snapshot.
  const pending = [RAIL_ROOT];
  while (pending.length) {
    const parent = pending.pop()!;
    for (const key of incoming[parent] ?? []) {
      const id = folderIdOfGroup(key);
      pending.push(id ?? key);
      if (dead.has(key)) continue;
      const target = dead.has(parent) || dead.has(groupKey(parent)) || !canMoveNode(tree, folders, key, parent) ? RAIL_ROOT : parent;
      const placement = parentOf(tree, key);
      // The old page auto-listed every ungrouped row at root. That default is not evidence against an actual
      // relationship held by another browser. An explicit move to the root on the server is different.
      if (placement && (placement.parent !== RAIL_ROOT || target === RAIL_ROOT || placedAtRoot.has(key))) continue;
      const siblings = incoming[parent] ?? [];
      const following = siblings.slice(siblings.indexOf(key) + 1).find((sibling) => parentOf(tree, sibling)?.parent === target);
      const index = following === undefined ? (tree[target]?.length ?? 0) : parentOf(tree, following)!.index;
      tree = moveNode(tree, key, target, index);
    }
  }
  const collapsed = { ...current.collapsed };
  for (const [key, closed] of Object.entries(saved.collapsed ?? {})) {
    if (closed && !dead.has(key) && !parentOf(current.tree, key) && parentOf(tree, key)) collapsed[key] = true;
  }
  const layout = tree === current.tree && folders.length === current.folders.length
    ? current : { ...current, folders, tree, collapsed };
  // A receipt never claims a conflicting placement (or sibling order) was restored. The exact input stays backed up.
  const matches = sameTree(source, incoming) && saved.folders.every((folder) =>
    folders.some(({ id, name }) => id === folder.id && name === folder.name)) &&
    Object.entries(incoming).every(([parent, keys]) => {
      const expected = new Set(keys);
      const actual = (tree[parent] ?? []).filter((key) => expected.has(key));
      return keys.length === actual.length && keys.every((key, index) => key === actual[index]);
    });
  return { layout, status: matches ? "verified" : "conflict" };
}

function readLegacy(raw: string): Static<typeof legacy> | undefined {
  try {
    const record: unknown = JSON.parse(raw);
    if (!record || typeof record !== "object" || !("version" in record) || record.version !== 1 || !("value" in record)) return;
    if (checkValue(legacy, record.value) !== undefined) return;
    const value = record.value as Static<typeof legacy>;
    const ids = new Set<string>();
    for (const { id, name } of value.folders) {
      if (!name.trim() || !isFolderId(id) || ids.has(id)) return;
      ids.add(id);
    }
    return value;
  } catch {
    return undefined;
  }
}
