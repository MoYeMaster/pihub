// Selects and schedules provider quota checks while a session has active runs.

import type { ThingId } from "@earendil-works/pi-roam/v1";
import type { ConversationInfo } from "@earendil-works/pi-roam/v1/sessions";

const ACTIVE_REFRESH_MS = 60_000;

/** Returns one entry per provider account actually reported by a busy conversation. */
export function activeQuotaProviders(
	rows: readonly Pick<ConversationInfo, "run" | "model">[],
): ReadonlyMap<ThingId, string> {
	const providers = new Map<ThingId, string>();
	for (const { run, model } of rows) {
		if (run.kind === "busy" && model !== null) providers.set(model.provider, model.model);
	}
	return providers;
}

/** Schedules the next check from the last answer, including manual checks, and returns its cancellation. */
export function scheduleQuotaRefresh(checkedAt: number | undefined, refresh: () => void): () => void {
	const delay = checkedAt === undefined ? 0 : Math.max(0, checkedAt + ACTIVE_REFRESH_MS - Date.now());
	const timer = setTimeout(refresh, delay);
	return () => clearTimeout(timer);
}
