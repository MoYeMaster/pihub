// Compact data previews for resources with no registered Roam viewer.
import { useMemo, useState } from "react";

export function TablePreview({ text, separator }: { text: string; separator: string }) {
	const rows = useMemo(() => {
		const rows: string[][] = [];
		let row: string[] = [],
			cell = "",
			quoted = false;
		for (let i = 0; i <= text.length && rows.length < 80; i++) {
			const char = text[i] ?? "\n";
			if (char === '"') {
				if (quoted && text[i + 1] === '"') {
					cell += char;
					i++;
				} else quoted = !quoted;
			} else if (quoted || (char !== separator && char !== "\n")) cell += char;
			else {
				if (row.length < 24) row.push(cell.replace(/\r$/, ""));
				cell = "";
				if (char === "\n") {
					rows.push(row);
					row = [];
				}
			}
		}
		return rows;
	}, [text, separator]);
	return (
		<table>
			<tbody>
				{rows.map((row, i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: cells are static coordinates from the source file.
					<tr key={i}>
						{row.map((cell, j) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: cells are static coordinates from the source file.
							<td key={j}>{cell}</td>
						))}
					</tr>
				))}
			</tbody>
		</table>
	);
}

export function ObjPreview({ text }: { text: string }) {
	const [angle, rotate] = useState(0.5);
	const mesh = useMemo(() => {
		const vertices: { x: number; y: number; z: number }[] = [];
		const faces: number[][] = [];
		for (const line of text.split("\n")) {
			const [kind, ...data] = line.trim().split(/\s+/);
			if (kind === "v" && data.length >= 3) {
				const [x, y, z] = data.slice(0, 3).map(Number);
				vertices.push({ x, y, z });
			} else if (kind === "f" && data.length >= 3 && faces.length < 1800) {
				faces.push(
					data.slice(0, 32).map((part) => {
						const n = Number(part.split("/")[0]);
						return n < 0 ? vertices.length + n : n - 1;
					}),
				);
			}
		}
		const radius = vertices.reduce(
			(max, { x, y, z }) => (Number.isFinite(x + y + z) ? Math.max(max, Math.hypot(x, y, z)) : max),
			0.01,
		);
		return { vertices, faces, radius };
	}, [text]);
	const projected = mesh.vertices.map(({ x, y, z }) => {
		const scale = 62 / mesh.radius;
		return `${80 + (x * Math.cos(angle) + z * Math.sin(angle)) * scale},${80 - y * scale}`;
	});
	if (!mesh.faces.length) return <small>未识别到 OBJ 网格</small>;
	return (
		<>
			<svg
				height="140"
				viewBox="0 0 160 160"
				fill="none"
				stroke="currentColor"
				strokeWidth="0.65"
				aria-label="OBJ 模型线框"
			>
				<title>OBJ 模型线框</title>
				{mesh.faces.map(
					(face, i) =>
						face.every((v) => projected[v] && !/NaN|Infinity/.test(projected[v])) && (
							// biome-ignore lint/suspicious/noArrayIndexKey: mesh faces are in immutable source order.
							<polygon key={i} points={face.map((v) => projected[v]).join(" ")} />
						),
				)}
			</svg>
			<input
				type="range"
				aria-label="旋转模型"
				min={0}
				max={6.28}
				step={0.02}
				value={angle}
				onChange={(e) => rotate(Number(e.target.value))}
			/>
		</>
	);
}
