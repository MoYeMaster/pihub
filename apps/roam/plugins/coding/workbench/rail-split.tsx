import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ChevronRightIcon, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { ui } from "./settings.tsx";

type RailLayout = { split: number; upperClosed: boolean; lowerClosed: boolean };
const initial: RailLayout = { split: 57, upperClosed: false, lowerClosed: false };
const RailLayoutSlot = ui.pageSlot("rail-layout", {
	initial,
	stored: {
		version: 1,
		parse(value: unknown): RailLayout {
			const state = value as Partial<RailLayout> | null;
			return {
				split:
					typeof state?.split === "number" && Number.isFinite(state.split) ? clamp(state.split) : initial.split,
				upperClosed: state?.upperClosed === true,
				lowerClosed: state?.lowerClosed === true,
			};
		},
	},
});

const min = 18;
const max = 82;
const clamp = (value: number) => Math.max(min, Math.min(max, Math.round(value)));

export function RailSplit({
	title,
	workspace,
	ready,
	upper,
	upperActions,
	upperTools,
	titleMenu,
	lower,
	tools,
}: {
	title: string;
	workspace: WorkspaceId;
	ready: boolean;
	upper: ReactNode;
	upperActions: ReactNode;
	upperTools?: ReactNode;
	titleMenu?: (trigger: ReactNode) => ReactNode;
	lower: ReactNode;
	tools: { id?: string; title: string; toolbar?: ReactNode; switcher: (show: () => void) => ReactNode } | null;
}) {
	const [layout, save] = usePageSlot(RailLayoutSlot);
	const [preview, setPreview] = useState<number>();
	const panes = useRef<HTMLDivElement>(null);
	const dragged = useRef(layout.split);
	const upperId = useId();
	const lowerId = useId();
	const upperClosed = tools !== null && layout.upperClosed;
	const lowerClosed = tools === null || layout.lowerClosed;
	const upperScroll = useRef<HTMLDivElement>(null);
	const scrollByProject = useRef(new Map<WorkspaceId, number>());
	useLayoutEffect(() => {
		if (ready && !upperClosed && upperScroll.current) {
			upperScroll.current.scrollTop = scrollByProject.current.get(workspace) ?? 0;
		}
	}, [ready, workspace, upperClosed]);
	const open = !upperClosed && !lowerClosed;
	const split = preview ?? layout.split;
	const setSplit = (next: number) => save((previous) => ({ ...previous, split: next }));
	const locate = (clientY: number) => {
		const bounds = panes.current?.getBoundingClientRect();
		if (bounds && bounds.height > 2) {
			dragged.current = clamp((100 * (clientY - bounds.top - 1)) / (bounds.height - 2));
			setPreview(dragged.current);
		}
	};
	const upperTitle =
		tools === null ? (
			<div className="forge-ui-rail-pane-title">
				<span>{title}</span>
			</div>
		) : (
			<button
				className="forge-ui-rail-pane-toggle"
				type="button"
				aria-controls={upperId}
				aria-expanded={!upperClosed}
				onClick={() => save((previous) => ({ ...previous, upperClosed: !previous.upperClosed }))}
			>
				<ChevronRightIcon />
				<span>{title}</span>
			</button>
		);
	return (
		<div
			className="forge-ui-rail-panes"
			ref={panes}
			data-upper-closed={upperClosed || undefined}
			data-lower-closed={lowerClosed || undefined}
			data-single={tools === null || undefined}
			style={{ "--forge-rail-upper": `${split}fr`, "--forge-rail-lower": `${100 - split}fr` } as CSSProperties}
		>
			<section className="forge-ui-rail-pane" aria-label="项目内容">
				<div className="forge-ui-rail-pane-head">
					{titleMenu ? titleMenu(upperTitle) : upperTitle}
					{!upperClosed && upperTools}
				</div>
				<div hidden={upperClosed}>{upperActions}</div>
				<div
					className="forge-ui-rail-pane-body"
					id={upperId}
					hidden={upperClosed}
					data-coding-rail-scroll=""
					key={workspace}
					ref={upperScroll}
					onScroll={(event) => {
						if (ready && !upperClosed) scrollByProject.current.set(workspace, event.currentTarget.scrollTop);
					}}
				>
					{upper}
				</div>
			</section>
			{tools !== null && (
				<>
					<hr
						className="forge-ui-rail-divider"
						aria-label="调整侧边栏上下区域高度"
						aria-orientation="horizontal"
						aria-valuemin={min}
						aria-valuemax={max}
						aria-valuenow={split}
						aria-controls={upperId}
						aria-disabled={!open || undefined}
						tabIndex={open ? 0 : undefined}
						onPointerDown={(event) => {
							if (!open || event.button !== 0) return;
							dragged.current = layout.split;
							event.currentTarget.setPointerCapture(event.pointerId);
						}}
						onPointerMove={(event) => {
							if (open && event.currentTarget.hasPointerCapture(event.pointerId)) locate(event.clientY);
						}}
						onPointerUp={(event) => {
							if (open && event.currentTarget.hasPointerCapture(event.pointerId)) setSplit(dragged.current);
						}}
						onLostPointerCapture={() => setPreview(undefined)}
						onKeyDown={(event) => {
							const { key } = event;
							if (!open || (key !== "ArrowUp" && key !== "ArrowDown" && key !== "Home" && key !== "End")) return;
							event.preventDefault();
							setSplit(key === "Home" ? min : key === "End" ? max : clamp(split + (key === "ArrowUp" ? -3 : 3)));
						}}
					/>
					<section className="forge-ui-rail-pane" aria-label="项目工具">
						<div
							className="forge-ui-rail-pane-head"
							data-forge-menu-area="project-tool"
							data-forge-menu-id={tools.id}
							data-forge-menu-name={tools.title}
						>
							<button
								className="forge-ui-rail-pane-toggle"
								type="button"
								aria-controls={lowerId}
								aria-expanded={!lowerClosed}
								onClick={() => save((previous) => ({ ...previous, lowerClosed: !previous.lowerClosed }))}
							>
								<ChevronRightIcon />
								<span>{tools.title}</span>
							</button>
							{!lowerClosed && tools.toolbar}
							{tools.switcher(() => {
								if (lowerClosed) save((previous) => ({ ...previous, lowerClosed: false }));
							})}
						</div>
						<div className="forge-ui-rail-pane-body" id={lowerId} hidden={lowerClosed}>
							{lower}
						</div>
					</section>
				</>
			)}
		</div>
	);
}
