// Finds this person's old rail slots on the current origin and backs up all of them before any import.
import type { PersonId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { RailImport } from "./rail-layout.ts";

const params = {};

export function useRailImport() {
  const me = useMe();
  const person = me?.kind === "person" ? me.person : undefined;
  const [snapshot, setSnapshot] = useState<{ person: PersonId; records: ReturnType<typeof oldRailRecords> }>();
  const records = snapshot?.person === person ? snapshot?.records : undefined;
  const hold = useHeld(RailImport, records?.length ? params : undefined, [] as const);
  const remote = hold.kind === "ready" ? hold.held.plain : undefined;
  const { overlap } = useAction(hold.kind === "ready" ? hold.held : undefined);
  const [finished, setFinished] = useState<typeof records>();
  useEffect(() => {
    if (person !== undefined) setSnapshot({ person, records: oldRailRecords(person) });
  }, [person]);
  useEffect(() => {
    if (!remote || !records?.length) return;
    let active = true;
    void overlap(async (ctx) => {
      const backedUp = [];
      for (const record of records) {
        const { id } = await remote.backup(record, ctx);
        backedUp.push({ workspace: record.workspace, id });
      }
      for (const receipt of backedUp) await remote.migrate(receipt, ctx);
    }).then(() => {
      // A failed import leaves the original records for retry; it must not lock the live layout.
      if (active) setFinished(records);
    });
    return () => { active = false; };
  }, [remote, records, overlap]);
  return records !== undefined &&
    (records.length === 0 || finished === records || hold.kind === "failed" || hold.kind === "unavailable");
}

function oldRailRecords(person: PersonId) {
  const records: { workspace: WorkspaceId; raw: string }[] = [];
  // The shipped v1 page-slot format keys each workspace by its exact id. Do not open the old slot: its normal read
  // writes a refreshed record and can evict other slots when localStorage is full.
  const prefix = `pi.page-slot:${person}:forge.ui.project-categories:`;
  try {
    const storage = window.localStorage;
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const raw = storage.getItem(key);
      if (raw !== null) records.push({ workspace: key.slice(prefix.length) as WorkspaceId, raw });
    }
  } catch {
    // This origin has no accessible browser storage; never send an empty replacement.
  }
  return records;
}
