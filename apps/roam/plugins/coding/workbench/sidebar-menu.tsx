import { ErrorLine, Menu, MoreHorizIcon, useMessageText, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type ContextOption, RegionContextMenu, sidebarRegion } from "./context-menu.tsx";
import { SidebarMenuActions, type SidebarMenuTarget } from "./contract.web.ts";

export type SidebarOption = ContextOption;

export function SidebarRowMenu({ name, items }: { name: string; items: readonly SidebarOption[] }) {
	return (
		<Menu.Root>
			<Menu.Trigger className="forge-ui-icon forge-ui-file-more" aria-label={`${name}的操作`}>
				<MoreHorizIcon />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="end" sideOffset={4}>
					<Menu.Popup className="forge-ui-popup">
						{items.map(({ id, title, Icon, disabled, run }) => (
							<Menu.Item key={id} icon={Icon && <Icon />} disabled={disabled} onClick={() => void run()}>
								{title}
							</Menu.Item>
						))}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

export function SidebarContextMenu({
	target,
	items,
	children,
	className,
	omitWithin,
	blank,
}: {
	target: SidebarMenuTarget;
	items: readonly SidebarOption[];
	children: ReactNode;
	className?: string;
	omitWithin?: string;
	blank?: boolean;
}) {
	const actions = useRegistry(SidebarMenuActions) ?? [];
	const text = useMessageText();
	const added: SidebarOption[] = actions
		.filter((entry) => entry.appliesTo(target))
		.map(({ id, title, icon, run }) => ({ id, title: text(title), Icon: icon, run: () => run(target) }));
	return (
		<RegionContextMenu
			target={sidebarRegion(target)}
			items={[...items, ...added]}
			className={className}
			omitWithin={omitWithin}
			blank={blank}
			sidebarKind={target.kind}
		>
			{children}
		</RegionContextMenu>
	);
}

export function InlineSidebarName({
	label,
	initial = "",
	pending,
	error,
	commit,
	cancel,
}: {
	label: string;
	initial?: string;
	pending?: boolean;
	error?: string;
	commit: (name: string) => void;
	cancel: () => void;
}) {
	const [name, setName] = useState(initial);
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => {
		const focus = requestAnimationFrame(() => {
			input.current?.focus();
			input.current?.select();
		});
		return () => cancelAnimationFrame(focus);
	}, []);
	return (
		<div className="forge-ui-inline-name">
			<input
				ref={input}
				aria-label={label}
				placeholder={label}
				value={name}
				maxLength={255}
				readOnly={pending}
				onChange={(event) => setName(event.currentTarget.value)}
				onBlur={() => {
					if (!pending && !name.trim()) cancel();
				}}
				onKeyDown={(event) => {
					if (event.nativeEvent.isComposing || pending || (event.key !== "Enter" && event.key !== "Escape"))
						return;
					event.stopPropagation();
					event.preventDefault();
					if (event.key === "Escape" || !name.trim()) cancel();
					else commit(name.trim());
				}}
			/>
			<ErrorLine text={error} />
		</div>
	);
}
