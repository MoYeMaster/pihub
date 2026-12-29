import type { KindName, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { defineFacet, plugin, Translations } from "@earendil-works/pi-roam/v1";
import { BUILT_IN_PROVIDERS } from "@earendil-works/pi-roam/v1/providers";
import { CodingRailRows } from "@earendil-works/pi-roam/v1/web/coding";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ComponentType } from "react";
import { ChatQuota } from "./chat-quota.tsx";
import { messages } from "./messages.ts";
import { QuotaLine } from "./quota-client.tsx";
import { UsageShortcut } from "./usage-shortcut.tsx";

/** One entry of Forge UI's shortcut card, as `RailShortcutItems` contributes it. */
type RailShortcutItem = {
	readonly id: string;
	readonly after?: string;
	readonly order?: number;
	readonly component: ComponentType<{ readonly workspace: WorkspaceId }>;
};

/** Forge UI's shortcut-card registry; declared here by name so usage does not depend on the forge.ui package. */
const RailShortcutItems = plugin("forge.ui").registry<readonly RailShortcutItem[], readonly RailShortcutItem[]>(
	"rail-shortcut-items",
	{ version: 1 },
);

/** Every model provider kind: queryable ones show their quota, the rest show the "!" mark. */
const quotaProviders = [
	...new Set([
		...BUILT_IN_PROVIDERS.map((provider) => `pi.providers.${provider.providerType}`),
		"pi.providers.compatible",
	]),
];

export default defineFacet((_host, self) => {
	// A model provider row shows its quota at its end (CodingRailRows.line, a native Pi Roam extension point).
	self.contribute(
		CodingRailRows,
		quotaProviders.map((kind) => ({ kind: kind as KindName, line: QuotaLine })),
	);
	// The chosen model provider's quota beside the model and thinking pickers in a chat's composer footer.
	composerPart(self, { slot: "footer", part: "forge.usage.chat-quota", component: ChatQuota });
	// Owner-only report under the model providers group of Forge UI's shortcut card; not the coding rail's header.
	self.contribute(RailShortcutItems, [
		{ id: "forge.usage.usage", after: "pi.providers.", order: 40, component: UsageShortcut },
	]);
	self.contribute(Translations, messages.translations);
});
