// Sidebar destinations stay mounted after their first visit, so switching tools doesn't reset them.
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { createPortal, useNarrowViewport, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { PhoneTabs } from "./phone-tabs.tsx";
import { PhoneZone } from "./project-tabs.tsx";
import "./phone.css";
import { activities, type ActivityId } from "./activity-catalog.ts";
import { ui } from "./settings.tsx";
import { HoverTip } from "./tooltip.tsx";

const ActivitySelection = ui.pageSlot<{ active: ActivityId; visited: readonly ActivityId[] }>("activity", {
  initial: { active: "items", visited: ["items"] },
});

export function ActivityBar({ panels, hidden, workspace, existing }: {
  workspace: WorkspaceId; existing: readonly { id: ThingId; name: string }[];
  panels: Record<ActivityId, ReactNode>; hidden: readonly string[] }) {
  const id = useId();
  const narrow = useNarrowViewport();
  const [zone, show] = usePageSlot(PhoneZone, workspace);
  const [main, setMain] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!narrow) return;
    setMain(document.querySelector('[data-coding-app="phone"] > main'));
    // Roam keeps the drawer mounted. Hidden tabs must not mark conversations read.
    const drawer = bar.current?.closest("[data-coding-drawer-kept]");
    if (!drawer) return;
    const sync = () => setOpen(drawer.hasAttribute("data-coding-drawer"));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(drawer, { attributes: true, attributeFilter: ["data-coding-drawer"] });
    return () => observer.disconnect();
  }, [narrow]);
  const bar = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [{ active: chosen, visited }, select] = usePageSlot(ActivitySelection);
  useEffect(() => {
    const sidebar = bar.current?.closest("[data-coding-sidebar]");
    if (!sidebar) {
      setCollapsed(false);
      return;
    }
    const sync = () => setCollapsed(sidebar.hasAttribute("data-collapsed"));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(sidebar, { attributes: true, attributeFilter: ["data-collapsed"] });
    return () => observer.disconnect();
  }, []);
  const allowed = activities.filter(({ id: key }) => !hidden.includes(key));
  const visible = allowed.length > 0 ? allowed : activities;
  const active = visible.find(({ id: key }) => key === chosen)?.id ?? visible[0].id;
  useEffect(() => {
    if (active === chosen) return;
    select({ active, visited: visited.includes(active) ? visited : [...visited, active] });
  }, [active, chosen, select, visited]);
  const navigation = (outside: boolean) => (
      <nav className="forge-ui-activity-bar" aria-label="工作台活动栏">
        {visible.map(({ id: key, title, Icon }) => (
          <HoverTip text={title} side="inline-end" key={key}>
            <button className="forge-ui-icon forge-ui-activity-button" type="button" data-forge-activity={key}
              aria-label={title} aria-pressed={active === key} aria-controls={`${id}-${key}`}
              onClick={() => {
                if (key !== active) select({ active: key, visited: visited.includes(key) ? visited : [...visited, key] });
                if (narrow) {
                  show(null);
                  if (outside) document.querySelector<HTMLButtonElement>("[data-coding-rail-open]")?.click();
                } else if (collapsed || key === active) {
                  document.querySelector<HTMLButtonElement>("[data-forge-sidebar-toggle]")?.click();
                }
              }}>
              <Icon />{narrow && <span>{title}</span>}
            </button>
          </HoverTip>
        ))}
      </nav>
  );
  return (
    <div className="forge-ui-activity-layout" ref={bar} data-phone={narrow || undefined}>
      {narrow && main && createPortal(<div className="forge-phone-launch">{navigation(true)}</div>, main)}
      {navigation(false)}
      {narrow && <PhoneTabs workspace={workspace} existing={existing} zone={open ? zone : null} show={show} />}
      {visible.map(({ id: key, title }) => (
        <section className="forge-ui-activity-panel" aria-label={title} id={`${id}-${key}`} key={key}
          data-forge-activity-panel={key} hidden={active !== key || (narrow && zone !== null)}>
          {visited.includes(key) && panels[key]}
        </section>
      ))}
    </div>
  );
}
