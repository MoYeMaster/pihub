// Renders project Thing references through Roam's permission-aware view host.
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { BoardKind as Whiteboard } from "@earendil-works/pi-roam/v1/canvas";
import { HostedView, useLinks, useManagedThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useViewOrder } from "@earendil-works/pi-roam/v1/web/kit";
import { useState } from "react";
import { Canvas, type Node } from "./canvas.ts";
import { BoardKind } from "./contract.ts";

export function ProjectReference({ workspace, node }: { workspace: WorkspaceId; node: Node }) {
	return node.kind === "会话" ? (
		<SessionReference workspace={workspace} id={node.body} />
	) : (
		<ThingReference workspace={workspace} id={node.body} />
	);
}

function SessionReference({ workspace, id }: { workspace: WorkspaceId; id: string }) {
	const parent = useWorkspace(workspace, ["children"] as const);
	const links = useLinks();
	const session =
		parent.kind === "ready" &&
		parent.held.data.children.rows.find((row) => row.workspace === id && row.kind === "pi.sessions.session");
	return session ? (
		<a href={links.href({ kind: "workspace", workspace: session.workspace })}>{session.name}</a>
	) : (
		<small>会话不可用</small>
	);
}

function ThingReference({ workspace, id }: { workspace: WorkspaceId; id: string }) {
	const things = useManagedThings(workspace, { from: "here" });
	const row = things.kind === "ready" && things.rows.find((item) => item.thing === id && item.letIn && !item.hidden);
	const links = useLinks();
	const [open, setOpen] = useState(false);
	if (!row) return <small>项目条目不可用</small>;
	const target = { kind: "thing" as const, workspace, thing: row.thing };
	const inline =
		row.kind === BoardKind.name || row.kind === Whiteboard.name || row.kind === "pi.markdown-documents.document";
	return (
		<>
			<a href={links.href(target)}>{row.name} ↗</a>
			{inline ? (
				<Embedded workspace={workspace} thing={row.thing} />
			) : (
				row.kind !== Canvas.name &&
				row.kind !== "forge.project.canvas" && (
					<details onToggle={(e) => setOpen(e.currentTarget.open)}>
						<summary>嵌入视图</summary>
						{open && <Embedded workspace={workspace} thing={row.thing} />}
					</details>
				)
			)}
		</>
	);
}

function Embedded({ workspace, thing }: { workspace: WorkspaceId; thing: ThingId }) {
	const target = { kind: "thing" as const, workspace, thing };
	const pick = useViewOrder(target, { where: "tab" });
	return pick.kind === "view" && pick.shown.kind === "thing" ? (
		<div style={{ height: 240 }}>
			<HostedView target={target} view={pick.shown.entry.id} piece={[]} onPiece={() => {}} />
		</div>
	) : (
		<small>没有可嵌入的视图</small>
	);
}
