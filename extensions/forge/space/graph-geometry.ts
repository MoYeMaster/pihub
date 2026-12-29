// Coordinate transforms and layout for the resource graph.
import type { Node } from "./canvas.ts";

export type Point = { x: number; y: number };
export type Camera = Point & { zoom: number };
export type Box = Point & { w: number; h: number };
export const origin: Camera = { x: 0, y: 0, zoom: 1 };
export const grid = 24;

export function size(node: Pick<Node, "kind" | "w" | "h">): Pick<Box, "w" | "h"> {
	return { w: node.w ?? 288, h: node.h ?? (node.kind === "文本" || node.kind === "便签" ? 168 : 228) };
}

export function toWorld(point: Point, camera: Camera): Point {
	return { x: (point.x - camera.x) / camera.zoom, y: (point.y - camera.y) / camera.zoom };
}

export function zoomAt(camera: Camera, point: Point, factor: number): Camera {
	const zoom = Math.max(0.15, Math.min(2.5, camera.zoom * factor));
	const world = toWorld(point, camera);
	return { x: point.x - world.x * zoom, y: point.y - world.y * zoom, zoom };
}

export function bounds(boxes: readonly Box[]): Box | undefined {
	if (!boxes.length) return undefined;
	const x = Math.min(...boxes.map((box) => box.x));
	const y = Math.min(...boxes.map((box) => box.y));
	return {
		x,
		y,
		w: Math.max(...boxes.map((box) => box.x + box.w)) - x,
		h: Math.max(...boxes.map((box) => box.y + box.h)) - y,
	};
}

export function fit(box: Box | undefined, w: number, h: number): Camera {
	if (!box) return origin;
	const zoom = Math.max(0.15, Math.min(1, (w - 96) / box.w, (h - 96) / box.h));
	return { x: (w - box.w * zoom) / 2 - box.x * zoom, y: (h - box.h * zoom) / 2 - box.y * zoom, zoom };
}

export function rectangle(a: Point, b: Point): Box {
	return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

export function overlaps(a: Box, b: Box): boolean {
	return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
}

export function curve(from: Point, to: Point): string {
	const bend = Math.max(56, Math.abs(to.x - from.x) / 2);
	return `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`;
}
