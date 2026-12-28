import { useGitChanges, useGitSidebar } from "./git-workbench.tsx";
import { sessionOf, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type SidePartToken, useLinks, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionParts, SessionSideProvider, type SessionPart, type SessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo, useState } from "react";
import { SidebarSections } from "./contract.web.ts";

type NativeTool = Extract<SessionPart, { slot: "side" }>;
export type SidebarSession = { workspace: WorkspaceId; name?: string };

export const changesSectionId = "pi.vcs.changes";
export const gitSectionId = "forge.git.sidebar";
export const dedicatedSectionIds: ReadonlySet<string> = new Set([changesSectionId, gitSectionId, "forge.ui.files"]);

export function useSidebarToolCatalog() {
  const sections = useRegistry(SidebarSections);
  const git = useGitSidebar();
  const changes = useGitChanges();
  const parts = useRegistry(SessionParts);
  return useMemo(() => [
    ...(sections ?? []).map((section) => ({ ...section, kind: "plugin" as const })),
    ...(git && !sections?.some(({ id }) => id === git.id) ? [{ ...git, kind: "plugin" as const }] : []),
    ...(changes && !sections?.some(({ id }) => id === changes.id) ? [{ ...changes, kind: "plugin" as const }] : []),
    ...(parts ?? []).flatMap((part) =>
      part.slot === "side" && part.opens === "menu" && part.part.startsWith("pi.") && part.part !== "pi.files.pane" &&
      !(changes && part.part === changesSectionId)
        ? [{ ...part, kind: "native" as const, id: part.part, defaultOpen: false }]
        : []
    ),
  ], [sections, git, changes, parts]);
}

export function sidebarToolEnabled(
  tool: ReturnType<typeof useSidebarToolCatalog>[number],
  hidden: readonly string[],
  nativeVisibility: Readonly<Record<string, boolean>>,
) {
  if (tool.id === changesSectionId) return nativeVisibility[tool.id] ?? true;
  return tool.kind === "native" ? nativeVisibility[tool.id] ?? false : !hidden.includes(tool.id);
}

export function NativeSidebarTool({ tool, session }: { tool: NativeTool; session?: SidebarSession }) {
  if (!session) return <p className="forge-ui-project-status">打开一个项目会话后即可使用。</p>;
  return <SessionTool key={session.workspace} tool={tool} session={session} />;
}

function SessionTool({ tool, session }: { tool: NativeTool; session: SidebarSession }) {
  const conversation = useMainConversation(sessionOf(session.workspace));
  const parts = useRegistry(SessionParts);
  const links = useLinks();
  const [piece, setPiece] = useState(() => tool.pieceOf(undefined));
  const side: SessionSide = {
    area: `forge-sidebar:${session.workspace}:${tool.part}`,
    open(entry: SidePartToken<unknown> | ThingId, value?: unknown) {
      const target = { kind: "workspace" as const, workspace: session.workspace };
      if (typeof entry === "string") {
        links.open(target, { kind: "piece", piece: ["~thing", entry] });
        return;
      }
      const part = parts?.find((candidate) => candidate.slot === "side" && candidate.part === entry.part);
      if (part?.slot === "side") {
        links.open(target, { kind: "piece", piece: ["~side", part.part, ...part.pieceOf(value)] });
      }
    },
  };
  const View = tool.component;
  return (
    <SessionSideProvider value={side}>
      {session.name && <p className="forge-ui-project-status">会话 · {session.name}</p>}
      {conversation.kind === "ready"
        ? <View session={sessionOf(session.workspace)} conversation={conversation.main} piece={piece} onPiece={setPiece} />
        : <p className="forge-ui-project-status">{conversation.kind === "loading" ? "正在读取会话…" : "无法读取会话。"}</p>}
    </SessionSideProvider>
  );
}
