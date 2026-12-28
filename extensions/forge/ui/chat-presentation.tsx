import { useProjectGit } from "./git-workbench.tsx";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { createPortal, usePageSlot, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, StepsPane, type StepsSpot } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useState } from "react";
import type { DockZone } from "./dock-splitter.tsx";
import { ChatTokenLabels } from "./chat-tokens.tsx";
import { ChatTimeline } from "./chat-timeline.tsx";
import { CurrentProject, useProjectTabs } from "./project-tabs.tsx";

type InlineRun = { row: HTMLElement; trigger: HTMLElement; spot: StepsSpot };

export function ChatPresentation({ session, workspace, destination = "workspace", children }: {
  session: SessionId; workspace?: WorkspaceId; destination?: DockZone; children: ReactNode;
}) {
  const parts = useRegistry(SessionParts);
  const git = useProjectGit();
  const [current] = usePageSlot(CurrentProject);
  const place = workspace ?? current ?? undefined;
  const tabs = useProjectTabs(place, destination);
  const steps = parts?.find((part) => part.slot === "side" && part.part === StepsPane.part);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [runs, setRuns] = useState<InlineRun[]>([]);
  useEffect(() => {
    if (!root || !runs.length) return;
    const observer = new MutationObserver(() => {
      if (runs.some(({ row }) => !root.contains(row))) setRuns((previous) => previous.filter(({ row }) => root.contains(row)));
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [root, runs]);
  useEffect(() => {
    for (const { trigger } of runs) trigger.setAttribute("aria-expanded", "true");
    return () => {
      for (const { trigger } of runs) trigger.setAttribute("aria-expanded", "false");
    };
  }, [runs]);

  return (
    <div className="forge-ui-chat-presentation" ref={setRoot} onClickCapture={(event) => {
      if (steps?.slot !== "side" || !(event.target instanceof Element)) return;
      const trigger = event.target.closest<HTMLElement>("button[data-transcript-activity], button[data-transcript-step-row]");
      const row = trigger?.closest<HTMLElement>("[data-row-key]");
      if (!trigger || !row) return;
      const conversation = trigger.closest<HTMLElement>("[data-transcript]")?.dataset.transcript as ConversationKey | undefined;
      const anchor = row.dataset.scrollAnchor;
      const value = trigger.dataset.value;
      const step = value && value !== "done" && value !== "waiting" ? value : undefined;
      // A committed run's anchor identifies its last step. The built-in Steps view accepts any step of the run.
      const run = anchor?.startsWith("run:") ? anchor.slice(4) : step;
      if (!conversation || !run) return;
      event.preventDefault();
      event.stopPropagation();
      setRuns((previous) => {
        const other = previous.filter((open) => open.row !== row && open.row.isConnected);
        return previous.some((open) => open.row === row)
          ? other : [...other, { row, trigger, spot: { conversation, run, step: step ?? run } }];
      });
    }}>
      {children}
      {root && git && place && <git.ConversationChanges root={root} session={session} workspace={place}
        open={(target) => tabs.openConversationDiff({ ...target, workspace: place })} />}
      {root && <ChatTokenLabels root={root} session={session} />}
      {root && <ChatTimeline root={root} session={session} />}
      {steps?.slot === "side" && runs.map(({ row, spot }) => createPortal(
        <div className="forge-ui-inline-steps">
          <steps.component session={session} conversation={spot.conversation} piece={steps.pieceOf(spot)} onPiece={() => {}} />
        </div>, row, row.dataset.rowKey,
      ))}
    </div>
  );
}

/** A subagent transcript's own presentation root: only its conversation changes, no main-conversation tokens or timeline. */
export function SubagentPresentation({ session, workspace, destination = "workspace", children }: {
  session: SessionId; workspace?: WorkspaceId; destination?: DockZone; children: ReactNode;
}) {
  const git = useProjectGit();
  const [current] = usePageSlot(CurrentProject);
  const place = workspace ?? current ?? undefined;
  const tabs = useProjectTabs(place, destination);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  return (
    <div className="forge-ui-chat-presentation" ref={setRoot}>
      {children}
      {root && git && place && <git.ConversationChanges root={root} session={session} workspace={place}
        open={(target) => tabs.openConversationDiff({ ...target, workspace: place })} />}
    </div>
  );
}
