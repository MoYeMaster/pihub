// Edits node content and project references without making resource cards into forms.
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useManagedThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import type { Node } from "./canvas.ts";
import { isFileNode } from "./canvas.ts";
import css from "./graph.module.css";

export function GraphProperties({
	node,
	workspace,
	thing,
	set,
	commit,
	cancel,
	pending,
	pickFile,
}: {
	node: Node;
	workspace: WorkspaceId;
	thing: ThingId;
	set: (node: Node) => void;
	commit: () => Promise<void>;
	cancel: () => void;
	pending: boolean;
	pickFile?: () => void;
}) {
	const file = isFileNode(node.kind);
	return (
		<form
			className={css.inspector}
			aria-label="节点详情"
			onSubmit={(e) => {
				e.preventDefault();
				void commit();
			}}
		>
			<strong>{node.kind}节点</strong>
			<label>
				名称
				<input
					aria-label="节点名称"
					maxLength={120}
					value={node.title ?? ""}
					onChange={(e) => set({ ...node, title: e.target.value })}
				/>
			</label>
			{node.kind === "条目" || node.kind === "会话" ? (
				<ReferenceOptions node={node} workspace={workspace} thing={thing} set={set} />
			) : file ? (
				<div className={css.row}>
					<small title={node.body}>{node.body || "尚未关联文件"}</small>
					<button type="button" disabled={!pickFile || pending} onClick={pickFile}>
						{node.body ? "更换文件" : "选择文件"}
					</button>
				</div>
			) : (
				<label>
					内容
					<textarea
						aria-label="文本节点"
						maxLength={32768}
						value={node.body}
						placeholder={node.kind === "清单" ? "- [ ] 待办事项" : "Markdown 文本"}
						onChange={(e) => set({ ...node, body: e.target.value })}
					/>
				</label>
			)}
			<div className={css.row}>
				<button type="submit" disabled={pending}>
					保存节点
				</button>
				<button type="button" onClick={cancel}>
					取消
				</button>
			</div>
		</form>
	);
}

function ReferenceOptions({
	node,
	workspace,
	thing,
	set,
}: {
	node: Node;
	workspace: WorkspaceId;
	thing: ThingId;
	set: (node: Node) => void;
}) {
	const things = useManagedThings(workspace, { from: "here" });
	const place = useWorkspace(workspace, ["children"] as const);
	const entries =
		node.kind === "条目"
			? things.kind === "ready"
				? things.rows
						.filter((row) => row.thing !== thing && row.letIn && !row.hidden)
						.map((row) => ({ id: row.thing, name: row.name }))
				: []
			: place.kind === "ready"
				? place.held.data.children.rows
						.filter((row) => row.kind === "pi.sessions.session")
						.map((row) => ({ id: row.workspace, name: row.name }))
				: [];
	return (
		<label>
			关联{node.kind}
			<select
				aria-label={`选择${node.kind}`}
				value={node.body}
				onChange={(e) => {
					const target = entries.find((entry) => entry.id === e.target.value);
					set({ ...node, body: e.target.value, title: target?.name ?? node.title });
				}}
			>
				<option value="">选择{node.kind}</option>
				{entries.map(({ id, name }) => (
					<option key={id} value={id}>
						{name}
					</option>
				))}
			</select>
		</label>
	);
}
