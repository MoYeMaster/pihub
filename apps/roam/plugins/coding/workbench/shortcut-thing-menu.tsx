import { type ManagedRow, ThingKindsView, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddThing,
	ChevronRightIcon,
	ConfirmSheet,
	DeleteIcon,
	EditIcon,
	MoveDialog,
	MoveUpIcon,
	RowSheet,
	SettingsIcon,
	useFilePolicy,
	useHeld,
	useKindIcon,
	useRegistry,
	useWorkspace,
	VisibilityOffIcon,
} from "@earendil-works/pi-roam/v1/web";
import { ThingPages, useOpenThing } from "@earendil-works/pi-roam/v1/web/kit";
import { type ReactNode, useState } from "react";
import { type ContextOption, RegionContextMenu } from "./context-menu.tsx";
import { openSettings } from "./settings-window.tsx";

type Dialog = "rename" | "move" | "delete" | "override" | "hide";

export function ShortcutThingMenu({
	workspace,
	row,
	name,
	children,
}: {
	workspace: WorkspaceId;
	row: ManagedRow;
	name: string;
	children: ReactNode;
}) {
	const [dialog, setDialog] = useState<Dialog>();
	const held = useWorkspace(workspace, ["makes"] as const);
	const can = held.kind === "ready" ? held.held.can : undefined;
	const pages = useRegistry(ThingPages);
	const openThing = useOpenThing();
	const Icon = useKindIcon()(row.kind);
	const here = row.from === null;
	const kinds = useHeld(ThingKindsView, here ? undefined : {}, ["kinds"] as const);
	const policy = useFilePolicy(row.kind);
	const rename = here && row.letIn ? can?.rename : undefined;
	const manage = here && !row.fixed && row.kept === null && row.places ? can?.move : undefined;
	const move = row.letIn && row.shares ? manage : undefined;
	const override =
		!here &&
		!row.hidden &&
		kinds.kind === "ready" &&
		kinds.held.data.kinds[row.kind]?.override &&
		held.kind === "ready" &&
		held.held.data.makes.includes(row.kind);
	const hide =
		!here && row.places && policy !== "loading" && (!policy?.lock || policy.seed !== row.thing)
			? can?.hide
			: undefined;
	const items: ContextOption[] = [
		{
			id: "settings",
			title: "设置",
			Icon: SettingsIcon,
			run: () => openSettings({ kind: "thing", workspace, thing: row.thing }),
		},
	];
	if (row.letIn && (pages?.get(row.kind)?.value.views.length ?? 0) > 0) {
		items.push({
			id: "open",
			title: "打开",
			Icon: ChevronRightIcon,
			run: () => openThing(workspace, row.thing, row),
		});
	}
	if (rename) items.push({ id: "rename", title: "重命名", Icon: EditIcon, run: () => setDialog("rename") });
	if (move) items.push({ id: "move", title: "移动…", Icon: MoveUpIcon, run: () => setDialog("move") });
	if (override) items.push({ id: "override", title: "在此处覆盖", Icon: EditIcon, run: () => setDialog("override") });
	if (manage)
		items.push({ id: "delete", title: "删除", Icon: DeleteIcon, danger: true, run: () => setDialog("delete") });
	if (hide)
		items.push({
			id: "hide",
			title: "在此处隐藏",
			Icon: VisibilityOffIcon,
			danger: true,
			run: () => setDialog("hide"),
		});
	const close = () => setDialog(undefined);
	return (
		<>
			<RegionContextMenu
				className="forge-ui-shortcut-entry"
				target={{ area: "shortcut-item", id: row.thing, name, workspace }}
				render={
					<div data-forge-menu-area="shortcut-item" data-forge-menu-id={row.thing} data-forge-menu-name={name} />
				}
				items={items}
			>
				{children}
			</RegionContextMenu>
			{dialog === "rename" && rename && (
				<RowSheet
					Icon={Icon}
					title={name}
					line={null}
					onClose={close}
					rename="only"
					data={{ "data-things-thing-sheet": row.thing }}
					onRename={(next, ctx) => rename.renameThing({ thing: row.thing, name: next }, ctx)}
				>
					{() => null}
				</RowSheet>
			)}
			{dialog === "move" && move && (
				<MoveDialog from={workspace} kind={row.kind} moving="thing" name={name} thing={row.thing} onClose={close} />
			)}
			{dialog === "delete" && manage && (
				<ConfirmSheet
					title={`删除「${name}」？`}
					text="此条目会从所有位置删除，对所有人有效。"
					act="删除"
					data={{ "data-things-confirm-delete": row.thing }}
					onConfirm={(ctx) => manage.removeThing({ thing: row.thing }, ctx)}
					onClose={close}
				/>
			)}
			{dialog === "override" && override && (
				<AddThing
					workspace={workspace}
					start={{ kind: row.kind, overrides: row.thing }}
					onAdded={close}
					onClose={close}
				/>
			)}
			{dialog === "hide" && hide && (
				<ConfirmSheet
					title={`在此处隐藏「${name}」？`}
					text="此位置将不再显示该继承条目。"
					act="隐藏"
					onConfirm={(ctx) => hide.hideThing({ thing: row.thing, shown: false }, ctx)}
					onClose={close}
				/>
			)}
		</>
	);
}
