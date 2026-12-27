import { allow, callerKeyOf, constant, defineFacet, deny, invalid, type Ctx, type PiRoamPrincipal, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { callerOfPrincipal, givesTo, thingServer, Things } from "@earendil-works/pi-roam/v1/server";
import { reachMachine, MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { placeAccess, placeReachNow } from "@earendil-works/pi-roam/v1/server/files";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { Kind, ProjectGit, type Input } from "./contract.ts";
import { messages } from "./messages.ts";
import { execute } from "./operations.ts";

type Caller = ReturnType<typeof callerOfPrincipal>;
type At = { workspace: WorkspaceId; machine: MachineId; folder: string };
const busy = new Set<string>();

export default defineFacet((host) => {
	thingServer(host, Kind, {
		implement: ({ workspace, self, caller }) => {
			const keep = self.registry(MachineConnections);
			return {
				query: (input, ctx) => run(workspace, caller, keep.value, input, false, ctx),
				apply: (input, ctx) => run(workspace, caller, keep.value, input, true, ctx),
			};
		},
	});
	host.serve(ProjectGit, (at, principal, _access, self) => {
		const keep = self.registry(MachineConnections);
		const caller = callerOfPrincipal(principal);
		return {
			query: (input, ctx) => run(at.workspace, caller, keep.value, input, false, ctx, at),
			apply: (input, ctx) => run(at.workspace, caller, keep.value, input, true, ctx, at),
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

async function run(workspace: WorkspaceId, caller: Caller, connections: Parameters<typeof reachMachine>[1],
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
			return JSON.stringify({ ...await execute(host.env, root.value, input, write, ctx), writable });
		} finally {
			if (write) busy.delete(key);
		}
	} catch (e) {
		const msg = (e instanceof Error ? e.message : String(e)).slice(0, 700);
		throw invalid("args", msg, { message: messages.message("failed", msg) });
	}
}
