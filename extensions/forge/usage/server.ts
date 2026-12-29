import { type Context, defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { StoredProviderAuthorization } from "@earendil-works/pi-roam/v1/server/providers";
import { UsageQuota, UsageStats } from "./contract.ts";
import { vendorQuota } from "./online.ts";
import { scanUsage } from "./stats.ts";
import { providerRow } from "./vault.ts";

export default defineFacet((host) => {
	// The two UI entry points share quota requests, for the same provider.
	const pending = new Map<ProviderId, Promise<string>>();
	host.serve(
		UsageQuota,
		(_params, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const authorization = self.get(StoredProviderAuthorization, {});
			async function check(selection: Parameters<typeof providerRow>[1], ctx: Context) {
				ctx.abortSignal?.throwIfAborted();
				const dataDir = runtime.value.dataDir;
				const row = providerRow(dataDir, selection);
				if (!row) return JSON.stringify({ error: "未找到唯一的已登录供应商，请按供应商条目查询" });
				const running = pending.get(row.provider);
				if (running) return running;
				const job = vendorQuota(row.providerType, () => authorization.resolve(row, ctx)).then((answer) => JSON.stringify(answer));
				pending.set(row.provider, job);
				try {
					return await job;
				} finally {
					pending.delete(row.provider);
				}
			}
			return {
				check: async ({ kind }, ctx) =>
					kind.startsWith("pi.providers.")
						? check({ kind: "legacy-kind", providerType: kind.slice("pi.providers.".length) }, ctx)
						: JSON.stringify({ error: "该供应商暂不支持自动查询额度" }),
				// The request is a schema-checked string; the provider table verifies that it names a provider.
				checkProvider: ({ provider }, ctx) => check({ kind: "provider", id: provider as ProviderId }, ctx),
			};
		},
		{ admit: admitOwner },
	);
	host.serve(
		UsageStats,
		(_params, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				scan: async (_args, ctx) => {
					ctx.abortSignal?.throwIfAborted();
					return JSON.stringify(scanUsage(runtime.value.dataDir));
				},
			};
		},
		{ admit: admitOwner },
	);
});
