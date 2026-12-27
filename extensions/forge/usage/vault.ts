// Compatibility adapter for Pi Roam 1.12's provider store. Secrets is public, but no public provider reader exposes the token or OAuth credential this query needs.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Context, Reference, ThingId } from "@earendil-works/pi-roam/v1";
import { type Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";

const PROVIDERS = "pi.providers.model-providers:pi.providers.model-providers";

type Selection = { kind: "provider"; id: ThingId } | { kind: "legacy-kind"; providerType: string };
type ProviderRow = { provider: ThingId; providerType: string; token: string; holder: string; keyFrom: string };
export type StoredCredential = ProviderRow & { credential: Record<string, unknown> };

/** Resolves exactly one row before looking up its secret. A legacy kind request must not guess between accounts. */
export function providerRow(dataDir: string | undefined, selection: Selection): ProviderRow | undefined {
	if (!dataDir) return undefined;
	try {
		using db = new DatabaseSync(join(dataDir, "server", "store.sqlite"), { readOnly: true });
		const column = selection.kind === "provider" ? "provider" : "providerType";
		const key = selection.kind === "provider" ? selection.id : selection.providerType;
		const rows = db
			.prepare(
				`select provider, providerType, token, holder, keyFrom from "${PROVIDERS}" where ${column} = ? limit 2`,
			)
			.all(key) as ProviderRow[];
		return rows.length === 1 && rows[0].keyFrom === "secret" && rows[0].token ? rows[0] : undefined;
	} catch {
		return undefined;
	}
}

/** Reads the exact provider thing's secret; configuration values and commands are never resolved here. */
export async function readCredential(
	secrets: Reference<typeof Secrets>,
	row: ProviderRow,
	ctx: Context,
): Promise<StoredCredential | undefined> {
	try {
		return await withSecret(
			secrets,
			{ thing: row.provider, token: row.token },
			(bytes) => {
				const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
				return value && typeof value === "object" && !Array.isArray(value)
					? { ...row, credential: value as Record<string, unknown> }
					: undefined;
			},
			ctx,
		);
	} catch {
		return undefined;
	}
}

/** Replaces the original token's bytes only while the same row still selects it and Roam holds no refresh lease. */
export async function saveCredential(
	dataDir: string | undefined,
	secrets: Reference<typeof Secrets>,
	stored: StoredCredential,
	credential: Record<string, unknown>,
	ctx: Context,
): Promise<boolean> {
	const row = providerRow(dataDir, { kind: "provider", id: stored.provider });
	if (!row || row.token !== stored.token || row.holder) return false;
	const value = Buffer.from(JSON.stringify(credential), "utf8");
	try {
		await secrets.replace({ thing: row.provider, token: row.token, value }, ctx);
		return true;
	} catch {
		return false;
	} finally {
		value.fill(0);
	}
}
