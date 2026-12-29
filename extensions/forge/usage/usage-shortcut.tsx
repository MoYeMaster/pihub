import { MonitoringIcon, SheetFrame, useMe, useSheet } from "@earendil-works/pi-roam/v1/web";
import { UsageReport } from "./panel.tsx";
import css from "./quota.module.css";
import "./usage.css";

/** Opens the owner-only report from the model providers group of Forge UI's shortcut card. */
export function UsageShortcut() {
	const me = useMe();
	const sheet = useSheet();
	const open = sheet.isOpen("report");
	if (me?.kind !== "person" || !me.owner) return null;
	return (
		<>
			<button
				type="button"
				className={css.shortcut}
				aria-label="使用情况"
				title="使用情况"
				aria-expanded={open}
				onClick={() => sheet.open("report")}
			>
				<MonitoringIcon />
				<span>使用情况</span>
			</button>
			{open && (
				<SheetFrame title="使用情况" onClose={sheet.close}>
					<div className={css.sheet} data-forge-usage-sheet="">
						<UsageReport />
					</div>
				</SheetFrame>
			)}
		</>
	);
}
