// Reuse both project tab stores without moving a tab or changing the desktop split.
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { createPortal } from "@earendil-works/pi-roam/v1/web";
import type { SessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { type ComponentType, useContext, useEffect, useState } from "react";
import { SessionViewMenu } from "./dock.tsx";
import type { DockZone } from "./dock-splitter.tsx";
import { EmbeddedSession, ProjectTabItems, ProjectTabPanels, useProjectTabs } from "./project-tabs.tsx";
import { TabStrip } from "./tab-strip.tsx";

export function PhoneTabs({ workspace, existing, zone, show }: {
  workspace: WorkspaceId;
  existing: readonly { id: ThingId; name: string }[];
  zone: DockZone | null;
  show: (zone: DockZone | null) => void;
}) {
  const session = useProjectTabs(workspace, "session");
  const files = useProjectTabs(workspace, "workspace");
  const [viewTools, setViewTools] = useState<HTMLSpanElement | null>(null);
  const [saveTarget, setSaveTarget] = useState<HTMLSpanElement | null>(null);
  const current = zone === "session" ? session : files;
  useEffect(() => {
    if (zone && !current.active) show(null);
  }, [zone, current.active, show]);
  const available = session.active ? "session" : files.active ? "workspace" : null;
  return <>
    {zone === null && available && (
      <button type="button" className="forge-phone-resume" onClick={() => show(available)}>
        标签页 ({session.tabs.length + files.tabs.length})
      </button>
    )}
    <div className="forge-phone-tabs" hidden={!zone}>
      <div className="forge-phone-tools">
        <button type="button" onClick={() => show(null)}>返回列表</button>
        <TabStrip label="项目标签">
          {(["session", "workspace"] as const).map((side) => {
            const tabs = side === "session" ? session : files;
            return <ProjectTabItems key={side} existing={existing} workspace={workspace} zone={side}
              tabs={{ ...tabs, active: side === zone ? tabs.active : undefined,
                select: (id) => { tabs.select(id); show(side); } }} />;
          })}
        </TabStrip>
        <span className="forge-phone-view-tools" ref={setViewTools} />
        <span ref={setSaveTarget} />
      </div>
      <ProjectTabPanels tabs={session} workspace={workspace} zone="session" hidden={zone !== "session"} viewTools={viewTools} saveTarget={saveTarget} />
      <ProjectTabPanels tabs={files} workspace={workspace} zone="workspace" hidden={zone !== "workspace"} viewTools={viewTools} saveTarget={saveTarget} />
    </div>
  </>;
}

/** The native phone session uses SessionStripView, not desktop PaneLayout.
 * Move its view actions into the project toolbar only for an embedded session.
 */
export function PhoneSessionStrip({ tabs, BuiltIn }: { readonly tabs: SessionTabs; readonly BuiltIn?: ComponentType<{ readonly tabs: SessionTabs }> }) {
  const embedded = useContext(EmbeddedSession);
  const shown = usePaneShown();
  if (!embedded) return BuiltIn ? <BuiltIn tabs={tabs} /> : <div className="forge-phone-tools"><SessionViewMenu /></div>;
  return shown && embedded.viewTools ? createPortal(<SessionViewMenu />, embedded.viewTools) : null;
}
