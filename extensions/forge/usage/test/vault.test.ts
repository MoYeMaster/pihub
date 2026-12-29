// The read-only provider adapter must not substitute another account of the same kind.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { it } from "node:test";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { providerRow } from "../vault.ts";

it("selects the exact account and refuses ambiguous legacy lookups and non-secret rows", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "forge-usage-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	mkdirSync(join(dir, "server"));
	using db = new DatabaseSync(join(dir, "server", "store.sqlite"));
	db.exec(`create table "pi.providers.model-providers:pi.providers.model-providers" (provider text, providerType text, token text, holder text, keyFrom text);
		insert into "pi.providers.model-providers:pi.providers.model-providers" values
		('one', 'openai', 'fake-one', '', 'secret'),
		('two', 'openai', 'fake-two', '', 'secret'),
		('file', 'anthropic', '', '', 'config-value');`);
	assert.deepEqual(
		{ ...providerRow(dir, { kind: "provider", id: "two" as ProviderId }) },
		{
			provider: "two",
			providerType: "openai",
		},
	);
	assert.equal(providerRow(dir, { kind: "legacy-kind", providerType: "openai" }), undefined);
	assert.equal(providerRow(dir, { kind: "provider", id: "missing" as ProviderId }), undefined);
	assert.equal(providerRow(dir, { kind: "provider", id: "file" as ProviderId }), undefined);
});
