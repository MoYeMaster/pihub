// Sidebar destinations stay mounted after their first visit, so switching tools doesn't reset them.
import { usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useContext, useEffect, useId } from "react";
import { SidebarControl } from "../app-frame.tsx";
import { type ActivityId, activities } from "./activity-catalog.ts";
import { ui } from "./settings.tsx";
import { HoverTip } from "./tooltip.tsx";

const ActivitySelection = ui.pageSlot<{ active: ActivityId; visited: readonly ActivityId[] }>("activity", {
	initial: { active: "items", visited: ["items"] },
});

export function ActivityBar({ panels, hidden }: { panels: Record<ActivityId, ReactNode>; hidden: readonly string[] }) {
	const id = useId();
	const control = useContext(SidebarControl);
	const [{ active: chosen, visited }, select] = usePageSlot(ActivitySelection);
	const allowed = activities.filter(({ id: key }) => !hidden.includes(key));
	const visible = allowed.length > 0 ? allowed : activities;
	const active = visible.find(({ id: key }) => key === chosen)?.id ?? visible[0].id;
	useEffect(() => {
		if (active === chosen) return;
		select({ active, visited: visited.includes(active) ? visited : [...visited, active] });
	}, [active, chosen, select, visited]);
	return (
		<div className="forge-ui-activity-layout">
			<nav className="forge-ui-activity-bar" aria-label="工作台活动栏">
				{visible.map(({ id: key, title, Icon }) => (
					<HoverTip text={title} side="inline-end" key={key}>
						<button
							className="forge-ui-icon forge-ui-activity-button"
							type="button"
							data-forge-activity={key}
							aria-label={title}
							aria-pressed={active === key}
							aria-controls={`${id}-${key}`}
							onClick={() => {
								if (key !== active)
									select({ active: key, visited: visited.includes(key) ? visited : [...visited, key] });
								if (control && (control.collapsed || key === active)) {
									control.setCollapsed(!control.collapsed);
								}
							}}
						>
							<Icon />
						</button>
					</HoverTip>
				))}
			</nav>
			{visible.map(({ id: key, title }) => (
				<section
					className="forge-ui-activity-panel"
					aria-label={title}
					id={`${id}-${key}`}
					key={key}
					data-forge-activity-panel={key}
					hidden={active !== key}
				>
					{visited.includes(key) && panels[key]}
				</section>
			))}
		</div>
	);
}
