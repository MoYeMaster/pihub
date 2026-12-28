// Offers Git presentation to any workbench through Roam's always-available component registry.
import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { componentOf, Components, PublishedWithChangesIcon } from "@earendil-works/pi-roam/v1/web";
import { Badge, Branch, BranchIcon, ChangesPanel, ConversationChanges, ConversationDiff, Diff, Sidebar, Sync, Toggle, Watch } from "./dock.tsx";
import { messages } from "./messages.ts";
import { GitWorkbench, type GitWorkbenchOffer, type GitWorkbenchProps } from "./ui-contract.ts";

const offer: GitWorkbenchOffer = {
	git: { Watch, Branch, Badge, Toggle, Diff, Sync, ConversationChanges, ConversationDiff },
	sidebar: { id: "forge.git.sidebar", title: messages.message("title"), icon: BranchIcon, component: Sidebar },
	changes: { id: "pi.vcs.changes", title: messages.message("changes"), icon: PublishedWithChangesIcon, component: ChangesPanel },
};

function Workbench({ children }: GitWorkbenchProps) {
	return children(offer);
}

export function contributeWorkbench(self: FacetSelf) {
	self.contribute(Components, [componentOf(GitWorkbench, Workbench)]);
}
