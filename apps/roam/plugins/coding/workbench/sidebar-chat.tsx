import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { MentionPart } from "@earendil-works/pi-roam/v1/mentions";
import type { RailModel, RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import type { MentionChip } from "@earendil-works/pi-roam/v1/web/mentions";
import type { ComposerButtonProps, ComposerSegment } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { SidebarOption } from "./sidebar-menu.tsx";
import { HoverTip } from "./tooltip.tsx";

const composers = new Map<HTMLElement, ComposerButtonProps>();
let lastFocused: HTMLElement | undefined;
const listeners = new Set<() => void>();
const notify = () =>
	listeners.forEach((listener) => {
		listener();
	});
const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
};

/** The native composer's insertion and focus APIs, registered without an extra visible control. */
export function SidebarChatTarget(props: ComposerButtonProps) {
	const marker = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		const composer = marker.current?.closest<HTMLElement>("[data-composer]");
		if (!composer) return;
		const remember = () => {
			lastFocused = composer;
		};
		composer.addEventListener("focusin", remember);
		composers.set(composer, props);
		notify();
		return () => {
			composers.delete(composer);
			composer.removeEventListener("focusin", remember);
			queueMicrotask(() => {
				if (lastFocused === composer && !composers.has(composer)) lastFocused = undefined;
			});
			notify();
		};
	}, [props]);
	return <span ref={marker} hidden data-forge-composer-target="" />;
}

export function sidebarMention(part: MentionPart): MentionChip {
	// RailModel.mentionOf produces the same JSON subject that Roam's drag-to-composer handler uses.
	return { ...part, subject: part.subject as MentionChip["subject"], id: crypto.randomUUID() };
}

export function fileMention(machine: MachineId, path: string, label: string): MentionChip {
	return {
		kind: "mention",
		type: "pi.files.file" as MentionChip["type"],
		id: crypto.randomUUID(),
		label,
		subject: { machine, path },
	};
}

export function rowReference(model: RailModel, row: RailRow) {
	const mention = model.mentionOf(row);
	return mention ? sidebarMention(mention) : `${row.name} ${model.addressOf(model.linkOf(row))}`;
}

function MentionIcon() {
	return (
		<span className="forge-ui-mention-icon" aria-hidden="true">
			@
		</span>
	);
}

export function SidebarReferenceButton({ name, option }: { name: string; option: SidebarOption }) {
	return (
		<HoverTip text="添加到对话框">
			<button
				type="button"
				className="forge-ui-icon forge-ui-add-to-chat"
				aria-label={`添加到对话框：${name}`}
				disabled={option.disabled}
				onPointerDown={(event) => event.preventDefault()}
				onClick={() => void option.run()}
			>
				<MentionIcon />
			</button>
		</HoverTip>
	);
}

export function useAddToChatOption() {
	const ready = useSyncExternalStore(subscribe, () => composers.size > 0);
	return useCallback(
		(content: () => readonly ComposerSegment[]): SidebarOption => ({
			id: "pi.coding.add-to-chat",
			title: "添加到对话框",
			Icon: MentionIcon,
			disabled: !ready,
			run: () => {
				const app = document.querySelector("[data-coding-app]");
				const candidates = [...composers].filter(([element]) => app?.contains(element));
				const visible = candidates.filter(
					([element]) => !element.closest("[hidden], [inert]") && element.getClientRects().length > 0,
				);
				const findMain = (list: typeof candidates) =>
					list.find(([element]) =>
						element.closest('[data-forge-pane="transcript"], [data-coding-start], [data-coding-project]'),
					);
				const target =
					visible.find(([element]) => element.contains(document.activeElement)) ??
					visible.find(([element]) => element === lastFocused) ??
					findMain(visible) ??
					visible[0] ??
					findMain(candidates);
				if (!target) return;
				const insert = () => {
					const composer = composers.get(target[0]);
					if (!composer) return;
					composer.insert(content());
					composer.focus();
				};
				if (!visible.includes(target)) {
					const reveal = app?.querySelectorAll<HTMLButtonElement>(
						'.forge-ui-chat-restore, button[aria-label="退出标签页全屏"]',
					);
					Array.from(reveal ?? [])
						.find((button) => button.getClientRects().length > 0)
						?.click();
				}
				// Let the menu finish restoring focus before focusing the draft.
				requestAnimationFrame(insert);
			},
		}),
		[ready],
	);
}
