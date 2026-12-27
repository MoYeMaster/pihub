import type { Node } from "./canvas.ts";
import type { Task } from "./contract.ts";

export async function legacy(file: File) {
	if (file.size > 16 * 1024 * 1024) throw Error("导入上限为 16 MiB");
	const items = JSON.parse(await file.text());
	if (!Array.isArray(items) || !items.length || items.length > 600)
		throw Error("请使用非空的 Forge JSON 数组，最多 600 项");
	const ids = new Set<string>();
	for (const item of items) {
		if (!item || typeof item.id !== "string" || !item.id || ids.has(item.id)) throw Error("旧数据缺少唯一 ID");
		ids.add(item.id);
	}
	return items;
}
export function boardRows(items: unknown[], tasks: Task[]) {
	const existing = new Set(tasks.map((t) => `${t.title.trim()}\0${t.stage}`));
	return items
		.map((value) => {
			const t = value as Task;
			if (typeof t.title !== "string" || !t.title.trim() || t.title.length > 160 || ![0, 1, 2].includes(t.stage))
				throw Error("任务标题或状态无效");
			return { title: t.title.trim(), stage: t.stage, priority: 0 };
		})
		.filter((t) => !existing.has(`${t.title}\0${t.stage}`));
}
export function nodesOf(items: Record<string, unknown>[], nodes: Node[]) {
	const existing = new Set(nodes.map((n) => n.id));
	return items
		.map((v) => {
			const { x, y, id, type } = v;
			if (
				typeof id !== "string" ||
				id.length > 57 ||
				typeof x !== "number" ||
				typeof y !== "number" ||
				![x, y].every((n) => Number.isFinite(n) && Math.abs(n) < 1000000)
			)
				throw Error("节点坐标或 ID 无效");
			const base = { id: `legacy-${id}`, x, y, revision: 1, machine: "", points: [], body: "" };
			if (type === "text" && typeof v.text === "string" && v.text.trim() && v.text.length <= 32768)
				return { ...base, kind: "文本" as const, body: v.text };
			if (type === "pen" && typeof v.points === "string") {
				const points = v.points
					.trim()
					.split(/[\s,]+/)
					.map(Number);
				if (
					points.length >= 4 &&
					points.length <= 6000 &&
					points.length % 2 === 0 &&
					points.every((n) => Number.isFinite(n) && Math.abs(n) <= 1000000)
				)
					return { ...base, kind: "笔画" as const, points };
			}
			if (
				type === "image" &&
				typeof v.src === "string" &&
				/^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(v.src)
			)
				return { ...base, kind: "图片" as const, body: v.src };
			throw Error("包含不兼容的图元，已取消导入，源文件保持原样");
		})
		.filter((n) => !existing.has(n.id));
}
