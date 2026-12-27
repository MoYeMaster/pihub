import { method, obj, Server, str } from "@earendil-works/pi-roam/v1";
import { app } from "./plugin.ts";

/**
 * Live quota lookup for a model provider kind (`kind`, e.g. `pi.providers.openai`) or a provider thing
 * (`checkProvider`, its kind resolved on the server), answered with JSON: `{ at, list?, error?, account?, plan? }`.
 * Served for the instance owner only; the answer holds no credentials.
 */
export const UsageQuota = app.remote("quota", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		check: method(obj({ kind: str({ max: 200 }), name: str({ max: 200 }) }), str()),
		/** The quota of the provider thing `provider` (its kind resolved on the server from Pi Roam's provider store). */
		checkProvider: method(obj({ provider: str({ max: 200 }), name: str({ max: 200 }) }), str()),
	},
});

/**
 * The usage window's data for this Pi, answered with JSON (`ScanAnswer`): every place and every session's usage,
 * read on the server from Pi Roam's stores with a persistent incremental cache (no conversation worker started).
 * Served for the instance owner only.
 */
export const UsageStats = app.remote("stats", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { scan: method(obj({}), str()) },
});
