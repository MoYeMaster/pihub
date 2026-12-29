// Observe native Roam tool and run boundaries, including nested code-mode calls and interrupted runs.
import { type Context, contribute, defineFacet, reportError, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { conversationKey, type Location, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { chord, defineExtension, GenerationTask, hook, LiveDoc, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { DialogueTracking, type ToolEvent } from "./contract.ts";
import { app } from "./plugin.ts";

export default defineFacet((host) => {
	contribute(host, app.id("tracking"), (self) => {
		const harness = self.registry(SessionHarness);
		const calls = new Map<number, Extract<ToolEvent, { kind: "before" }>>();
		const runs = new Map<string, Map<string, Location>>();

		self.contribute(HarnessPlugins, [defineExtension({
			name: app.id("tracking"),
			hooks: [hook(ToolTask, {
				async beforeTool(call, api, parent) {
					const context = withAbortSignal(AbortSignal.timeout(6_000), parent);
					const args = call.arguments;
					const file = call.name === "write" || call.name === "edit" ? args.path
						: call.name === "bash" || call.name === "powershell" ? "" : undefined;
					// The hook sees the tool's JSON arguments, not its TypeScript parameters.
					if (typeof file !== "string" || calls.has(api.taskId)) return;
					try {
						const run = (await api.snapshot(LiveDoc, api.conversationId, context))?.run;
						if (run?.first === undefined) return;
						const open = harness.value;
						const at = await open?.location(conversationKey(api.conversationId), context);
						if (!open || !at) return;
						let absolute = "";
						if (call.name === "edit" || call.name === "write") {
							if (!file) return;
							const env = await open.env(at, context);
							const path = await env?.absolutePath(file, context);
							if (!path?.ok) return;
							absolute = path.value;
						}
						const first = await api.entry(run.first, context);
						const message = first?.model?.find((part) => part.role === "user");
						const content = message?.content;
						const title = (typeof content === "string" ? content : content && saidParts(content, first)
							.flatMap((part) => part.type === "text" ? [part.text] : []).join(" ") || "")
							.trim().replace(/\s+/g, " ").slice(0, 180);
						const event: ToolEvent = { kind: "before", conversation: api.conversationId,
							first: run.first, at, task: api.taskId, file: absolute, title };
						if (!await record(event, context)) return;
						calls.set(api.taskId, event);
						// Durable replaces the generation task between rounds; the first entry remains the run's anchor.
						const key = `${api.conversationId}:${run.first}`;
						let locations = runs.get(key);
						if (!locations) runs.set(key, locations = new Map());
						locations.set(`${at.machine}:${at.folder}`, at);
					} catch (error) {
						// A throwing beforeTool hook would block the coding tool itself.
						if (!parent.abortSignal?.aborted) reportError("Forge Git: capture tool baseline", error, parent);
					}
				},
				async afterTool(_call, result, api, context) {
					const before = calls.get(api.taskId);
					if (!before) return;
					calls.delete(api.taskId);
					const { conversation, first, at, task } = before;
					const blocked = result.diagnostics?.some((item) => item.code === "blocked" || item.code === "invalid_arguments" || item.code === "tool_unavailable") ?? false;
					await record({ kind: "after", conversation, first, at, task, blocked }, context);
				},
			}), hook(GenerationTask, {
				async onRunEnd(end, api, context) {
					if (end.first === undefined) return;
					const key = `${api.conversationId}:${end.first}`;
					const locations = runs.get(key);
					runs.delete(key);
					if (!locations) return;
					for (const [task, call] of calls) {
						if (call.conversation === api.conversationId && call.first === end.first) calls.delete(task);
					}
					for (const at of locations.values()) await record({ kind: "end", conversation: api.conversationId,
						first: end.first, at, last: end.last ?? end.first }, context);
				},
			})],
		})]);
	});
});

async function record(event: ToolEvent, context: Context): Promise<boolean> {
	try {
		const bounded = withAbortSignal(AbortSignal.timeout(event.kind === "end" ? 15_000 : 6_000), context);
		return await chord(async (ctx) => (await ctx.get(DialogueTracking, {})).record(event, ctx), bounded);
	} catch (error) {
		// Tracking is observational; a Git failure must not change the tool's outcome.
		if (!context.abortSignal?.aborted) reportError(`Forge Git: ${event.kind}`, error, context);
		return false;
	}
}
