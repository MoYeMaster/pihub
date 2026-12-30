// A resource workspace: cards, spatial arrangement and explicit relationships, not freehand drawing.
import { useConfirmation } from "./feedback.ts";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ErrorLine, type ThingViewProps, useCommand, useComponent } from "@earendil-works/pi-roam/v1/web";
import { FilePicker } from "@earendil-works/pi-roam/v1/web/files";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import type { Canvas, Edge, Node } from "./canvas.ts";
import css from "./graph.module.css";
import { GraphCard } from "./graph-card.tsx";
import { DeleteSelection } from "./graph-commands.ts";
import {
	type Box,
	bounds,
	type Camera,
	curve,
	fit,
	grid,
	origin,
	overlaps,
	type Point,
	rectangle,
	size,
	toWorld,
	zoomAt,
} from "./graph-geometry.ts";
import { useGraphEdits } from "./graph-history.ts";
import { GraphProperties } from "./graph-properties.tsx";
import { GraphUpload } from "./graph-upload.tsx";
import { droppedReference, resourceKind } from "./resource-drop.ts";

const choices = ["文本", "清单", "条目", "会话", "文档", "表格", "图片", "视频", "音频", "3D"] as const;
type Gesture =
	| { kind: "pan"; start: Point; camera: Camera }
	| { kind: "box"; start: Point; initial: readonly string[] }
	| { kind: "move"; start: Point; nodes: Node[] }
	| { kind: "resize"; start: Point; node: Node }
	| { kind: "wire"; from: string };
type Assets = { at: Point; machine: MachineId; folder: string } & (
	| { kind: "pick"; nodeId: string }
	| { kind: "upload"; file: File }
);

export function ResourceGraph({ workspace, thing, held }: ThingViewProps<typeof Canvas, ["scene"]>) {
	const ask = useConfirmation();
	const { scene } = held.data;
	const { write, read } = held.can;
	const edits = useGraphEdits(held);
	const Picker = useComponent(FilePicker);
	const viewport = useRef<HTMLDivElement>(null);
	const graphRoot = useRef<HTMLElement>(null);
	const [camera, setCamera] = useState(origin);
	const [screen, setScreen] = useState({ w: 0, h: 0 });
	const fitted = useRef(false);
	const [hand, setHand] = useState(false);
	const [selection, select] = useState<string[]>([]);
	const [connector, selectEdge] = useState<Edge>();
	const [source, setSource] = useState<string>();
	const [pointer, setPointer] = useState<Point>();
	const [marquee, setMarquee] = useState<Box>();
	const [preview, setPreview] = useState<Node[]>([]);
	const [draft, edit] = useState<Node>();
	const [menu, setMenu] = useState<{ screen: Point; world: Point }>();
	const [assets, setAssets] = useState<Assets>();
	const gesture = useRef<Gesture>(undefined);
	const stored = scene.nodes.filter((node) => node.kind !== "笔画");
	const nodes = stored.map((node) => preview.find((next) => next.id === node.id) ?? node);
	const byId = new Map(nodes.map((node) => [node.id, node]));
	const selected = nodes.filter((node) => selection.includes(node.id));
	const groups = new Map<string, Node[]>();
	for (const node of nodes)
		if (node.group) {
			const members = groups.get(node.group);
			if (members) members.push(node);
			else groups.set(node.group, [node]);
		}
	const full = bounds(nodes.map((node) => ({ ...node, ...size(node) })));
	const visible: Box = {
		...toWorld({ x: -180, y: -180 }, camera),
		w: (screen.w + 360) / camera.zoom,
		h: (screen.h + 360) / camera.zoom,
	};

	useEffect(() => {
		const el = viewport.current;
		if (!el) return;
		const observer = new ResizeObserver(([entry]) =>
			setScreen({ w: entry.contentRect.width, h: entry.contentRect.height }),
		);
		observer.observe(el);
		const wheel = (e: WheelEvent) => {
			if (!e.ctrlKey && e.target instanceof Element && e.target.closest("[data-card-scroll]")) return;
			e.preventDefault();
			const rect = el.getBoundingClientRect();
			const relative = { x: e.clientX - rect.left, y: e.clientY - rect.top };
			const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rect.height : 1;
			setCamera((current) =>
				e.ctrlKey
					? zoomAt(current, relative, Math.exp(-e.deltaY * unit * 0.006))
					: { ...current, x: current.x - e.deltaX * unit, y: current.y - e.deltaY * unit },
			);
		};
		el.addEventListener("wheel", wheel, { passive: false });
		return () => {
			observer.disconnect();
			el.removeEventListener("wheel", wheel);
		};
	}, []);
	useEffect(() => {
		if (!screen.w || !screen.h || fitted.current) return;
		fitted.current = true;
		setCamera(fit(full, screen.w, screen.h));
	}, [screen, full]);

	function local(e: { clientX: number; clientY: number }): Point {
		const rect = viewport.current?.getBoundingClientRect();
		return { x: e.clientX - (rect?.left ?? 0), y: e.clientY - (rect?.top ?? 0) };
	}
	function start(e: PointerEvent, next: Gesture) {
		if (!viewport.current || gesture.current) return;
		e.stopPropagation();
		viewport.current.setPointerCapture(e.pointerId);
		gesture.current = next;
		setMenu(undefined);
		selectEdge(undefined);
	}
	function onBackground(e: PointerEvent<HTMLDivElement>) {
		if (e.button !== 0 && e.button !== 1) return;
		if (e.target instanceof Element && e.target.closest("article, button, [data-graph-ui]")) return;
		const p = local(e);
		if (hand || e.button === 1 || e.pointerType === "touch") start(e, { kind: "pan", start: p, camera });
		else {
			setSource(undefined);
			if (!e.shiftKey) select([]);
			start(e, { kind: "box", start: p, initial: e.shiftKey ? selection : [] });
		}
	}
	function dragCards(e: PointerEvent, cards: Node[]) {
		if (!write || edits.action.pending || e.button !== 0 || e.shiftKey) return;
		select(cards.map(({ id }) => id));
		start(e, { kind: "move", start: local(e), nodes: cards });
	}
	function positionChange(g: Extract<Gesture, { kind: "move" | "resize" }>, p: Point): Node[] {
		const dx = (p.x - g.start.x) / camera.zoom;
		const dy = (p.y - g.start.y) / camera.zoom;
		if (Math.abs(dx) + Math.abs(dy) < 2) return [];
		if (g.kind === "resize") {
			const old = size(g.node);
			return [
				{
					...g.node,
					w: Math.round(Math.max(180, Math.min(2200, old.w + dx))),
					h: Math.round(Math.max(100, Math.min(1800, old.h + dy))),
					revision: g.node.revision + 1,
				},
			];
		}
		const anchor = g.nodes[0];
		const x = Math.round((anchor.x + dx) / 8) * 8 - anchor.x;
		const y = Math.round((anchor.y + dy) / 8) * 8 - anchor.y;
		return g.nodes.map((node) => ({ ...node, x: node.x + x, y: node.y + y, revision: node.revision + 1 }));
	}
	function move(e: PointerEvent) {
		const g = gesture.current;
		const p = local(e);
		if (source) setPointer(toWorld(p, camera));
		if (!g) return;
		if (g.kind === "pan")
			setCamera({ ...g.camera, x: g.camera.x + p.x - g.start.x, y: g.camera.y + p.y - g.start.y });
		else if (g.kind === "box") setMarquee(rectangle(g.start, p));
		else if (g.kind === "move" || g.kind === "resize") setPreview(positionChange(g, p));
	}
	function end(e: PointerEvent) {
		const g = gesture.current;
		gesture.current = undefined;
		setMarquee(undefined);
		setPreview([]);
		if (!g) return;
		const p = local(e);
		if (g.kind === "box") {
			const box = rectangle(toWorld(g.start, camera), toWorld(p, camera));
			if (box.w + box.h > 4)
				select([
					...new Set([
						...g.initial,
						...nodes.filter((node) => overlaps(box, { ...node, ...size(node) })).map(({ id }) => id),
					]),
				]);
		} else if (g.kind === "move" || g.kind === "resize") void edits.update(positionChange(g, p));
		else if (g.kind === "wire") {
			const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-port="in"]')
				?.dataset.target;
			if (target) void connect(target, g.from);
		}
	}
	function beginWire(id: string) {
		const node = byId.get(id);
		if (!node) return;
		setSource(id);
		setPointer({ x: node.x + size(node).w + 44, y: node.y + size(node).h / 2 });
		selectEdge(undefined);
	}
	async function connect(to: string, from = source) {
		if (!from || to === from || !byId.has(to)) return;
		setSource(undefined);
		setPointer(undefined);
		if (scene.edges.some((edge) => (edge.from === from && edge.to === to) || (edge.from === to && edge.to === from)))
			return;
		await edits.edgeChange("connect", { from, to });
	}
	function newNode(kind: Node["kind"], at: Point, body = "", machine = ""): Node {
		return {
			kind,
			id: crypto.randomUUID(),
			revision: 1,
			x: at.x,
			y: at.y,
			body,
			machine,
			points: [],
		};
	}
	async function save(node: Node) {
		const ok = node.revision === 1 ? await edits.create(node) : await edits.update([node]);
		if (ok) {
			edit(undefined);
			select([node.id]);
			viewport.current?.focus({ preventScroll: true });
		}
		return ok;
	}
	async function selectAsset(target: { kind: "pick"; nodeId: string } | { kind: "upload"; file: File }, at: Point) {
		if (!read || !write) return;
		const place = await edits.action.run((ctx) => read.location({}, ctx));
		if (place.kind === "done")
			setAssets({ ...target, at, machine: place.value.machine as MachineId, folder: place.value.folder });
	}
	function add(kind: Node["kind"], at: Point) {
		setMenu(undefined);
		void save(newNode(kind, at, kind === "清单" ? "- [ ] 新任务" : ""));
	}
	function center(): Point {
		return toWorld({ x: screen.w * 0.4, y: screen.h * 0.35 }, camera);
	}
	function openMenu(p: Point, world = toWorld(p, camera)) {
		setMenu({ screen: p, world });
	}
	function openToolbarMenu() {
		const p = { x: screen.w * 0.4, y: screen.h * 0.35 };
		const at = toWorld(p, camera);
		const occupied = stored.map((node) => ({ ...node, ...size(node) }));
		const dimensions = size({ kind: "文档" });
		while (occupied.some((box) => overlaps({ ...at, ...dimensions }, box))) at.y += dimensions.h + grid;
		openMenu(p, at);
	}
	async function deleteSelection() {
		if (connector) {
			if (await edits.edgeChange("disconnect", connector)) selectEdge(undefined);
		} else if (selected.length === 1 && (await edits.erase(selected[0]))) {
			select([]);
		}
	}
	useCommand(
		DeleteSelection,
		write && !edits.action.pending && !draft && !assets && !menu && !source && (connector || selected.length === 1)
			? () => {
					const active = document.activeElement;
					if (
						!graphRoot.current?.contains(active) ||
						active?.closest('input, textarea, select, [contenteditable], [role="textbox"]')
					)
						return;
					return deleteSelection();
				}
			: undefined,
	);
	const baseline = source ? byId.get(source) : undefined;
	const legacyCount = scene.nodes.length - stored.length;
	return (
		<section ref={graphRoot} className={css.graph} aria-label="资源画布">
			<div className={css.toolbar}>
				<div className={css.row}>
					{write && (
						<>
							<button
								type="button"
								aria-label="添加节点"
								aria-expanded={!!menu}
								disabled={edits.action.pending}
								onClick={() => (menu ? setMenu(undefined) : openToolbarMenu())}
							>
								＋ 添加节点
							</button>
							<label className={css.upload}>
								上传
								<input
									type="file"
									aria-label="上传资源"
									onChange={(e) => {
										const file = e.target.files?.[0];
										e.target.value = "";
										if (file) void selectAsset({ kind: "upload", file }, center());
									}}
								/>
							</label>
							<button
								type="button"
								aria-label="撤销画布操作"
								disabled={!edits.canUndo || edits.action.pending}
								onClick={() => void edits.travel("undo")}
							>
								撤销
							</button>
							<button
								type="button"
								aria-label="重做画布操作"
								disabled={!edits.canRedo || edits.action.pending}
								onClick={() => void edits.travel("redo")}
							>
								重做
							</button>
						</>
					)}
				</div>
				<div className={css.row}>
					<button type="button" aria-pressed={hand} onClick={() => setHand(!hand)}>
						平移
					</button>
					<button
						type="button"
						aria-label="缩小画布"
						onClick={() => setCamera(zoomAt(camera, { x: screen.w / 2, y: screen.h / 2 }, 0.8))}
					>
						−
					</button>
					<output>{Math.round(camera.zoom * 100)}%</output>
					<button
						type="button"
						aria-label="放大画布"
						onClick={() => setCamera(zoomAt(camera, { x: screen.w / 2, y: screen.h / 2 }, 1.25))}
					>
						＋
					</button>
					<button type="button" onClick={() => setCamera(fit(full, screen.w, screen.h))}>
						适应内容
					</button>
				</div>
			</div>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: keyboard controls for adding, linking, and zooming are separate buttons. */}
			<div
				ref={viewport}
				tabIndex={-1}
				className={css.viewport}
				data-viewport=""
				data-pan={hand || undefined}
				style={{
					backgroundSize: `${grid * camera.zoom}px ${grid * camera.zoom}px`,
					backgroundPosition: `${camera.x}px ${camera.y}px`,
				}}
				onPointerDown={onBackground}
				onPointerMove={move}
				onPointerUp={end}
				onPointerCancel={() => {
					gesture.current = undefined;
					setPreview([]);
					setMarquee(undefined);
					setSource(undefined);
				}}
				onDoubleClick={(e) => {
					if (write && e.target === e.currentTarget) openMenu(local(e));
				}}
				onContextMenu={(e) => {
					if (!write || (e.target instanceof Element && e.target.closest("article, [data-graph-ui]"))) return;
					e.preventDefault();
					openMenu(local(e));
				}}
				onDragOver={(e) => {
					if (
						write &&
						e.dataTransfer.types.some((kind) => kind === "Files" || kind === "application/x-forge-file-reference")
					) {
						e.preventDefault();
						e.dataTransfer.dropEffect = "copy";
					}
				}}
				onDrop={(e) => {
					const ref = droppedReference(e.dataTransfer.getData("application/x-forge-file-reference"));
					const file = e.dataTransfer.files[0];
					if (!ref && !file) return;
					e.preventDefault();
					if (!write) return;
					const at = toWorld(local(e), camera);
					if (ref) void save(newNode(resourceKind(ref.path), at, ref.path, ref.machine));
					else if (file) void selectAsset({ kind: "upload", file }, at);
				}}
			>
				{!nodes.length && (
					<div className={css.empty}>
						<strong>把项目资料放到一张图上</strong>
						<p>添加文本节点，或拖入文件建立资源卡片。</p>
					</div>
				)}
				<div
					className={css.world}
					style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})` }}
				>
					{[...groups.entries()].map(([id, members]) => {
						const box = bounds(members.map((node) => ({ ...node, ...size(node) })));
						return (
							box && (
								<div
									key={id}
									className={css.group}
									data-graph-group=""
									style={{ left: box.x - 20, top: box.y - 42, width: box.w + 40, height: box.h + 62 }}
								>
									<button
										type="button"
										onPointerDown={(e) => dragCards(e, members)}
										onClick={() => select(members.map(({ id }) => id))}
									>
										组合 · {members.length} 个节点
									</button>
								</div>
							)
						);
					})}
					<svg className={css.wires} width="1" height="1" aria-label="资源连接">
						<title>资源连接</title>
						{scene.edges.map((edge) => {
							const a = byId.get(edge.from);
							const b = byId.get(edge.to);
							if (!a || !b) return null;
							const d = curve(
								{ x: a.x + size(a).w, y: a.y + size(a).h / 2 },
								{ x: b.x, y: b.y + size(b).h / 2 },
							);
							return (
								<g key={`${edge.from}/${edge.to}`}>
									<path
										d={d}
										className={css.wire}
										data-active={(connector?.from === edge.from && connector.to === edge.to) || undefined}
									/>
									<path
										d={d}
										className={css.wireHit}
										data-connection=""
										onPointerDown={(e) => {
											e.stopPropagation();
											viewport.current?.focus({ preventScroll: true });
											selectEdge(edge);
											select([]);
										}}
									/>
								</g>
							);
						})}
						{baseline && pointer && (
							<path
								d={curve({ x: baseline.x + size(baseline).w, y: baseline.y + size(baseline).h / 2 }, pointer)}
								className={css.pendingWire}
							/>
						)}
					</svg>
					{nodes.map((node) => (
						<GraphCard
							key={node.id}
							node={node}
							workspace={workspace}
							selected={selection.includes(node.id)}
							linking={!!source && source !== node.id}
							writable={!!write}
							visible={overlaps(visible, { ...node, ...size(node) })}
							select={(toggle) => {
								select(
									toggle
										? selection.includes(node.id)
											? selection.filter((id) => id !== node.id)
											: [...selection, node.id]
										: [node.id],
								);
								selectEdge(undefined);
							}}
							edit={() => {
								if (write) edit({ ...node, revision: node.revision + 1 });
							}}
							drag={(e) =>
								dragCards(
									e,
									selection.includes(node.id)
										? selected
										: node.group
											? (groups.get(node.group) ?? [node])
											: [node],
								)
							}
							resize={(e) => {
								if (write && !edits.action.pending && e.button === 0)
									start(e, { kind: "resize", start: local(e), node });
							}}
							beginWire={() => beginWire(node.id)}
							wire={(e) => {
								if (write && !edits.action.pending && e.button === 0) {
									beginWire(node.id);
									start(e, { kind: "wire", from: node.id });
								}
							}}
							finishWire={() => void connect(node.id)}
							check={(body) => void edits.update([{ ...node, body, revision: node.revision + 1 }])}
						/>
					))}
				</div>
				{marquee && (
					<div
						className={css.marquee}
						style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }}
					/>
				)}
				{menu && (
					<nav
						className={css.menu} data-forge-overlay="menu"
						data-graph-ui=""
						aria-label="添加资源节点"
						style={{
							left: Math.max(6, Math.min(menu.screen.x, screen.w - 236)),
							top: Math.max(6, Math.min(menu.screen.y, screen.h - 300)),
						}}
					>
						<strong>添加节点</strong>
						{choices.map((kind) => (
							<button type="button" key={kind} onClick={() => add(kind, menu.world)}>
								{kind}
							</button>
						))}
						<button type="button" onClick={() => setMenu(undefined)}>
							取消
						</button>
					</nav>
				)}
				{draft && (
					<div data-graph-ui="">
						<GraphProperties
							node={draft}
							workspace={workspace}
							thing={thing}
							set={edit}
							commit={async () => {
								await save(draft);
							}}
							cancel={() => {
								edit(undefined);
								viewport.current?.focus({ preventScroll: true });
							}}
							pending={edits.action.pending}
							pickFile={Picker ? () => void selectAsset({ kind: "pick", nodeId: draft.id }, draft) : undefined}
						/>
					</div>
				)}
				{assets?.kind === "pick" && Picker && (
					<Picker
						workspace={workspace}
						machine={assets.machine}
						start={assets.folder || undefined}
						onClose={() => setAssets(undefined)}
						onPick={(path) => {
							setAssets(undefined);
							edit((current) =>
								current?.id === assets.nodeId
									? { ...current, body: path, machine: assets.machine, thumbnail: undefined }
									: current,
							);
						}}
					/>
				)}
				{assets?.kind === "upload" && (
					<div data-graph-ui="" data-forge-overlay="inspector" className={css.inspector}>
						<GraphUpload
							workspace={workspace}
							file={assets.file}
							machine={assets.machine}
							cancel={() => setAssets(undefined)}
							done={async (path, thumbnail) => {
								if (await save({ ...newNode(resourceKind(path), assets.at, path, assets.machine), thumbnail }))
									setAssets(undefined);
							}}
						/>
					</div>
				)}
			</div>
			<footer className={css.footer}>
				<span>
					{nodes.length} 个节点 · {scene.edges.length} 条连接{selected.length > 0 && ` · 已选 ${selected.length}`}
				</span>
				{legacyCount > 0 && <small>{legacyCount} 个旧笔迹仅保留在原数据中</small>}
				{source && (
					<button type="button" onClick={() => setSource(undefined)}>
						取消连线
					</button>
				)}
				{write && selected.length > 1 && (
					<button
						type="button"
						onClick={() => {
							const group = crypto.randomUUID();
							void edits.update(selected.map((node) => ({ ...node, group, revision: node.revision + 1 })));
						}}
					>
						组合
					</button>
				)}
				{write && selected.some((node) => node.group) && (
					<button
						type="button"
						onClick={() => {
							const ids = new Set(selected.flatMap((node) => (node.group ? [node.group] : [])));
							void edits.update(
								stored
									.filter((node) => node.group && ids.has(node.group))
									.map((node) => ({ ...node, group: undefined, revision: node.revision + 1 })),
							);
						}}
					>
						取消组合
					</button>
				)}
				{write && selected.length === 1 && (
					<button
						type="button"
						onClick={async () => {
							if (await ask("移除节点？源文件不会被删除。")) void deleteSelection();
						}}
					>
						移除节点
					</button>
				)}
				{write && connector && (
					<button type="button" onClick={() => void deleteSelection()}>
						断开连接
					</button>
				)}
				<ErrorLine text={edits.action.error || edits.notice} />
			</footer>
		</section>
	);
}
