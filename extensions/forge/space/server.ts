import { defineFacet, invalid } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveCanvas } from "./canvas-server.ts";
import { Board, BoardKind, defaultColumns, type Task } from "./contract.ts";
import { messages } from "./messages.ts";
import { spacePlugin } from "./plugin.ts";

const Data = spacePlugin.thingValue(BoardKind, "tasks", {
	version: 1,
	schema: Board,
	empty: { next: 1, tasks: [] },
});
function validateTask(task: Omit<Task, "id" | "revision">, columns: readonly string[]) {
	if (task.stage >= columns.length) throw invalid("args", "Unknown column");
	if (
		task.due &&
		(!/^\d{4}-\d{2}-\d{2}$/.test(task.due) ||
			!Number.isFinite(Date.parse(task.due)) ||
			new Date(task.due).toISOString().slice(0, 10) !== task.due)
	) {
		throw invalid("args", "Invalid due date");
	}
	for (const path of [task.session, task.canvas]) {
		if (path && !/^\/(?:at\/)?w\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\/?$/i.test(path))
			throw invalid("args", "Invalid Roam link");
	}
}
function checkTitle(title: string) {
	if (!title.trim()) throw invalid("args", "Empty title", { message: messages.message("blank") });
	return title.trim();
}
function current(tasks: readonly Task[], key: Pick<Task, "id" | "revision">) {
	if (!tasks.some((t) => t.id === key.id && t.revision === key.revision))
		throw invalid("args", "Stale task", { message: messages.message("stale") });
}
export default defineFacet((host) => {
	serveCanvas(host);
	thingServer(host, BoardKind, {
		values: [Data],
		implement: ({ thing, self }) => {
			const data = Data.at(self, thing);
			return {
				board: () => data.value,
				list: async () => data.value.value,
				add: (fields, ctx) =>
					data.update((board) => {
						const { tasks, next } = board;
						validateTask(fields, board.columns ?? defaultColumns);
						if (tasks.length >= 500) throw invalid("args", "Board full", { message: messages.message("full") });
						return {
							...board,
							next: next + 1,
							tasks: [...tasks, { ...fields, title: checkTitle(fields.title), id: next, revision: 1 }],
						};
					}, ctx),
				change: (task, ctx) =>
					data.update((board) => {
						const { tasks } = board;
						current(tasks, task);
						validateTask(task, board.columns ?? defaultColumns);
						return {
							...board,
							tasks: tasks.map((t) =>
								t.id === task.id
									? { ...t, ...task, title: checkTitle(task.title), revision: t.revision + 1 }
									: t,
							),
						};
					}, ctx),
				remove: (key, ctx) =>
					data.update((board) => {
						current(board.tasks, key);
						return { ...board, tasks: board.tasks.filter((t) => t.id !== key.id) };
					}, ctx),
				move: ({ id, revision, stage, before }, ctx) =>
					data.update((board) => {
						const task = board.tasks.find((t) => t.id === id && t.revision === revision);
						if (!task) throw invalid("args", "Stale task", { message: messages.message("stale") });
						if (stage >= (board.columns ?? defaultColumns).length) throw invalid("args", "Unknown column");
						if (before === id && stage === task.stage) return board;
						const tasks = board.tasks.filter((t) => t.id !== id);
						const index =
							before === undefined ? tasks.length : tasks.findIndex((t) => t.id === before && t.stage === stage);
						if (index < 0) throw invalid("args", "Drop target moved");
						tasks.splice(index, 0, { ...task, stage, revision: revision + 1 });
						return { ...board, tasks };
					}, ctx),
				columns: ({ previous, columns }, ctx) =>
					data.update((board) => {
						const existing = board.columns ?? defaultColumns;
						if (existing.length !== previous.length || existing.some((name, i) => name !== previous[i])) {
							throw invalid("args", "Columns changed; reopen the editor");
						}
						const names = columns.map((name) => name.trim());
						if (
							names.some((name) => !name) ||
							new Set(names).size !== names.length ||
							board.tasks.some((t) => t.stage >= names.length)
						) {
							throw invalid("args", "Columns must have unique names. Move tasks out before removing a column.");
						}
						return { ...board, columns: names };
					}, ctx),
			};
		},
	});
});
