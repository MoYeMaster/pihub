// Sidebar destinations stay mounted after their first visit, so switching tools doesn't reset them.
import { usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { activities, type ActivityId } from "./activity-catalog.ts";
import { ui } from "./settings.tsx";
import { HoverTip } from "./tooltip.tsx";

const ActivitySelection = ui.pageSlot<{ active: ActivityId; visited: readonly ActivityId[] }>("activity", {
  initial: { active: "items", visited: ["items"] },
});

export function ActivityBar({ panels, hidden }: { panels: Record<ActivityId, ReactNode>; hidden: readonly string[] }) {
  const id = useId();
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
  return (
    <div className="forge-ui-activity-layout" ref={bar}>
      <nav className="forge-ui-activity-bar" aria-label="工作台活动栏">
        {visible.map(({ id: key, title, Icon }) => (
          <HoverTip text={title} side="inline-end" key={key}>
            <button className="forge-ui-icon forge-ui-activity-button" type="button" data-forge-activity={key}
              aria-label={title} aria-pressed={active === key} aria-controls={`${id}-${key}`}
              onClick={() => {
                if (key !== active) select({ active: key, visited: visited.includes(key) ? visited : [...visited, key] });
                if (collapsed || key === active) {
                  document.querySelector<HTMLButtonElement>("[data-forge-sidebar-toggle]")?.click();
                }
              }}>
              <Icon />
            </button>
          </HoverTip>
        ))}
      </nav>
      {visible.map(({ id: key, title }) => (
        <section className="forge-ui-activity-panel" aria-label={title} id={`${id}-${key}`} key={key}
          data-forge-activity-panel={key} hidden={active !== key}>
          {visited.includes(key) && panels[key]}
        </section>
      ))}
    </div>
  );
}
