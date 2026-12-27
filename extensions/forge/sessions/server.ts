import { type Ctx, callerKeyOf, defineFacet, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { OwnerAccess, ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { Kind } from "./contract.ts";
import { inventory } from "./storage.ts";
export default defineFacet((host) =>
	thingServer(host, Kind, {
		implement: ({ workspace, caller, self }) => {
			const runtime = self.registry(ServerRuntime);
			async function scan(operation: "scan" | "prune", ctx: Ctx<PiRoamPrincipal>) {
				if (
					caller.kind !== "person" ||
					!(await ctx.get(OwnerAccess, { callerKey: callerKeyOf(caller) })).owner.value
				)
					throw Error("仅限实例所有者");
				return JSON.stringify(await inventory(runtime.value.dataDir, runtime.value.cacheDir, operation));
			}
			return {
				scope: async () => workspace,
				disk: (_, ctx) => scan("scan", ctx),
				clean: (_, ctx) => scan("prune", ctx),
			};
		},
	}),
);
