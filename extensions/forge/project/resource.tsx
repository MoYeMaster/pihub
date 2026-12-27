import { Markdown } from "@earendil-works/elanor-markdown/react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { ErrorLine, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import type { Node } from "./canvas.ts";
import { csvRows } from "./csv.ts";

export function Resource({ node, workspace }: { node: Node; workspace: WorkspaceId }) {
	const hold = useHeld(Files, { workspace, machine: node.machine as MachineId }, [] as const);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const files = held?.plain;
	const { overlap, error, pending } = useAction(held);
	const [url, link] = useState(""),
		[text, source] = useState<string>(),
		[failed, fail] = useState(false);
	const [attempt, reload] = useState(0);
	const path = node.body;
	const media = ["视频", "图片", "音频"].includes(node.kind);
	const readable = !media && /\.(csv|tsv|txt|md|markdown|obj|json|log|rst|xml|js|py|ts)$/i.test(path);
	// biome-ignore lint/correctness/useExhaustiveDependencies: an explicit refresh repeats the same request.
	useEffect(() => {
		link("");
		source(undefined);
		fail(false);
		if (!files) return;
		let current = true;
		void (async () => {
			if (readable) {
				const r = await overlap((ctx) => files.read({ path }, ctx));
				if (!current) return;
				if (r.kind === "done" && r.value.kind === "text") source(r.value.text);
			}
			const r = await overlap((ctx) => files.download({ path, lasts: "hour" }, ctx));
			if (current && r.kind === "done") link(r.value.url);
		})();
		return () => {
			current = false;
		};
	}, [files, path, readable, overlap, attempt]);
	if (!held) return <small>等待文件访问权限</small>;
	return (
		<>
			<ErrorLine text={error} />
			{url &&
				!failed &&
				(node.kind === "图片" ? (
					<img alt={path} src={url} onError={() => fail(true)} />
				) : node.kind === "视频" ? (
					// biome-ignore lint/a11y/useMediaCaption: the selected file can be arbitrary media with no supplied caption track.
					<video controls preload="metadata" src={url} onError={() => fail(true)} />
				) : node.kind === "音频" ? (
					// biome-ignore lint/a11y/useMediaCaption: the selected file can be arbitrary media with no supplied caption track.
					<audio controls preload="metadata" src={url} onError={() => fail(true)} />
				) : null)}
			{text !== undefined &&
				(node.kind === "表格" ? (
					<table>
						<tbody>
							{csvRows(/\.tsv$/i.test(path) ? text.replaceAll("\t", ",") : text)
								.slice(0, 100)
								.map((row, i) => (
									// biome-ignore lint/suspicious/noArrayIndexKey: rows are stateless source coordinates, not editable items.
									<tr key={i}>
										{row.slice(0, 30).map((v, j) => (
											// biome-ignore lint/suspicious/noArrayIndexKey: cells are stateless source coordinates.
											<td key={j}>{v}</td>
										))}
									</tr>
								))}
						</tbody>
					</table>
				) : node.kind === "3D" && /\.obj$/i.test(path) ? (
					<Mesh text={text} />
				) : (
					<Markdown text={text} />
				))}
			{failed && <p>无法预览，请刷新资源或下载查看。</p>}
			{!media && text === undefined && url && <small>当前格式或大小仅支持下载</small>}
			<footer>
				{url && (
					<a download href={url}>
						下载源文件
					</a>
				)}{" "}
				<button type="button" disabled={pending} onClick={() => reload((n) => n + 1)}>
					刷新资源
				</button>
			</footer>
		</>
	);
}
function Mesh({ text }: { text: string }) {
	const ref = useRef<HTMLCanvasElement>(null);
	const [angle, rotate] = useState(0.45);
	const [empty, mark] = useState(false);
	useEffect(() => {
		const g = ref.current?.getContext("2d");
		if (!g) return;
		const vertices: number[][] = [],
			faces: number[][] = [];
		for (const line of text.split("\n")) {
			const [kind, ...parts] = line.trim().split(/\s+/);
			if (kind === "v") vertices.push(parts.slice(0, 3).map(Number));
			if (kind === "f")
				faces.push(
					parts.map((item) => {
						const i = Number(item.split("/")[0]);
						return i < 0 ? vertices.length + i : i - 1;
					}),
				);
		}
		const radius = vertices.reduce((r, v) => Math.max(r, Math.hypot(...v)), 0.0001);
		mark(!faces.length);
		g.clearRect(0, 0, 560, 400);
		g.strokeStyle = "#528cde";
		for (const face of faces.slice(0, 16000)) {
			g.beginPath();
			for (const i of face) {
				if (!vertices[i]) continue;
				const [x, y, z] = vertices[i];
				g.lineTo(280 + (180 * (x * Math.cos(angle) - z * Math.sin(angle))) / radius, 200 - (180 * y) / radius);
			}
			g.closePath();
			g.stroke();
		}
	}, [angle, text]);
	return empty ? (
		<small>未找到 OBJ 网格</small>
	) : (
		<>
			<canvas ref={ref} width={560} height={400} />
			<input
				aria-label="旋转模型"
				type="range"
				min={0}
				max={6.28}
				step={0.01}
				value={angle}
				onChange={(e) => rotate(+e.target.value)}
			/>
		</>
	);
}
