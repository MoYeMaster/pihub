// Native Chord tables for live personal rail organization and exact browser backups.
import { createHash } from "node:crypto";
import {
  allow, and, constant, deny, eq, type FacetHost, invalid, json, lit, method, obj, PersonId, type PiRoamPrincipal,
  queries, query, str, union, WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ui } from "./plugin.ts";
import { RailEdit, RailImport, RailLayout, RailOrganization, RailReceipt, emptyRailLayout } from "./rail-layout.ts";
import { editLayout } from "./rail-layout-edits.ts";
import { migrateRailLayout } from "./rail-layout-migration.ts";

const key = { person: PersonId, workspace: WorkspaceId };
const Rows = ui.table("rail-layouts", {
  version: 1, columns: { ...key, layout: json(RailLayout, { version: 1 }) }, key: ["person", "workspace"],
});
const Backups = ui.table("rail-layout-backups", {
  version: 1,
  columns: { ...key, id: str(), raw: str(), status: json(union([lit("pending"), RailReceipt]), { version: 1 }) },
  key: ["person", "workspace", "id"],
});
const Store = ui.local("rail-layout-store", {
  version: 1, params: {},
  members: {
    layouts: queries(RailLayout, { one: obj(key) }),
    edit: method(obj({ ...key, edit: RailEdit })),
    backup: method(obj({ ...key, raw: str() }), obj({ id: str() })),
    migrate: method(obj({ ...key, id: str() }), RailReceipt),
  },
});

export function serveRailLayout(host: FacetHost<PiRoamPrincipal>) {
  host.serve(Store, (_params, self) => {
    const rows = self.table(Rows);
    const backups = self.table(Backups);
    return {
      layouts: self.queries(rows, { reads: ["layout"], map: ({ layout }) => layout }, {
        one: ({ person, workspace }) => query(Rows).where((row) => and(eq(row.person, person), eq(row.workspace, workspace))),
      }),
      edit: ({ person, workspace, edit }, ctx) => self.tx(async (tx) => {
        const key = { person, workspace };
        const current = (await tx.get(rows, key))?.layout ?? emptyRailLayout;
        const layout = editLayout(current, edit);
        if (layout !== current) tx.put(rows, { ...key, layout });
        return null;
      }, ctx),
      backup: ({ person, workspace, raw }, ctx) => {
        const id = createHash("sha256").update(raw, "utf16le").digest("hex");
        return self.tx(async (tx) => {
          const key = { person, workspace, id };
          if (await tx.get(backups, key) === undefined) tx.put(backups, { ...key, raw, status: "pending" });
          return { id };
        }, ctx);
      },
      migrate: ({ person, workspace, id }, ctx) => self.tx(async (tx) => {
        const key = { person, workspace };
        const archived = await tx.get(backups, { ...key, id });
        if (archived === undefined) throw invalid("args", "rail migration: back up the browser record first");
        if (archived.status !== "pending") return archived.status;
        const current = (await tx.get(rows, key))?.layout ?? emptyRailLayout;
        const { layout, status } = migrateRailLayout(current, archived.raw);
        if (layout !== current) tx.put(rows, { ...key, layout });
        tx.put(backups, { ...archived, status });
        return status;
      }, ctx),
    };
  });
  // The remotes serve only the caller's metadata; workspace and thing admission still govern all native rows.
  const admit = (_params: object, principal: PiRoamPrincipal) => constant(principal.kind === "person"
    ? allow({ person: principal.person }) : deny("rail layout: only a person has a layout"));
  host.serve(RailOrganization, ({ workspace }, _principal, { person }, self) => {
    const store = self.get(Store, {});
    const key = { person, workspace };
    const value = self.liveQuery(store.layouts.one, key, { first: 1 });
    return {
      layout: self.derive([value], ([{ rows }]) => rows[0] ?? emptyRailLayout),
      edit: (edit, ctx) => store.edit({ ...key, edit }, ctx),
    };
  }, { admit });
  host.serve(RailImport, (_params, _principal, { person }, self) => {
    const store = self.get(Store, {});
    return {
      backup: (args, ctx) => store.backup({ ...args, person }, ctx),
      migrate: (args, ctx) => store.migrate({ ...args, person }, ctx),
    };
  }, { admit });
}
