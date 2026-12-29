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
