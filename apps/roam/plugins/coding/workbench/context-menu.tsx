import { checkValue, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ContextMenu,
	ErrorLine,
	Menu,
	RefreshIcon,
	useAction,
	useMessageText,
	usePopup,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { type ComponentType, type ReactElement, type ReactNode, useEffect, useState } from "react";
import { RegionMenuActions, type RegionMenuTarget, type SidebarMenuTarget } from "./contract.web.ts";

export type ContextOption = {
	id: string;
	title: string;
	Icon?: ComponentType;
	disabled?: boolean;
	danger?: boolean;
	run: () => void | Promise<void>;
};

const refresh: ContextOption = {
	id: "pi.coding.refresh",
	title: "刷新",
	Icon: RefreshIcon,
	run: () => window.location.reload(),
};

export function sidebarRegion(target: SidebarMenuTarget): RegionMenuTarget {
	const id =
		target.kind === "category"
			? target.folder
			: target.kind === "session"
				? target.session
				: target.kind === "component"
					? target.thing
					: target.kind === "file" || target.kind === "folder"
						? target.path
						: target.workspace;
	return {
		area: target.kind === "project" ? "project-list" : target.kind,
		id,
		name: target.name,
		workspace: target.workspace,
		session: target.kind === "session" ? target.session : undefined,
		sidebar: target,
	};
}

export function useRegionMenuOptions(target: RegionMenuTarget | undefined) {
	const actions = useRegistry(RegionMenuActions);
	const text = useMessageText();
	return !target
		? []
		: (actions ?? [])
				.filter(({ appliesTo }) => appliesTo(target))
				.map(
					(action): ContextOption => ({
						id: action.id,
						title: text(action.title),
						Icon: action.icon,
						disabled: action.disabled?.(target),
						run: () => action.run(target),
					}),
				);
}

export function RegionContextMenu({
	target,
	items = [],
	children,
	render,
	className,
	sidebarKind,
	omitWithin,
	blank,
}: {
	target: RegionMenuTarget;
	items?: readonly ContextOption[];
	children?: ReactNode;
	render?: ReactElement;
	className?: string;
	sidebarKind?: string;
	omitWithin?: string;
	blank?: boolean;
}) {
	const added = useRegionMenuOptions(target);
	const { run, error } = useAction();
	const refreshes = blank && !items.some(({ id }) => id === "refresh" || id === refresh.id);
	const options = [...items, ...added, ...(refreshes ? [refresh] : [])];
	return (
		<ContextMenu.Root disabled={!options.length}>
			<ContextMenu.Trigger
				render={render}
				className={className}
				data-forge-context-trigger=""
				data-forge-sidebar-context={sidebarKind}
				onContextMenu={(event) => {
					if (
						event.target instanceof Element &&
						(event.target.closest("[data-forge-context-trigger]") !== event.currentTarget ||
							(omitWithin && event.target.closest(omitWithin)))
					)
						event.preventBaseUIHandler();
				}}
				onKeyDown={(event) => {
					if (
						event.defaultPrevented ||
						!(event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) ||
						!(event.target instanceof Element) ||
						event.target.closest("[data-forge-context-trigger]") !== event.currentTarget ||
						(omitWithin && event.target.closest(omitWithin))
					)
						return;
					event.preventDefault();
					const bounds = event.target.getBoundingClientRect();
					event.target.dispatchEvent(
						new MouseEvent("contextmenu", {
							bubbles: true,
							cancelable: true,
							button: 2,
							clientX: bounds.left,
							clientY: bounds.bottom,
						}),
					);
				}}
			>
				{children}
			</ContextMenu.Trigger>
			<ContextMenu.Portal>
				<ContextMenu.Positioner align="start">
					<ContextMenu.Popup
						className="forge-ui-context-card"
						data-forge-menu-popup={target.area}
						data-forge-sidebar-menu={sidebarKind}
					>
						{options.map(({ id, title, Icon, disabled, danger, run: activate }) => (
							<ContextMenu.Item
								key={id}
								closeOnClick
								icon={Icon && <Icon />}
								disabled={disabled}
								data-forge-menu-danger={danger || undefined}
								onClick={() => void run(activate)}
							>
								{title}
							</ContextMenu.Item>
						))}
					</ContextMenu.Popup>
				</ContextMenu.Positioner>
			</ContextMenu.Portal>
			{error && <ErrorLine text={error} />}
		</ContextMenu.Root>
	);
}

const regions = [
	["[data-forge-menu-area]", ""],
	["[role=tab]", "tab"],
	["[role=tablist], .forge-ui-tabbar, .forge-ui-start-tabs", "tab-bar"],
	["[data-composer]", "composer"],
	["[data-transcript] [data-row-key]", "chat-message"],
	["[data-transcript], [data-chat]", "chat"],
	["[data-forge-sidebar-section], .forge-ui-rail-pane[aria-label='项目工具']", "project-tool"],
	["[data-coding-level], .forge-ui-rail-pane[aria-label='项目内容']", "project-list"],
	[".forge-ui-shortcuts", "shortcuts"],
	[".forge-ui-foot", "sidebar-footer"],
	["[data-coding-sidebar], .forge-ui-rail", "sidebar"],
	["[data-title-bar]", "title-bar"],
	[":is([data-forge-settings-page], [data-forge-sidebar-plugins]) :is([role=row], a, button)", "settings-item"],
	["[data-forge-settings-page], [data-forge-sidebar-plugins], .forge-ui-settings-frame", "settings"],
	["[role=dialog], [role=alertdialog]", "dialog"],
	[
		"[role=tabpanel], .forge-ui-dock-surface, .forge-ui-dock, .forge-ui-start-dock, [data-coding-start], [data-coding-project]",
		"workspace",
	],
] as const;
const regionSelector = regions.map(([selector]) => selector).join(",");
const interactive = [
	"a",
	"button",
	"input",
	"textarea",
	"select",
	"label",
	"[contenteditable=true]",
	"[tabindex]:not([tabindex='-1'])",
	"[role=button]",
	"[role=tab]",
	"[role=treeitem]",
	"[role=row]",
	"[role=listitem]",
	"[role=option]",
	"[role=switch]",
	"p",
	"pre",
	"code",
	"table",
	"img",
	"ul > li",
	"ol > li",
	"[data-row-key]",
	"[data-coding-item]",
	"[data-forge-context-trigger]",
	"[data-things-row]",
	"[data-things-kind-item]",
	"li:has(> [data-things-row], > [data-things-kind-item])",
	"[data-forge-menu-area=shortcut-item]",
	"[data-composer]",
	"[data-forge-menu-area=draft]",
].join(",");

function regionOf(element: Element, x: number, y: number): RegionMenuTarget {
	const region = element.closest<HTMLElement>(regionSelector);
	const raw =
		element.closest<HTMLElement>("[data-forge-menu-workspace]")?.dataset.forgeMenuWorkspace ??
		document.querySelector<HTMLElement>(".forge-ui-rail[data-forge-menu-workspace]")?.dataset.forgeMenuWorkspace;
	const workspace = workspaceId(raw);
	const session = workspaceId(element.closest<HTMLElement>("[data-coding-session]")?.dataset.codingSession);
	const column = element.closest(".forge-ui-dock, [data-coding-start], [data-coding-project]");
	const surface = [
		...(column?.querySelectorAll<HTMLElement>(
			":scope > .forge-ui-dock-surface, :scope > .forge-ui-start-dock > .forge-ui-dock-surface",
		) ?? []),
	].find((item) => {
		const bounds = item.getBoundingClientRect();
		return bounds.width > 0 && x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom;
	});
	const zone = element.closest<HTMLElement>("[data-zone]")?.dataset.zone ?? surface?.dataset.zone;
	return {
		area: region?.dataset.forgeMenuArea || regions.find(([selector]) => region?.matches(selector))?.[1] || "page",
		id:
			region?.dataset.forgeMenuId ??
			region?.dataset.scrollAnchor ??
			region?.dataset.forgePane ??
			region?.dataset.forgeSidebarSection,
		name:
			region?.dataset.forgeMenuName ??
			region?.getAttribute("aria-label") ??
			(region?.matches("a, button") ? region.textContent?.trim().slice(0, 120) : undefined),
		workspace,
		session,
		conversation: element.closest<HTMLElement>("[data-transcript]")?.dataset.transcript,
		zone: zone === "session" || zone === "workspace" ? zone : undefined,
	};
}

function workspaceId(value: string | undefined): WorkspaceId | undefined {
	return value && checkValue(WorkspaceId, value) === undefined ? (value as WorkspaceId) : undefined;
}

type Invocation = {
	target: RegionMenuTarget;
	element: Element;
	point: DOMRect;
	dialog: HTMLElement | null;
	items: ContextOption[];
};

function regionOptions(target: RegionMenuTarget, element: Element, selection: string | undefined): ContextOption[] {
	const options: ContextOption[] = [];
	const row = element.closest<HTMLElement>("[data-row-key]");
	if (selection) {
		options.push({
			id: "copy-selection",
			title: "复制所选文字",
			run: () => navigator.clipboard.writeText(selection),
		});
	}
	if (target.area === "chat-message") {
		const quote = row?.querySelector<HTMLButtonElement>("[data-transcript-quote]:not(:disabled)");
		const copy = row?.querySelector<HTMLButtonElement>("button[data-copy-state]:not(:disabled)");
		if (copy) options.push({ id: "copy-message", title: "复制消息", run: () => copy.click() });
		if (quote) options.push({ id: "quote", title: "引用到对话框", run: () => quote.click() });
	}
	if (target.area === "shortcut-group") {
		const toggle = element
			.closest("[data-forge-menu-area='shortcut-group']")
			?.querySelector<HTMLButtonElement>("button[aria-expanded]");
		if (toggle)
			options.push({
				id: "toggle",
				title: toggle.getAttribute("aria-expanded") === "true" ? "收起" : "展开",
				run: () => toggle.click(),
			});
	}
	if (target.area === "shortcut-item" || target.area === "settings-item") {
		const control =
			element.closest<HTMLElement>("a[href]") ??
			(target.area === "shortcut-item"
				? (element.closest<HTMLElement>("button:not(:disabled)") ??
					element
						.closest("[data-forge-menu-area='shortcut-item']")
						?.querySelector<HTMLElement>("a[href], button:not(:disabled)"))
				: undefined);
		if (control) options.push({ id: "open", title: "打开", run: () => control.click() });
	}
	if (target.area === "settings-item") {
		const fold = element.closest<HTMLButtonElement>("button[aria-expanded]:not(:disabled)");
		if (fold)
			options.push({
				id: "fold",
				title: fold.getAttribute("aria-expanded") === "true" ? "收起" : "展开",
				run: () => fold.click(),
			});
		const toggle = element.closest<HTMLButtonElement>("button[role=switch]:not(:disabled)");
		if (toggle)
			options.push({
				id: "switch",
				title: toggle.getAttribute("aria-checked") === "true" ? "关闭" : "开启",
				run: () => toggle.click(),
			});
		const setting = element.closest<HTMLButtonElement>(
			"li > button:not(:disabled):not([aria-expanded]):not([role=switch])",
		);
		const label = setting?.getAttribute("aria-label") ?? setting?.textContent?.trim();
		if (setting && label) options.push({ id: "setting", title: label, run: () => setting.click() });
	}
	if (!element.closest(interactive) && !selection) options.push(refresh);
	return options;
}

function nativeSettingsActions(element: Element) {
	const row = element.closest(
		"[data-things-row], [data-things-kind-item], [data-things-row-more], li:has(> [data-things-row], > [data-things-kind-item])",
	);
	const more = row?.closest("li")?.querySelector<HTMLButtonElement>("button[data-things-row-more]:not(:disabled)");
	if (!more) return false;
	more.click();
	return true;
}

/** A fallback for the page's regions. Native Roam and plugin menus handle their events before they reach it. */
export function PageContextMenu() {
	const popup = usePopup();
	const { onOpenChange } = popup;
	const [invocation, setInvocation] = useState<Invocation>();
	const options = useRegionMenuOptions(invocation?.target);
	const { run } = useAction();
	useEffect(() => {
		const open = (element: Element, x: number, y: number) => {
			if (element.closest("[data-forge-global-menu], [role=menu], [role=listbox]")) return;
			if (nativeSettingsActions(element)) {
				onOpenChange(false);
				return;
			}
			const target = regionOf(element, x, y);
			const selection = window.getSelection();
			const scope = element.closest("[data-row-key], [data-composer]") ?? element;
			const selected =
				selection?.anchorNode && scope.contains(selection.anchorNode) ? selection.toString() : undefined;
			setInvocation({
				target,
				element,
				point: new DOMRect(x, y, 0, 0),
				dialog: element.closest<HTMLElement>("[role=dialog], [role=alertdialog]"),
				items: regionOptions(target, element, selected),
			});
			onOpenChange(true);
		};
		const context = (event: MouseEvent) => {
			if (event.defaultPrevented) return;
			event.preventDefault();
			if (event.target instanceof Element) open(event.target, event.clientX, event.clientY);
		};
		const key = (event: KeyboardEvent) => {
			if (
				event.defaultPrevented ||
				!(event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) ||
				!(event.target instanceof Element)
			)
				return;
			event.preventDefault();
			const bounds = event.target.getBoundingClientRect();
			open(event.target, bounds.left, bounds.bottom);
		};
		document.addEventListener("contextmenu", context);
		document.addEventListener("keydown", key);
		return () => {
			document.removeEventListener("contextmenu", context);
			document.removeEventListener("keydown", key);
		};
	}, [onOpenChange]);

	const items = [...(invocation?.items ?? []), ...options];
	return (
		<Menu.Root
			popup={{ ...popup, open: popup.open && items.length > 0 }}
			modal={false}
			onOpenChangeComplete={(open) => {
				if (!open) setInvocation(undefined);
			}}
		>
			{invocation && (
				<Menu.Portal container={invocation.dialog ?? undefined}>
					<Menu.Positioner anchor={{ getBoundingClientRect: () => invocation.point }} align="start" sideOffset={0}>
						<Menu.Popup
							className="forge-ui-context-card"
							data-forge-global-menu=""
							data-forge-menu-popup={invocation.target.area}
							finalFocus={() =>
								invocation.element instanceof HTMLElement && invocation.element.tabIndex >= 0
									? invocation.element
									: false
							}
						>
							{items.map(({ id, title, Icon, disabled, run: activate }) => (
								<Menu.Item
									key={id}
									closeOnClick
									icon={Icon && <Icon />}
									disabled={disabled}
									onClick={() => void run(activate)}
								>
									{title}
								</Menu.Item>
							))}
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			)}
		</Menu.Root>
	);
}
