import { defineFacet, invalid, type Ctx, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { thingServer, Things } from "@earendil-works/pi-roam/v1/server";
import { machineAccess, machineAnswer, MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { Kind, type Input } from "./contract.ts";
import { messages } from "./messages.ts";
import { execute } from "./operations.ts";
import { serveProjectFileWrites } from "./project-files.server.ts";

const busy = new Set<string>();
export default defineFacet((host) => {
	serveProjectFileWrites(host);
	thingServer(host, Kind, {
		implement: ({ workspace, self, caller }) => {
			const keep = self.registry(MachineConnections);
			async function run(input: Input, write: boolean, ctx: Ctx<PiRoamPrincipal>) {
				try {
					if (caller.kind !== "person") throw Error("仅限用户操作");
					const { location } = await nearestDefaults(workspace, ctx);
					if (location?.kind !== "folder") throw Error("请在指定了文件夹的项目下创建此条目");
					const { machine, folder } = location.location;
					const things = await ctx.get(Things, {});
					const answer = await machineAnswer(things, workspace, machine, caller, ctx);
					if (machineAccess(caller, answer) !== "use") throw Error("需要 Machine Use 权限");
					const host = await reachMachine(things, keep.value, workspace, machine, ctx);
					if (!host) throw Error("机器当前不可用");
					const root = await host.env.canonicalPath(folder, ctx);
					if (!root.ok) throw Error("无法打开项目目录");
					const key = JSON.stringify([machine, root.value]);
					if (write && busy.has(key)) throw Error("操作尚未完成");
					if (write) busy.add(key);
					try {
						return JSON.stringify(await execute(host.env, root.value, input, write, ctx));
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
	});
});
