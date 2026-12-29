import { CompressIcon, Menu, MoreHorizIcon, OpenInFullIcon, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { type ComponentType, type ReactNode, useEffect } from "react";
import { type TabActionProps, TabActions } from "./contract.web.ts";
import { HoverTip } from "./tooltip.tsx";

export function useEscapeZoom(zoomed: boolean, exit: () => void) {
	useEffect(() => {
		if (!zoomed) return;
		const onEscape = (event: KeyboardEvent) => {
			if (
				event.key === "Escape" &&
				!event.defaultPrevented &&
				!document.querySelector('[role="menu"][data-open], [role="dialog"][data-open]')
			)
				exit();
		};
		window.addEventListener("keydown", onEscape);
		return () => window.removeEventListener("keydown", onEscape);
	}, [zoomed, exit]);
}

export function DockButton({
	label,
	icon: Icon,
	onClick,
	expanded,
	disabled,
}: {
	label: string;
	icon: ComponentType;
	onClick: () => void;
	expanded?: boolean;
	disabled?: boolean;
}) {
	return (
		<HoverTip text={label}>
			<button
				type="button"
				className="forge-ui-icon"
				aria-label={label}
				aria-expanded={expanded}
				disabled={disabled}
				onClick={onClick}
			>
				<Icon />
			</button>
		</HoverTip>
	);
}

export function TabToolbar({
	tab,
	zoomed,
	onZoom,
	onMove,
	onClose,
	children,
}: {
	tab?: TabActionProps;
	zoomed: boolean;
	onZoom: () => void;
	onMove?: { label: string; run: () => void };
	onClose?: () => void;
	children?: ReactNode;
}) {
	const actions = useRegistry(TabActions);
	return (
		<fieldset className="forge-ui-tab-toolbar" aria-label={tab ? `${tab.title}操作` : "标签操作"}>
			{children}
			{tab &&
				actions
					?.filter((action) => action.appliesTo(tab))
					.map(({ id, component: Action }) => (
						<Action key={id} pane={tab.pane} title={tab.title} closable={tab.closable} />
					))}
			{(onMove || onClose) && (
				<Menu.Root>
					<HoverTip text="标签菜单">
						<Menu.Trigger className="forge-ui-icon" aria-label="标签菜单">
							<MoreHorizIcon />
						</Menu.Trigger>
					</HoverTip>
					<Menu.Portal>
						<Menu.Positioner align="end" sideOffset={6}>
							<Menu.Popup className="forge-ui-popup">
								{onMove && <Menu.Item onClick={onMove.run}>{onMove.label}</Menu.Item>}
								{onClose && <Menu.Item onClick={onClose}>关闭标签页</Menu.Item>}
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			)}
			<DockButton
				label={zoomed ? "退出标签页全屏" : "全屏该标签页"}
				icon={zoomed ? CompressIcon : OpenInFullIcon}
				onClick={onZoom}
			/>
		</fieldset>
	);
}
