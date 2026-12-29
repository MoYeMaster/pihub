// Ordering and nesting for project entries and groups. Tree keys are item keys or `group:<folderId>`.
export type RailFolder = { readonly id: string; readonly name: string; readonly closed?: boolean };
export type RailTree = Readonly<Record<string, readonly string[]>>;

export const RAIL_ROOT = "root";
const GROUP_PREFIX = "group:";
const ITEM_PREFIXES = ["session:", "thing:"] as const;

export function groupKey(id: string) {
  return `${GROUP_PREFIX}${id}`;
}

export function isGroupKey(key: string) {
  return key.startsWith(GROUP_PREFIX);
}

export function folderIdOfGroup(key: string) {
  return isGroupKey(key) ? key.slice(GROUP_PREFIX.length) : undefined;
}

export function isItemKey(key: string) {
  return ITEM_PREFIXES.some((prefix) => key.startsWith(prefix));
}

export function legacyTree(folders: readonly RailFolder[], membership: Readonly<Record<string, string>>): RailTree {
  const tree: Record<string, string[]> = { [RAIL_ROOT]: folders.map(({ id }) => groupKey(id)) };
  for (const folder of folders) tree[folder.id] = [];
  for (const [key, folder] of Object.entries(membership)) {
    if (folders.some(({ id }) => id === folder)) tree[folder]!.push(key);
  }
  return tree;
}

/** The stored tree, or the legacy membership layout when the stored tree is absent. */
export function rawTree(folders: readonly RailFolder[], membership: Readonly<Record<string, string>>, tree?: RailTree): RailTree {
  return tree ?? legacyTree(folders, membership);
}

/** Drop unknown, duplicated, cyclically nested nodes; append missing folders and items to the root in their given order. */
export function canonicalTree(
  folders: readonly RailFolder[],
  source: RailTree | undefined,
  membership: Readonly<Record<string, string>>,
  itemKeys: readonly string[],
): RailTree {
  const raw = rawTree(folders, membership, source);
  const folderIds = new Set(folders.map(({ id }) => id));
  const items = new Set(itemKeys);
  const result: Record<string, string[]> = { [RAIL_ROOT]: [] };
  for (const id of folderIds) result[id] = [];
  for (const key of items) result[key] = [];
  const placed = new Set<string>();
  const visit = (container: string, keys: readonly string[] | undefined, ancestors: ReadonlySet<string>) => {
    for (const key of keys ?? []) {
      if (isGroupKey(key)) {
        const id = folderIdOfGroup(key)!;
        if (!folderIds.has(id) || placed.has(key) || ancestors.has(key)) continue;
        placed.add(key);
        result[container]!.push(key);
        visit(id, raw[id], new Set([...ancestors, key]));
      } else if (items.has(key) && !placed.has(key) && !ancestors.has(key)) {
        placed.add(key);
        result[container]!.push(key);
        visit(key, raw[key], new Set([...ancestors, key]));
      }
    }
  };
  visit(RAIL_ROOT, raw[RAIL_ROOT], new Set());
  for (const { id } of folders) {
    const key = groupKey(id);
    if (placed.has(key)) continue;
    placed.add(key);
    result[RAIL_ROOT]!.push(key);
    visit(id, raw[id], new Set([key]));
  }
  for (const key of itemKeys) {
    if (placed.has(key)) continue;
    placed.add(key);
    result[RAIL_ROOT]!.push(key);
    visit(key, raw[key], new Set([key]));
  }
  return result;
}

/** A missing row from the current view is not evidence of deletion. */
export function reconcileTree(folders: readonly RailFolder[], tree: RailTree, visible: readonly string[]): RailTree {
  const items = new Set(visible);
  for (const [container, children] of Object.entries(tree)) {
    if (isItemKey(container)) items.add(container);
    for (const key of children) if (isItemKey(key)) items.add(key);
  }
  return canonicalTree(folders, tree, {}, [...items]);
}

/** Promote the children of a confirmed deletion to its former position. */
export function removeNode(tree: RailTree, key: string, container = key): RailTree {
  const where = parentOf(tree, key);
  if (!where && tree[container] === undefined) return tree;
  const next = { ...tree };
  if (where) {
    const siblings = [...next[where.parent]!];
    siblings.splice(where.index, 1, ...(tree[container] ?? []));
    next[where.parent] = siblings;
  } else if (tree[container]?.length) {
    next[RAIL_ROOT] = [...(next[RAIL_ROOT] ?? []), ...tree[container]];
  }
  delete next[container];
  return next;
}

export function sameTree(a: RailTree | undefined, b: RailTree | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const left = a[key] ?? [];
    const right = b[key] ?? [];
    if (left.length !== right.length || left.some((entry, index) => entry !== right[index])) return false;
  }
  return true;
}

export function parentOf(tree: RailTree, key: string): { readonly parent: string; readonly index: number } | undefined {
  for (const [parent, children] of Object.entries(tree)) {
    const index = children.indexOf(key);
    if (index >= 0) return { parent, index };
  }
  return undefined;
}

function nodeKeyOfContainer(folders: ReadonlySet<string>, container: string): string {
  return folders.has(container) ? groupKey(container) : container;
}

/** Whether `key` may be placed in `parent`, refusing self-nesting and any move below itself or its descendants. */
export function canMoveNode(tree: RailTree, folders: readonly RailFolder[], key: string, parent: string): boolean {
  const folderIds = new Set(folders.map(({ id }) => id));
  if (parent !== RAIL_ROOT && !folderIds.has(parent) && tree[parent] === undefined && !isItemKey(parent)) return false;
  let container = parent;
  while (container !== RAIL_ROOT) {
    if (nodeKeyOfContainer(folderIds, container) === key) return false;
    const up = parentOf(tree, nodeKeyOfContainer(folderIds, container));
    if (up === undefined) break;
    container = up.parent;
  }
  return true;
}

/** Move `key` (with its subtree) into `parent` at `index`, accounting for removal from the same container first. */
export function moveNode(tree: RailTree, key: string, parent: string, index: number): RailTree {
  const from = parentOf(tree, key);
  const source = from ? [...tree[from.parent]!] : [];
  if (from) source.splice(from.index, 1);
  const target = from?.parent === parent ? source : [...(tree[parent] ?? [])];
  let at = index;
  if (from?.parent === parent && from.index < index) at -= 1;
  at = Math.max(0, Math.min(at, target.length));
  target.splice(at, 0, key);
  const next: Record<string, readonly string[]> = { ...tree, [parent]: target };
  if (from && from.parent !== parent) next[from.parent] = source;
  return next;
}
