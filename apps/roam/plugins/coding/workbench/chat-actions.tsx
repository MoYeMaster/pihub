import { Button } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ArrowBackIcon,
	ChatBubbleIcon,
	EditSquareIcon,
	FolderOpenIcon,
	HistoryIcon,
	SheetFrame,
	useLinks,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { DockButton } from "./tab-actions.tsx";

export function ChatActions({
	session,
	place,
	onNew,
	onOpen,
}: {
	session?: WorkspaceId;
	place?: WorkspaceId;
	onNew?: () => void;
	onOpen?: () => void;
}) {
	const current = useWorkspace(session, ["info"] as const);
	const pi = useWorkspace(PI_WORKSPACE, ["info"] as const);
	const root = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const parent = current.kind === "ready" ? current.held.data.info.parent : undefined;
	const here = place ?? parent ?? root;
	const held = useWorkspace(here, ["makes"] as const);
	const links = useLinks();
	const [opening, setOpening] = useState(false);
	const canStart = held.kind === "ready" && held.held.data.makes.includes(SessionWorkspace.name);
	return (
		<>
			{root && here && (
				<DockButton label="打开对话" icon={HistoryIcon} onClick={onOpen ?? (() => setOpening(true))} />
			)}
			{here && canStart && (
				<DockButton
					label="新建对话"
					icon={EditSquareIcon}
					onClick={
						onNew ??
						(() => links.open({ kind: "workspace", workspace: here }, { kind: "piece", piece: ["~new", here] }))
					}
				/>
			)}
			{opening && root && here && (
				<ConversationPicker root={root} initial={here} onClose={() => setOpening(false)} />
			)}
		</>
	);
}

export function ConversationPicker({
	root,
	initial,
	onClose,
	onOpen,
}: {
	root?: WorkspaceId;
	initial: WorkspaceId;
	onClose: () => void;
	onOpen?: (session: WorkspaceId, title: string) => void;
}) {
	const pi = useWorkspace(root === undefined ? PI_WORKSPACE : undefined, ["info"] as const);
	const top = root ?? (pi.kind === "ready" ? pi.held.data.info.workspace : undefined);
	const [place, setPlace] = useState(initial);
	const [query, setQuery] = useState("");
	const workspace = useWorkspace(place, ["info", "children"] as const);
	const links = useLinks();
	const info = workspace.kind === "ready" ? workspace.held.data.info : undefined;
	const children = workspace.kind === "ready" ? workspace.held.data.children.rows : [];
	const sessions = children
		.filter(
			(row) =>
				row.kind === SessionWorkspace.name &&
				row.presence.kind === "present" &&
				row.name.toLowerCase().includes(query.trim().toLowerCase()),
		)
		.sort((a, b) => touchedAt(b) - touchedAt(a));
	const go = (id: WorkspaceId) => {
		setPlace(id);
		setQuery("");
	};
	return (
		<SheetFrame title="打开对话" onClose={onClose}>
			<div className="forge-ui-project-picker forge-ui-conversations">
				{top && place !== top && (
					<Button hierarchy="tertiary" iconStart={<ArrowBackIcon />} onClick={() => go(info?.parent ?? top)}>
						返回上一级
					</Button>
				)}
				{info && <span>{place === top ? "全局" : info.name}</span>}
				<input
					aria-label="搜索此处对话"
					placeholder="搜索此处对话…"
					value={query}
					onChange={(event) => setQuery(event.currentTarget.value)}
				/>
				{workspace.kind === "loading" && <output>正在加载对话…</output>}
				{workspace.kind !== "loading" && sessions.length === 0 && <output>此处没有匹配的对话</output>}
				{sessions.map((row) => (
					<Button
						key={row.workspace}
						hierarchy="tertiary"
						iconStart={<ChatBubbleIcon />}
						onClick={() => {
							onClose();
							if (onOpen) onOpen(row.workspace, row.name);
							else links.open({ kind: "workspace", workspace: row.workspace });
						}}
					>
						{row.name}
					</Button>
				))}
				{children
					.filter((row) => !row.leaf && row.kind !== SessionWorkspace.name)
					.map((row) => (
						<Button
							key={row.workspace}
							hierarchy="tertiary"
							iconStart={<FolderOpenIcon />}
							onClick={() => go(row.workspace)}
						>
							{row.name}
						</Button>
					))}
			</div>
		</SheetFrame>
	);
}

function touchedAt(row: { presence: { kind: "inert" } | { kind: "present"; touchedAt: number } }) {
	return row.presence.kind === "present" ? row.presence.touchedAt : 0;
}
