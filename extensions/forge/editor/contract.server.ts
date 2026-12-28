import { collect, type FacetSelf, type TableItem } from "@earendil-works/pi-roam/v1";
import type { LspProvider } from "./lsp-provider.ts";
import { forgeEditorPlugin } from "./plugin.ts";

export type { LspLaunch, LspProject, LspProvider } from "./lsp-provider.ts";

/** Trusted server facets contribute language server providers, keyed by language ID. */
export const LspProviders = forgeEditorPlugin.registry<
	readonly LspProvider[],
	ReadonlyMap<string, TableItem<LspProvider>>
>("lsp-providers", { version: 1 });

export function lspProvider(self: FacetSelf, provider: LspProvider): void {
	collect(self, LspProviders, [provider]);
}
