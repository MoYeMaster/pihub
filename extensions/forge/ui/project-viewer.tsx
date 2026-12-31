// Host the same registered file viewers as the session File pane, using the project's Files grant.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { ErrorLine, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import type { FileViewer, ViewedFile, ViewerStatus } from "@earendil-works/pi-roam/v1/web/files";
import { useEffect, useState } from "react";
import { useProjectGit } from "./git-workbench.tsx";

export function ProjectViewer({ workspace, machine, path, viewer }: {
  workspace: WorkspaceId; machine: MachineId; path: string; viewer: FileViewer;
}) {
  const held = useHeld(Files, { workspace, machine }, [] as const);
  const files = held.kind === "ready" ? held.held.plain : undefined;
  const { overlap, error } = useAction(held.kind === "ready" ? held.held : undefined);
  const [file, setFile] = useState<ViewedFile>();
  const [status, report] = useState<ViewerStatus>({ kind: "loading" });
  const [revision, refresh] = useState(0);
  const git = useProjectGit();
  const reload = () => refresh(n => n + 1);
  useEffect(() => {
    setFile(undefined);
    report({ kind: "loading" });
    if (!files) return;
    let live = true;
    void overlap(ctx => files.info({ path }, ctx)).then(result => {
      if (!live || result.kind !== "done") return;
      const { name, size } = result.value;
      setFile({ name, path, size,
        url: async (lasts, ctx) => (await files.download({ path, lasts }, ctx)).url,
        page: async ctx => (await files.page({ path }, ctx)).url,
        text: async ctx => {
          const content = await files.read({ path }, ctx);
          return content.kind === "text" ? content.text : undefined;
        },
      });
    });
    return () => { live = false; };
  }, [files, path, revision, overlap]);
  if (held.kind === "unavailable") return <p>当前没有读取此文件的权限。</p>;
  if (held.kind === "failed") return <ErrorLine text={held.error} />;
  return <>
    {git && <git.Sync workspace={workspace} refresh={reload} />}
    <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 10 }}>
      <button type="button" onClick={reload}>刷新文件</button>
      {files && <button type="button" onClick={() => void overlap(async ctx => {
        const { url } = await files.download({ path }, ctx);
        if (ctx.abortSignal?.aborted) return;
        const link = document.createElement("a");
        link.href = url;
        link.download = file?.name ?? "";
        link.click();
      })}>下载文件</button>}
      {file && <small>{file.size.toLocaleString()} B</small>}
    </div>
    <ErrorLine text={error ?? (status.kind === "failed" ? status.text : undefined)} />
    {!error && status.kind === "loading" && <output>正在加载预览…</output>}
    {files && file && <div hidden={status.kind !== "shown"}>
      <viewer.component file={file} at={{ workspace, machine }} onStatus={report} />
    </div>}
  </>;
}
