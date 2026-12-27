import { defineFacet, invalid, callerKeyOf, type Ctx, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { thingServer, Things, OwnerAccess, OneThing, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { machineAccess, machineAnswer, MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { Kind, type Input } from "./contract.ts";
import { messages } from "./messages.ts";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { execute } from "./operations.ts";

const busy = new Set<string>();
export default defineFacet((host) =>
	thingServer(host, Kind, {
		implement: ({ workspace, self, caller }) => {
			const runtime = self.registry(ServerRuntime);
			const keep = self.registry(MachineConnections);
			async function run(input: Input, write: boolean, ctx: Ctx<PiRoamPrincipal>) {
				try {
					if (caller.kind !== "person") throw Error("仅限用户操作");
					const { location } = await nearestDefaults(workspace, ctx);
				const device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
				const machine = location?.kind === "folder" ? location.location.machine
					: location?.kind === "scratch" ? location.machine : device as MachineId | null;
				if (!machine) throw Error("当前工作区没有可用的机器");
					const things = await ctx.get(Things, {});
					const answer = await machineAnswer(things, workspace, machine, caller, ctx);
					if (machineAccess(caller, answer) !== "use") throw Error("需要 Machine Use 权限");
					const host = await reachMachine(things, keep.value, workspace, machine, ctx);
					if (!host) throw Error("机器当前不可用");
				const root = await host.env.canonicalPath(location?.kind === "folder" ? location.location.folder : host.home, ctx);
					if (!root.ok) throw Error("无法打开项目目录");
					const key = JSON.stringify([machine, root.value, caller.person]);
				const local = device === machine;
					const owner = (await ctx.get(OwnerAccess, { callerKey: callerKeyOf(caller) })).owner.value;
					const workers = !write && input.op === "processes" && local && owner
						? (await runtime.value.runner(ctx))?.pids() ?? []
						: [];
					const scope = "forge.runtime:" + [await things.pi({}, ctx), workspace, caller.person].join(":");
					if (write && busy.has(key)) throw Error("操作尚未完成");
					if (write) busy.add(key);
					try {
						return JSON.stringify(
							await execute(host, root.value, input, write, ctx, scope, local, owner, workers),
						);
					} finally {
						if (write) busy.delete(key);
					}
				} catch (e) {
					const msg = (e instanceof Error ? e.message : String(e)).slice(0, 700);
					throw invalid("args", msg, { message: messages.message("failed", msg) });
				}
			}
			return { query: (input, ctx) => run(input, false, ctx), apply: (input, ctx) => run(input, true, ctx) };
		},
	}),
);
