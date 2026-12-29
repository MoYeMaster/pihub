import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	groupRows,
	PiSettings,
	useKindGrouping,
	useManagedThings,
	useMe,
	useNames,
	useRegistry,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";

export const shortcuts = [
	{ label: "模型供应商", prefix: "pi.providers." },
	{ label: "Radius", prefix: "pi.radius." },
	{ label: "MCP 工具", prefix: "pi.mcp." },
] as const;

export const accountShortcuts = [
	{ id: "account:profile", label: "个人资料", piece: "profile" },
	{ id: "account:preferences", label: "偏好设置", piece: "preferences" },
] as const;

export const overviewShortcuts = [
	{ id: "overview:people", label: "所有用户", part: "people" },
	{ id: "overview:groups", label: "所有群组", part: "groups" },
	{ id: "overview:links", label: "所有邀请链接", part: "links" },
] as const;

export function useGlobalShortcutCatalog() {
	const pi = useWorkspace(PI_WORKSPACE, ["info"] as const);
	const workspace = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const listed = useManagedThings(workspace ?? PI_WORKSPACE);
	const grouping = useKindGrouping();
	const names = useNames();
	const me = useMe();
	const parts = useRegistry(PiSettings);
	const rows = listed.kind === "ready" ? listed.rows.filter((row) => !row.hidden) : [];
	const primary = shortcuts.map(({ prefix }, index) =>
		rows.filter(
			(row) =>
				row.kind.startsWith(prefix) ||
				(index === 0 && row.implements === ModelProvider.name && !row.kind.startsWith("pi.radius.")),
		),
	);
	const placed = new Set(primary.flatMap((group) => group.map(({ thing }) => thing)));
	const groups = grouping
		? groupRows(
				rows.filter(({ thing }) => !placed.has(thing)),
				({ kind }) => kind,
				grouping,
			).map(({ group, rows }) => ({
				id: `things:${group.key}`,
				label: rows.length === 1 ? names.thing(rows[0].kind, rows[0].name) : group.title,
				Icon: group.icon,
				rows,
			}))
		: [];
	const account = me?.kind === "person" ? accountShortcuts : [];
	const owner = me?.kind === "person" && me.owner;
	const overviews = owner ? overviewShortcuts : [];
	const settingsRows = owner
		? (parts ?? []).map((part) => ({
				id: `settings:${part.part}`,
				label: part.part === "pi.chrome.plugins" ? "插件" : part.part === "pi.chrome.policy" ? "策略" : part.part,
				Component: part.component,
			}))
		: [];
	return { workspace, loading: listed.kind === "loading", primary, groups, account, overviews, settingsRows };
}
