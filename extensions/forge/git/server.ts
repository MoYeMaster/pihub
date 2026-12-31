import { allow, callerKeyOf, constant, defineFacet, deny, invalid, Locate, NOT_ASKED, pathBelow, type Ctx, type PiRoamPrincipal, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { callerOfPrincipal, givesTo, ServerRuntime, thingServer, Things } from "@earendil-works/pi-roam/v1/server";
import { reachMachine, MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { placeAccess, placeReachNow } from "@earendil-works/pi-roam/v1/server/files";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { DialogueTracking, DialogueUpdates, Kind, ProjectGit, type Input, type ToolEvent } from "./contract.ts";
import { messages } from "./messages.ts";
import { execute } from "./operations.ts";

type Caller = ReturnType<typeof callerOfPrincipal>;
type At = { workspace: WorkspaceId; machine: MachineId; folder: string };
const busy = new Set<string>();

export default defineFacet((host) => {
	thingServer(host, Kind, {
		implement: ({ workspace, self, caller }) => {
			const keep = self.registry(MachineConnections);
			const { dataDir } = self.registry(ServerRuntime).value;
			return {
				query: (input, ctx) => run(workspace, caller, keep.value, dataDir, input, false, ctx),
				apply: (input, ctx) => run(workspace, caller, keep.value, dataDir, input, true, ctx),
			};
		},
	});
	host.serve(DialogueUpdates, (_params, self) => {
		const changed = self.events<boolean>();
		return { changed, publish: async (value) => { changed.emit(value); return null; } };
	});
	host.serve(DialogueTracking, (_params, principal, _access, self) => {
		const keep = self.registry(MachineConnections);
		const { dataDir } = self.registry(ServerRuntime).value;
		return {
			record: async (event, ctx) => principal.kind === "worker" ? track(principal.session, callerOfPrincipal(principal), keep.value, dataDir, event, ctx) : false,
		};
	}, { admit: (_params, principal) => constant(principal.kind === "worker" ? allow({}) : deny("仅限会话 Worker")) });
	host.serve(ProjectGit, (at, principal, _access, self) => {
		const keep = self.registry(MachineConnections);
		const { dataDir } = self.registry(ServerRuntime).value;
		const caller = callerOfPrincipal(principal);
		const updates = self.get(DialogueUpdates, { workspace: at.workspace });
		return {
			changed: updates.changed,
			query: (input, ctx) => run(at.workspace, caller, keep.value, dataDir, input, false, ctx, at),
			apply: (input, ctx) => run(at.workspace, caller, keep.value, dataDir, input, true, ctx, at),
		};
	}, {
		admit: (at, principal, self) => {
			const caller = callerOfPrincipal(principal);
			if (caller.kind !== "person") return constant(deny("仅限用户操作"));
			return self.derive([givesTo(self, at.workspace, caller), placeAccess(at, caller, self)], ([given, access]) =>
				Object.hasOwn(given, at.workspace) && access.kind === "use"
					? allow({}) : deny("需要项目访问和机器使用权限"));
		},
	});
});

async function track(session: SessionId, caller: Caller, connections: Parameters<typeof reachMachine>[1], dataDir: string, event: ToolEvent, ctx: Ctx<PiRoamPrincipal>) {
	const workspace = await trackingWorkspace(session, ctx);
	if (!workspace) return false;
	// Workers are present in their session, not the parent project. Read its inherited defaults here.
	const { location } = await nearestDefaults(session, ctx);
	if (location?.kind !== "folder" || location.location.machine !== event.at.machine) return false;
	const { machine, folder } = location.location;
	const things = await ctx.get(Things, {});
	if ((await placeReachNow(things, { workspace: session, machine }, caller, ctx)).kind !== "use") return false;
	const host = await reachMachine(things, connections, session, machine, ctx);
	if (!host) return false;
	const root = await host.env.canonicalPath(folder, ctx);
	if (!root.ok) return false;
	const files: string[] = [];
	if (event.kind === "before") {
		if (event.file) {
			for (const name of [event.file, ...(event.others ?? [])]) {
				const real = await host.env.canonicalPath(name, ctx);
				const file = pathBelow(root.value, real.ok ? real.value : name)?.join("/");
				if (file) files.push(file);
			}
			if (!files.length) return false;
		} else {
			const cwd = await host.env.canonicalPath(event.at.folder, ctx);
			if (!cwd.ok || !pathBelow(root.value, cwd.value)) return false;
		}
	}
	const key = `${session}:${event.conversation}:${event.first}`;
	const input = { op: "", path: key, text: "", version: "" };
	// The tracking dispatch returns before handling any of the ordinary Git operations.
	const result = await execute(host.env, root.value, input, true, ctx, { dataDir, machine, tracking: { event, file: files[0] ?? "", others: files.slice(1) } }) as { tracked: boolean; changed?: boolean };
	if (result.changed) await (await ctx.get(DialogueUpdates, { workspace })).publish(true, ctx);
	return result.tracked;
}

async function trackingWorkspace(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const locate = await ctx.get(Locate, { ...NOT_ASKED, workspace: session });
	const watch = await locate.located.watch(ctx);
	try {
		const located = watch.value;
		if (located.kind === "ready") return located.path.findLast((row) => row.kind === Project.name)?.workspace ?? session;
	} finally { await watch.stop(); }
}

async function run(workspace: WorkspaceId, caller: Caller, connections: Parameters<typeof reachMachine>[1], dataDir: string,
	input: Input, write: boolean, ctx: Ctx<PiRoamPrincipal>, at?: At) {
	try {
		if (caller.kind !== "person") throw Error("仅限用户操作");
		const things = await ctx.get(Things, {});
		let writable = true;
		if (at) {
			const answer = await things.answerOf({ workspace, thing: workspace, callerKey: callerKeyOf(caller) }, ctx);
			if (!answer?.ticks.includes("present")) throw Error("需要项目访问权限");
			// The workspace Rename tick is granted to Editors and above.
			writable = answer.ticks.includes("rename");
			if (write && !writable) throw Error("需要项目 Editor 权限");
		}
		const { location } = await nearestDefaults(workspace, ctx);
		if (location?.kind !== "folder") throw Error("请先为项目指定文件夹");
		const { machine, folder } = location.location;
		if (at && (at.machine !== machine || at.folder !== folder)) throw Error("项目目录已更改，请重试");
		const access = await placeReachNow(things, { workspace, machine }, caller, ctx);
		if (access.kind !== "use") throw Error("需要 Machine Use 权限");
		const host = await reachMachine(things, connections, workspace, machine, ctx);
		if (!host) throw Error("机器当前不可用");
		const root = await host.env.canonicalPath(folder, ctx);
		if (!root.ok) throw Error("无法打开项目目录");
		const key = JSON.stringify([machine, root.value]);
		if (write && busy.has(key)) throw Error("操作尚未完成");
		if (write) busy.add(key);
		try {
			const sessions = new Map<string, Promise<boolean>>();
			const projectOnly = input.op === "dialogue-conversations" || (input.op === "dialogue-list" && input.text === "uncommitted");
			const canSeeDialogue = (key: string) => {
				const at = key.indexOf(":");
				if (at < 1) return Promise.resolve(false);
				// Stored keys start with the session's workspace id. Git rights do not grant access to its transcript.
				const session = key.slice(0, at) as SessionId;
				let visible = sessions.get(session);
				if (!visible) {
					visible = things.answerOf({ workspace: session, thing: session, callerKey: callerKeyOf(caller) }, ctx)
						.then(async (answer) => {
							if (!answer?.ticks.includes("present")) return false;
							return !projectOnly || await trackingWorkspace(session, ctx) === workspace;
						});
					sessions.set(session, visible);
				}
				return visible;
			};
			return JSON.stringify({ ...await execute(host.env, root.value, input, write, ctx, { dataDir, machine, canSeeDialogue }), writable });
		} finally {
			if (write) busy.delete(key);
		}
	} catch (e) {
		const msg = (e instanceof Error ? e.message : String(e)).slice(0, 700);
		throw invalid("args", msg, { message: messages.message("failed", msg) });
	}
}
