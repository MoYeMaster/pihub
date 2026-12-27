import { defineFacet, invalid } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveCanvas } from "./canvas-server.ts";
import { Board, BoardKind, type Task } from "./contract.ts";
import { messages } from "./messages.ts";
import { projectPlugin } from "./plugin.ts";

const Data = projectPlugin.thingValue(BoardKind, "tasks", {
	version: 2,
	migrate: (old) => old as { next: number; tasks: Task[] },
	schema: Board,
	empty: { next: 1, tasks: [] },
});
function validateLinks(task: Partial<Task>) {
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
					data.update(({ tasks, next }) => {
						validateLinks(fields);
						if (tasks.length >= 500) throw invalid("args", "Board full", { message: messages.message("full") });
						return {
							next: next + 1,
							tasks: [...tasks, { ...fields, title: checkTitle(fields.title), id: next, revision: 1 }],
						};
					}, ctx),
				change: (task, ctx) =>
					data.update(({ tasks, next }) => {
						current(tasks, task);
						validateLinks(task);
						return {
							next,
							tasks: tasks.map((t) =>
								t.id === task.id
									? { ...t, ...task, title: checkTitle(task.title), revision: t.revision + 1 }
									: t,
							),
						};
					}, ctx),
				remove: (key, ctx) =>
					data.update(({ tasks, next }) => {
						current(tasks, key);
						return { next, tasks: tasks.filter((t) => t.id !== key.id) };
					}, ctx),
			};
		},
	});
});
