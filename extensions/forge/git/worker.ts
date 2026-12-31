// Observe native Roam tool and run boundaries, including nested code-mode calls and interrupted runs.
import { randomUUID } from "node:crypto";
import { type Context, contribute, defineFacet, reportError, withAbortSignal, withoutAbortSignal } from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey, inputAuthor, type Location, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { chord, defineExtension, GenerationTask, hook, LiveDoc, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { DialogueTracking, type ToolEvent } from "./contract.ts";
import { app } from "./plugin.ts";
import { shellTargets } from "./shell-targets.ts";
import { dependencyLock } from "./tracking.ts";

export default defineFacet((host) => {
	contribute(host, app.id("tracking"), (self) => {
		const harness = self.registry(SessionHarness);
		const worker = randomUUID();
		const calls = new Map<string, Extract<ToolEvent, { kind: "before" }>>();
		const runs = new Map<string, Map<string, Location>>();

		self.contribute(HarnessPlugins, [defineExtension({
			name: app.id("tracking"),
			hooks: [hook(ToolTask, {
				async beforeTool(call, api, parent) {
					const context = withAbortSignal(AbortSignal.timeout(6_000), parent);
					const taskKey = `${api.conversationId}:${api.taskId}`;
					const args = call.arguments;
					const delegation = call.name === "pi__subagents__tools__spawn" || call.name === "pi__subagents__tools__send";
					// Tool arguments are untrusted JSON. Never infer targets from the working tree.
					const files = (call.name === "write" || call.name === "edit") && typeof args.path === "string" && args.path && !dependencyLock(args.path)
						? [args.path] : (call.name === "bash" || call.name === "powershell") && typeof args.command === "string"
							? shellTargets(args.command) : [];
					if ((!files.length && !delegation) || calls.has(taskKey)) return;
					try {
						const run = (await api.snapshot(LiveDoc, api.conversationId, context))?.run;
						if (run?.first === undefined) return;
						const open = harness.value;
						const at = await open?.location(conversationKey(api.conversationId), context);
						if (!open || !at) return;
						const absolute: string[] = [];
						if (files.length) {
							const env = await open.env(at, context);
							for (const file of files) {
								const path = await env?.absolutePath(file, context);
								if (path?.ok) absolute.push(path.value);
							}
							if (!absolute.length) return;
						}
						const first = await api.entry(run.first, context);
						// An owned conversation stays a subagent when a person sends it a new task.
						// Its own view must remain direct even if that turn delegates again.
						const subagent = delegation && (await open.durable.commit((tx) => tx.conversation(api.conversationId), context))?.owner !== undefined;
						// The carrier submission was created by the sender's delegated tool, even if its run
						// has answered before this worker starts a child tool. Never infer a parent from the
						// currently active conversation or from a child's name.
						const author = inputAuthor(first);
						const source = author?.kind === "conversation" && first?.conversationId === api.conversationId
							? await open.durable.commit(async (tx) => {
								for (const input of run.inputs) {
									const submission = await tx.submission(input);
									if (submission?.type !== "input" || submission.entry !== run.first || !submission.notify) continue;
									const task = submission.notify.taskId;
									if (submission.requestId !== `subagent:${task}:1` && submission.requestId !== `subagent:${task}:2`) continue;
									// A later input may be a person's steer or a different sender's request. Its
									// resulting writes belong to this child, but cannot safely be charged to one sender.
									return { conversation: conversationId(author.conversation), task,
										...(run.inputs.length > 1 ? { mixed: true } : {}) };
								}
							}, context) : undefined;
						const message = first?.model?.find((part) => part.role === "user");
						const content = message?.content;
						const title = (typeof content === "string" ? content : content && saidParts(content, first)
							.flatMap((part) => part.type === "text" ? [part.text] : []).join(" ") || "")
							.trim().replace(/\s+/g, " ").slice(0, 180);
						const event: ToolEvent = { kind: "before", conversation: api.conversationId,
							first: run.first, worker, at, task: api.taskId, file: absolute[0] ?? "", others: absolute.slice(1), title,
							...(delegation ? { delegation: true } : {}), ...(subagent ? { subagent: true } : {}), ...(source ? { source } : {}) };
						if (!delegation) calls.set(taskKey, event);
						// Durable replaces the generation task between rounds; the first entry remains the run's anchor.
						const key = `${api.conversationId}:${run.first}`;
						let locations = runs.get(key);
						if (!locations) runs.set(key, locations = new Map());
						locations.set(`${at.machine}:${at.folder}`, at);
						await record(event, context);
					} catch (error) {
						// A throwing beforeTool hook would block the coding tool itself.
						if (!parent.abortSignal?.aborted) reportError("Forge Git: capture tool baseline", error, parent);
					}
				},
				async afterTool(_call, result, api, context) {
					const taskKey = `${api.conversationId}:${api.taskId}`;
					const before = calls.get(taskKey);
					if (!before) return;
					calls.delete(taskKey);
					const { conversation, first, at, task } = before;
					const blocked = result.diagnostics?.some((item) => item.code === "blocked" || item.code === "invalid_arguments" || item.code === "tool_unavailable") ?? false;
					await record({ kind: "after", conversation, first, worker, at, task, blocked }, context);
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
						first: end.first, worker, at, last: end.last ?? end.first,
						interrupted: end.kind === "unanswered" || end.cut !== undefined }, context);
				},
			})],
		})]);
	});
});

async function record(event: ToolEvent, context: Context): Promise<boolean> {
	try {
		const deadline = AbortSignal.timeout(event.kind === "end" ? 15_000 : 6_000);
		// A cancelled tool or run still has to close its tracking window.
		const bounded = withAbortSignal(deadline, event.kind === "before" ? context : withoutAbortSignal(context));
		return await chord(async (ctx) => (await ctx.get(DialogueTracking, {})).record(event, ctx), bounded);
	} catch (error) {
		// Tracking is observational; a Git failure must not change the tool's outcome.
		if (!context.abortSignal?.aborted) reportError(`Forge Git: ${event.kind}`, error, context);
		return false;
	}
}
