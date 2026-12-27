import { Markdown } from "@earendil-works/elanor-markdown/react";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { ErrorLine, type ThingViewProps, useAction, useComponent, useHeld } from "@earendil-works/pi-roam/v1/web";
import { FilePicker } from "@earendil-works/pi-roam/v1/web/files";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import type { Canvas, Edge, Node } from "./canvas.ts";
import { Connections } from "./connections.tsx";
import { useCapture } from "./focus.ts";
import { legacy, nodesOf } from "./legacy.ts";
import { Resource } from "./resource.tsx";
import css from "./surface.module.css";
import { Upload } from "./upload.tsx";

const inks = {
	ink: "currentColor",
	gray: "#87919e",
	red: "#de4045",
	orange: "#ef8629",
	yellow: "#d9b126",
	green: "#279763",
	blue: "#367de9",
	violet: "#9457db",
};
const labels = ["墨色", "灰色", "红色", "橙色", "黄色", "绿色", "蓝色", "紫色"];
const types = ["文本", "文档", "表格", "图片", "视频", "音频", "3D"] as const;
type Drag = { startX: number; startY: number; node?: Node; pan?: boolean };
export function Surface({ workspace, thing, held }: ThingViewProps<typeof Canvas, ["scene"]>) {
	const { nodes, edges } = held.data.scene;
	const { write, read } = held.can;
	const action = useAction(held);
	const Picker = useComponent(FilePicker);
	const [assets, assetMachine] = useState<MachineId>();
	const files = useHeld(Files, assets ? { workspace, machine: assets } : undefined, [] as const);
	const fileAccess = files.kind === "ready" ? files.held : undefined;
	const transfer = useAction(fileAccess);
	const [importing, working] = useState(false);
	const [menu, show] = useState<{ left: number; top: number }>();
	const anchor = useRef({ x: 0, y: 0 });
	const [color, setColor] = useState<keyof typeof inks>("ink");
	const [width, setWidth] = useState(4);
	const [tool, mode] = useState<"移动" | "画笔" | "橡皮擦" | "连线">("移动");
	const pen = tool === "画笔";
	const [source, link] = useState("");
	const [edge, setEdge] = useState<Edge>();
	const [undo, remember] = useState<Node[]>([]),
		[redo, again] = useState<Node[]>([]);
	const [scale, zoom] = useState(1);
	const [offset, pan] = useState({ x: 0, y: 0 }),
		[selected, select] = useState("");
	const [upload, send] = useState(false);
	const [pick, choose] = useState<{ machine: MachineId; folder: string; kind: Node["kind"] }>();
	const [draft, edit] = useState<Node>(),
		[moving, move] = useState<Node>(),
		[note, hint] = useState("");
	const drag = useRef<Drag | undefined>(undefined);
	const viewport = useRef<HTMLDivElement>(null);
	const current = nodes.find((n) => n.id === selected);
	const capture = useCapture(workspace, "画布");
	useEffect(() => {
		capture({
			canvas: thing,
			node: current && {
				id: current.id,
				kind: current.kind,
				body: current.body.slice(0, 4096),
				truncated: current.body.length > 4096,
				machine: current.machine,
				x: current.x,
				y: current.y,
			},
			edge,
		});
	}, [thing, current, edge, capture]);
	function fresh(kind: Node["kind"], body = "", machine = ""): Node {
		return {
			kind,
			id: crypto.randomUUID(),
			revision: 1,
			...anchor.current,
			body,
			machine,
			points: [],
		};
	}
	function switchTool(t: typeof tool) {
		mode(t);
		link("");
		setEdge(undefined);
		show(undefined);
		select("");
		hint("");
	}
	useEffect(() => {
		function cancel(e: KeyboardEvent) {
			if (e.key === "Escape") {
				show(undefined);
				link("");
				setEdge(undefined);
				mode("移动");
			}
		}
		window.addEventListener("keydown", cancel);
		return () => window.removeEventListener("keydown", cancel);
	}, []);
	function connect(id: string) {
		if (!write || action.pending) return;
		if (!source || !nodes.some((n) => n.id === source)) {
			link(id);
			select(id);
			return;
		}
		if (id !== source) void action.run((ctx) => write.connect({ from: source, to: id }, ctx));
		link("");
		select("");
	}
	async function history(back: boolean) {
		if (!write) return;
		const stack = back ? undo : redo;
		const node = stack.at(-1);
		if (!node) return;
		const existing = nodes.find((n) => n.id === node.id);
		if (back && existing?.revision !== node.revision) {
			remember(stack.slice(0, -1));
			return;
		}
		const r = await action.run((ctx) =>
			back ? write.erase({ id: node.id, revision: node.revision }, ctx) : write.put({ ...node, revision: 1 }, ctx),
		);
		if (r.kind === "done") {
			if (back) {
				remember(stack.slice(0, -1));
				again([...redo, node]);
			} else {
				again(stack.slice(0, -1));
				remember([...undo, { ...node, revision: 1 }]);
			}
			select("");
		}
	}
	async function put(node: Node) {
		if (!write) return;
		const result = await action.run((ctx) => write.put(node, ctx));
		if (result.kind === "done") {
			if (node.kind === "笔画" && node.revision === 1) {
				remember((prev) => [...prev.slice(-99), node]);
				again([]);
			}
			select(node.kind === "笔画" ? "" : node.id);
			edit(undefined);
			hint("");
		}
	}
	async function add(kind: Node["kind"], upload = false) {
		send(upload);
		show(undefined);
		switchTool("移动");
		if (kind === "文本") {
			edit(fresh(kind));
			return;
		}
		if (!read || !Picker) {
			hint("请启用原生 Files 插件");
			return;
		}
		const r = await action.run((ctx) => read.location({}, ctx));
		if (r.kind === "done") choose({ kind, machine: r.value.machine as MachineId, folder: r.value.folder });
	}
	function start(e: PointerEvent, node?: Node) {
		if (e.button !== 0 || action.pending) return;
		show(undefined);
		e.stopPropagation();
		setEdge(undefined);
		if (tool === "连线") {
			if (node && node.kind !== "笔画") connect(node.id);
			else {
				link("");
				select("");
			}
			return;
		}
		if (tool === "橡皮擦" && write && node?.kind === "笔画") {
			const { id, revision } = node;
			void action.run((ctx) => write.erase({ id, revision }, ctx));
			return;
		}
		select(node?.id || "");
		if (node && !write) return;
		const v = viewport.current!;
		v.setPointerCapture(e.pointerId);
		if (pen && !node && write) {
			const rect = v.getBoundingClientRect();
			node = {
				...fresh("笔画"),
				x: (e.clientX - rect.left - offset.x) / scale,
				y: (e.clientY - rect.top - offset.y) / scale,
				points: [0, 0],
				color,
				width,
			};
			move(node);
		}
		drag.current = { startX: e.clientX, startY: e.clientY, node, pan: !node };
	}
	function update(e: PointerEvent) {
		const d = drag.current;
		if (!d) return;
		const dx = e.clientX - d.startX,
			dy = e.clientY - d.startY;
		if (d.pan) {
			pan((o) => ({ x: o.x + dx, y: o.y + dy }));
			d.startX = e.clientX;
			d.startY = e.clientY;
			return;
		}
		const n = d.node!;
		if (n.kind === "笔画" && !nodes.some((x) => x.id === n.id)) {
			if (n.points.length >= 6000) return;
			n.points.push(Math.round(dx / scale), Math.round(dy / scale));
			move({ ...n });
		} else move({ ...n, x: n.x + dx / scale, y: n.y + dy / scale, revision: n.revision + 1 });
	}
	function end() {
		if (moving)
			void put(
				moving.kind === "笔画" && moving.points.length === 2 ? { ...moving, points: [0, 0, 0.01, 0.01] } : moving,
			);
		move(undefined);
		drag.current = undefined;
	}
	const visible = moving ? [...nodes.filter((n) => n.id !== moving.id), moving] : nodes;
	return (
		<div className={css.canvas}>
			<header>
				{write && (
					<>
						{(["移动", "画笔", "橡皮擦", "连线"] as const).map((t) => (
							<button
								type="button"
								key={t}
								aria-pressed={tool === t}
								onClick={() => switchTool(t === tool ? "移动" : t)}
							>
								{t}
							</button>
						))}
						<fieldset className={css.palette} aria-label="画笔颜色">
							{(Object.keys(inks) as (keyof typeof inks)[]).map((key, i) => (
								<button
									type="button"
									key={key}
									title={labels[i]}
									aria-label={labels[i]}
									aria-pressed={key === color}
									onClick={() => {
										setColor(key);
										switchTool("画笔");
									}}
								>
									<i style={{ background: inks[key] }} />
								</button>
							))}
						</fieldset>
						<fieldset className={css.palette} aria-label="笔画粗细">
							{[2, 4, 8].map((v, i) => (
								<button
									type="button"
									key={v}
									aria-pressed={width === v}
									aria-label={`${["细", "中", "粗"][i]} ${v}px`}
									title={`${v}px`}
									onClick={() => {
										setWidth(v);
										switchTool("画笔");
									}}
								>
									<i style={{ height: v, borderRadius: 6 }} />
								</button>
							))}
						</fieldset>
						<button
							type="button"
							aria-label="撤销笔画"
							title="撤销笔画"
							disabled={!undo.length || action.pending}
							onClick={() => history(true)}
						>
							↶
						</button>
						<button
							type="button"
							aria-label="重做笔画"
							title="重做笔画"
							disabled={!redo.length || action.pending}
							onClick={() => history(false)}
						>
							↷
						</button>
					</>
				)}
				<button type="button" onClick={() => zoom(Math.max(0.2, scale - 0.2))}>
					−
				</button>
				<button
					type="button"
					onClick={() => {
						zoom(1);
						pan({ x: 0, y: 0 });
					}}
				>
					{Math.round(scale * 100)}%
				</button>
				<button type="button" onClick={() => zoom(Math.min(3, scale + 0.2))}>
					＋
				</button>
				{write && read && (
					<details
						onToggle={async (e) => {
							if (e.currentTarget.open && !assets) {
								const r = await action.run((ctx) => read.location({}, ctx));
								if (r.kind === "done") assetMachine(r.value.machine as MachineId);
							}
						}}
					>
						<summary>导入 Forge 画布</summary>
						<input
							disabled={!fileAccess || importing}
							type="file"
							aria-label="导入画布"
							accept=".json"
							onChange={async (e) => {
								const file = e.target.files?.[0];
								e.target.value = "";
								if (!file || !fileAccess) return;
								working(true);
								try {
									const rows = nodesOf(await legacy(file), nodes);
									if (!rows.length) {
										hint("没有新节点");
										return;
									}
									if (nodes.length + rows.length > 600) throw Error("画布最多 600 项");
									if (
										!confirm(
											"导入 " +
												rows.length +
												" 个节点，其中 " +
												rows.filter((r) => r.kind === "图片").length +
												" 张图片将上传到工作区。保留坐标，图片按节点宽度显示。",
										)
									)
										return;
									let done = 0;
									for (const n of rows) {
										if (n.kind === "图片") {
											const ext = n.body.slice(11, n.body.indexOf(";"));
											const bytes = Uint8Array.from(atob(n.body.split(",")[1]), (c) => c.charCodeAt(0));
											const attached = await transfer.run((ctx) =>
												fileAccess.plain.attach({ name: `import.${ext}` }, ctx),
											);
											if (attached.kind !== "done") throw Error("无法创建图片附件");
											if (!(await fetch(attached.value.url, { method: "PUT", body: bytes })).ok)
												throw Error("图片上传失败");
											n.body = attached.value.path;
											n.machine = assets!;
										}
										if ((await action.run((ctx) => write.put(n, ctx))).kind !== "done") break;
										done++;
										hint(`已导入 ${done} / ${rows.length}`);
									}
								} catch (err) {
									hint(String(err));
								} finally {
									working(false);
								}
							}}
						/>
					</details>
				)}
			</header>
			{menu && (
				<nav style={{ left: menu.left, top: menu.top }} onContextMenu={(e) => e.preventDefault()}>
					<small>添加节点</small>
					{types.map((k, i) => (
						<div key={k}>
							<button type="button" onClick={() => add(k)}>
								<span aria-hidden>{["Ｔ", "▤", "▦", "▧", "▸", "♫", "◇"][i]}</span>
								<span>{k}</span>
							</button>
							{i > 0 && (
								<button type="button" aria-label={`上传${k}`} title="从本机上传" onClick={() => add(k, true)}>
									↑
								</button>
							)}
						</div>
					))}
				</nav>
			)}
			{pick && upload && (
				<Upload
					workspace={workspace}
					machine={pick.machine}
					kind={pick.kind}
					cancel={() => choose(undefined)}
					done={(path) => {
						choose(undefined);
						void put(fresh(pick.kind, path, pick.machine));
					}}
				/>
			)}
			{pick && !upload && Picker && (
				<Picker
					workspace={workspace}
					machine={pick.machine}
					start={pick.folder || undefined}
					onClose={() => choose(undefined)}
					onPick={(path) => {
						choose(undefined);
						void put(fresh(pick.kind, path, pick.machine));
					}}
				/>
			)}
			{draft && (
				<section className={css.edit}>
					<textarea
						// biome-ignore lint/a11y/noAutofocus: the user explicitly opened the text editor.
						autoFocus
						aria-label="文本节点"
						placeholder="Markdown"
						value={draft.body}
						maxLength={32768}
						onChange={(e) => edit({ ...draft, body: e.target.value })}
					/>
					<button type="button" disabled={!draft.body.trim()} onClick={() => put(draft)}>
						保存节点
					</button>
					<button type="button" onClick={() => edit(undefined)}>
						取消
					</button>
				</section>
			)}
			{/* biome-ignore lint/a11y/noStaticElementInteractions: the freehand surface uses pointer coordinates, not widget activation. */}
			<div
				className={css.viewport}
				ref={viewport}
				data-viewport=""
				onContextMenu={(e) => {
					if (!write || action.pending || pick || draft || (e.target as Element).closest("article")) return;
					e.preventDefault();
					switchTool("移动");
					const v = e.currentTarget.getBoundingClientRect(),
						box = e.currentTarget.parentElement!.getBoundingClientRect();
					anchor.current = {
						x: (e.clientX - v.left - offset.x) / scale,
						y: (e.clientY - v.top - offset.y) / scale,
					};
					show({
						left: Math.max(0, Math.min(e.clientX - box.left, box.width - 210)),
						top: Math.max(0, Math.min(e.clientY - box.top, box.height - 310)),
					});
				}}
				style={{ cursor: pen ? "crosshair" : tool === "连线" ? "crosshair" : "grab" }}
				onPointerDown={(e) => start(e)}
				onPointerMove={update}
				onPointerUp={end}
				onPointerCancel={() => {
					move(undefined);
					drag.current = undefined;
				}}
			>
				<div
					style={{
						transformOrigin: "0 0",
						transform: `translate(${offset.x}px,${offset.y}px) scale(${scale})`,
					}}
				>
					<Connections
						edges={edges}
						nodes={visible}
						sceneNodes={nodes}
						selected={edge}
						viewport={viewport}
						onSelect={(e) => {
							switchTool("移动");
							setEdge(e);
						}}
					/>
					{visible.map((n) =>
						n.kind === "笔画" ? (
							<svg
								key={n.id}
								width="1"
								height="1"
								style={{ position: "absolute", overflow: "visible", left: n.x, top: n.y }}
							>
								<title>笔画</title>
								<polyline
									fill="none"
									stroke={inks[n.color || "ink"]}
									style={{
										pointerEvents: pen ? "none" : "stroke",
										cursor: tool === "橡皮擦" ? "crosshair" : "move",
									}}
									strokeWidth={n.width || 3}
									strokeLinecap="round"
									points={n.points.join(" ")}
									onPointerDown={(e) => start(e, n)}
								/>
							</svg>
						) : (
							<article
								data-node={n.id}
								data-linking={tool === "连线"}
								onPointerDownCapture={(e) => {
									if (tool === "连线" && e.button === 0) {
										e.stopPropagation();
										e.preventDefault();
										connect(n.id);
									}
								}}
								onClickCapture={(e) => {
									if (tool === "连线") {
										e.preventDefault();
										e.stopPropagation();
									}
								}}
								key={n.id}
								style={{ left: n.x, top: n.y, zIndex: selected === n.id ? 2 : 1 }}
								data-selected={selected === n.id}
								onPointerDown={(e) => {
									show(undefined);
									e.stopPropagation();
									setEdge(undefined);
									select(n.id);
								}}
							>
								<strong onPointerDown={(e) => start(e, n)}>
									{n.kind}　
									{n.machine
										? n.body
												.split(/[\\/]/)
												.pop()
												?.replace(/^[a-f0-9]{8}-/, "")
										: ""}
								</strong>
								{n.kind === "文本" ? (
									<>
										<Markdown text={n.body} />
										{write && (
											<button type="button" onClick={() => edit({ ...n, revision: n.revision + 1 })}>
												编辑文本
											</button>
										)}
									</>
								) : (
									<Resource node={n} workspace={workspace} />
								)}
							</article>
						),
					)}
				</div>
			</div>
			<footer className={css.status}>
				{current && tool !== "连线" && (
					<>
						<button
							type="button"
							onClick={async () => {
								await navigator.clipboard.writeText(
									JSON.stringify({ kind: "forge.project.canvas", workspace, thing, node: current }),
								);
								hint("已复制节点上下文");
							}}
						>
							复制节点上下文
						</button>
						{write && (
							<button
								type="button"
								onClick={() => {
									if (confirm("仅移除画布节点，保留源文件？"))
										void action.run((ctx) =>
											write.erase({ id: current.id, revision: current.revision }, ctx),
										);
								}}
							>
								移除节点
							</button>
						)}
					</>
				)}
				{write && edge && (
					<button
						type="button"
						onClick={async () => {
							await action.run((ctx) => write.disconnect(edge, ctx));
							setEdge(undefined);
						}}
					>
						删除连线
					</button>
				)}
				<small>
					{note || (tool === "连线" ? (source ? "选择终点 · Esc 取消" : "选择起点") : "右键空白处添加节点")}
				</small>
				<ErrorLine text={action.error} />
			</footer>
		</div>
	);
}
