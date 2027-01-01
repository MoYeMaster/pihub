// Personal project organization: the live layout and the edits a client can ask the server to apply.
import { arr, bool, lit, map, method, obj, oneOf, opt, PersonId, Server, type Static, str, union, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ui } from "./plugin.ts";
import { RAIL_ROOT } from "./rail-tree.ts";

const key = str({ min: 1 });
const name = str({ min: 1 });
const item = str({ pattern: "^(session|thing):.+$" });
const folder = obj({ id: key, name, closed: opt(bool()) });
export const RailLayout = obj({
  folders: arr(folder),
  tree: map(arr(key)),
  collapsed: map(bool()),
  removed: arr(key),
  placedAtRoot: arr(key),
});
export type RailLayout = Static<typeof RailLayout>;

export const emptyRailLayout: RailLayout = {
  folders: [], tree: { [RAIL_ROOT]: [] }, collapsed: {}, removed: [], placedAtRoot: [],
};

export const RailEdit = union([
  obj({ kind: lit("add"), id: key, name, item: opt(key) }),
  obj({ kind: lit("rename"), id: key, name }),
  obj({ kind: lit("fold"), key, closed: bool() }),
  obj({ kind: lit("remove-group"), id: key }),
  obj({ kind: lit("remove-item"), key: item }),
  obj({ kind: lit("move"), key, parent: key, visible: arr(item),
    anchor: opt(obj({ key, side: oneOf("before", "after") })) }),
]);
export type RailEdit = Static<typeof RailEdit>;

export const RailReceipt = oneOf("verified", "conflict", "unreadable");

export const RailOrganization = ui.remote("rail-organization", {
  version: 1,
  params: { workspace: WorkspaceId },
  hostAddress: () => Server(),
  admission: obj({ person: PersonId }),
  state: { layout: RailLayout },
  methods: { edit: method(RailEdit) },
});

export const RailImport = ui.remote("rail-import", {
  version: 1,
  params: {},
  hostAddress: () => Server(),
  admission: obj({ person: PersonId }),
  methods: {
    backup: method(obj({ workspace: WorkspaceId, raw: str() }), obj({ id: key })),
    migrate: method(obj({ workspace: WorkspaceId, id: key }), RailReceipt),
  },
});
