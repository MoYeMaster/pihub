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
  const { overlap, error } = useAction(hold.kind === "ready" ? hold.held : undefined);
  const [result, setResult] = useState<{ records: ReturnType<typeof oldRailRecords>; warning: string | undefined }>();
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
      let skipped = 0;
      for (const receipt of backedUp) {
        if (await remote.migrate(receipt, ctx) !== "verified") skipped++;
      }
      return skipped;
    }).then((answer) => {
      if (!active || answer.kind !== "done") return;
      setResult({ records, warning: answer.value > 0
        ? `${answer.value} 个旧项目布局含冲突或无法读取。已保留原始备份，服务器现有布局优先。` : undefined });
    });
    return () => { active = false; };
  }, [remote, records, overlap]);
  return {
    ready: records?.length === 0 || (records !== undefined && result?.records === records),
    error: records?.length && (error || hold.kind === "failed")
      ? `旧项目布局未完成迁移。原始数据未删除；请刷新后重试。${error ? ` ${error}` : ""}`
      : undefined,
    warning: result?.records === records ? result?.warning : undefined,
  };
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
