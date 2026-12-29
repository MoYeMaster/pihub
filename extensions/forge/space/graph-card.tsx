// Resource cards keep their preview, graph ports and drag handles separate.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { PointerEvent } from "react";
import { isFileNode, type Node } from "./canvas.ts";
import { Checklist } from "./checklist.tsx";
import css from "./graph.module.css";
import { GraphFile } from "./graph-file.tsx";
import { size } from "./graph-geometry.ts";
import { ProjectReference } from "./resource-node.tsx";

export function nodeTitle(node: Node) {
	if (node.title) return node.title;
	if (isFileNode(node.kind)) return node.body.split(/[\\/]/).at(-1) || node.kind;
	if (node.kind === "会话" || node.kind === "条目") return node.kind;
	return (
		node.body
			.split("\n")[0]
			?.replace(/^\s*#+\s+/, "")
			.slice(0, 64) || node.kind
	);
}

export function GraphCard({
	node,
	workspace,
	selected,
	linking,
	writable,
	visible,
	select,
	edit,
	drag,
	resize,
	wire,
	beginWire,
	finishWire,
	check,
}: {
	node: Node;
	workspace: WorkspaceId;
	selected: boolean;
	linking: boolean;
	writable: boolean;
	visible: boolean;
	select: (toggle: boolean) => void;
	edit: () => void;
	drag: (e: PointerEvent) => void;
	resize: (e: PointerEvent) => void;
	wire: (e: PointerEvent) => void;
	beginWire: () => void;
	finishWire: () => void;
	check: (body: string) => void;
}) {
	const { w, h } = size(node);
	return (
		<article
			className={css.card}
			data-node={node.id}
			data-kind={node.kind}
			data-selected={selected || undefined}
			style={{ left: node.x, top: node.y, width: w, height: h }}
		>
			<header className={css.cardHead}>
				<button
					type="button"
					className={css.cardTitle}
					onPointerDown={drag}
					onClick={(event) => select(event.shiftKey)}
					onDoubleClick={edit}
					title={nodeTitle(node)}
				>
					<small>{node.kind}</small>
					<strong>{nodeTitle(node)}</strong>
				</button>
				{writable && (
					<button type="button" className={css.cardEdit} aria-label={`编辑 ${nodeTitle(node)}`} onClick={edit}>
						编辑
					</button>
				)}
			</header>
			<div className={css.cardBody} data-card-scroll="">
				{node.kind === "清单" ? (
					<Checklist body={node.body} toggle={writable ? check : undefined} />
				) : node.kind === "文本" || node.kind === "便签" ? (
					node.body.trim() ? (
						<Markdown text={node.body} />
					) : (
						<small>{writable ? "点击编辑添加文本" : "空文本节点"}</small>
					)
				) : !node.body ? (
					<small>{writable ? "点击编辑关联资源" : "尚未关联资源"}</small>
				) : node.kind === "会话" || node.kind === "条目" ? (
					<ProjectReference node={node} workspace={workspace} />
				) : visible && isFileNode(node.kind) ? (
					<GraphFile
						key={`${node.machine}:${node.body}:${node.thumbnail ?? ""}`}
						node={node}
						workspace={workspace}
					/>
				) : (
					<small>资源</small>
				)}
			</div>
			{writable && (
				<>
					<button
						type="button"
						className={css.port}
						data-port="in"
						data-target={node.id}
						aria-label={`连接到 ${nodeTitle(node)}`}
						disabled={!linking}
						onClick={finishWire}
					/>
					<button
						type="button"
						className={css.port}
						data-port="out"
						aria-label={`从 ${nodeTitle(node)} 连线`}
						onPointerDown={wire}
						onClick={(e) => {
							if (!e.detail) beginWire();
						}}
					/>
					{selected && (
						<button
							type="button"
							className={css.resizeHandle}
							aria-label={`拖动调整 ${nodeTitle(node)} 尺寸`}
							onPointerDown={resize}
						/>
					)}
				</>
			)}
		</article>
	);
}
