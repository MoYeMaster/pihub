import { ExpandMoreIcon, Menu, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import { ui } from "./settings.tsx";
import { HoverTip } from "./tooltip.tsx";

const ClosedMainChat = ui.pageSlot("closed-main-chat", { initial: false as boolean });

export function useMainChat(key: string) {
	return usePageSlot(ClosedMainChat, key);
}

export function TabStrip({ label, children }: { label: string; children: ReactNode }) {
	const strip = useRef<HTMLDivElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const [overflow, setOverflow] = useState<HTMLButtonElement[]>([]);
	const reveal = useCallback(function reveal(button: HTMLButtonElement | undefined) {
		const row = list.current;
		const tab = button?.parentElement?.getBoundingClientRect();
		if (!row || !tab) return;
		const viewport = row.getBoundingClientRect();
		if (tab.left < viewport.left) row.scrollLeft += tab.left - viewport.left;
		else if (tab.right > viewport.right) row.scrollLeft += tab.right - viewport.right;
	}, []);
	useLayoutEffect(() => {
		const row = list.current;
		const container = strip.current;
		if (!row || !container) return;
		function sync() {
			if (!row || !container || !container.clientWidth) return;
			const buttons = Array.from(row.querySelectorAll<HTMLButtonElement>('button[role="tab"]'));
			const naturalWidth = row.scrollWidth;
			const available = container.clientWidth;
			// The overflow trigger consumes space only when the tabs already exceed the strip.
			const next = naturalWidth > available ? buttons : [];
			setOverflow((previous) => (!next.length && !previous.length ? previous : next));
			reveal(buttons.find((button) => button.getAttribute("aria-selected") === "true"));
		}
		sync();
		const resize = new ResizeObserver(sync);
		resize.observe(container);
		resize.observe(row);
		const mutation = new MutationObserver(sync);
		mutation.observe(row, {
			childList: true,
			subtree: true,
			characterData: true,
			attributes: true,
			attributeFilter: ["aria-selected"],
		});
		return () => {
			resize.disconnect();
			mutation.disconnect();
		};
	}, [reveal]);
	return (
		<div className="forge-ui-tab-strip" ref={strip}>
			<div className="forge-ui-tablist" ref={list} role="tablist" aria-label={label}>
				{children}
			</div>
			{overflow.length > 0 && (
				<Menu.Root>
					<HoverTip text="查看所有标签页">
						<Menu.Trigger className="forge-ui-icon forge-ui-tab-overflow" aria-label={`${label}：查看所有标签页`}>
							<ExpandMoreIcon />
						</Menu.Trigger>
					</HoverTip>
					<Menu.Portal>
						<Menu.Positioner align="end" sideOffset={5}>
							<Menu.Popup className="forge-ui-popup forge-ui-tab-overflow-menu">
								{overflow.map((button) => (
									<Menu.Item
										key={button.dataset.tabKey ?? "transcript"}
										data-current={button.getAttribute("aria-selected") === "true" || undefined}
										onClick={() => {
											button.click();
											reveal(button);
										}}
									>
										{button.querySelector("span")?.textContent}
									</Menu.Item>
								))}
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			)}
		</div>
	);
}
