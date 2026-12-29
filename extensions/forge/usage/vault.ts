// Read-only lookup of provider identities. Roam resolves the credential.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ProviderId, ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";

const PROVIDERS = "pi.providers.model-providers:pi.providers.model-providers";

type Selection = { kind: "provider"; id: ProviderId } | { kind: "legacy-kind"; providerType: string };
type ProviderRow = { provider: ProviderId; providerType: ProviderTypeId };
type LookupRow = ProviderRow & { stored: number };

/** Resolves exactly one row before looking up its secret. A legacy kind request must not guess between accounts. */
export function providerRow(dataDir: string | undefined, selection: Selection): ProviderRow | undefined {
	if (!dataDir) return undefined;
	try {
		using db = new DatabaseSync(join(dataDir, "server", "store.sqlite"), { readOnly: true });
		const column = selection.kind === "provider" ? "provider" : "providerType";
		const key = selection.kind === "provider" ? selection.id : selection.providerType;
		const rows = db
			.prepare(
				`select provider, providerType, keyFrom = 'secret' and token != '' as stored from "${PROVIDERS}" where ${column} = ? limit 2`,
			)
			.all(key) as LookupRow[];
		if (rows.length !== 1 || !rows[0].stored) return undefined;
		const { provider, providerType } = rows[0];
		return { provider, providerType };
	} catch {
		return undefined;
	}
}
