import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { PublishedWithChangesIcon } from "@earendil-works/pi-roam/v1/web";
import { Badge, Branch, BranchIcon, ChangesPanel, ConversationChanges, ConversationDiff, Diff, Sidebar, Sync, Toggle, Watch } from "./dock.tsx";
import { messages } from "./messages.ts";
import { ProjectGitUi, SidebarSections } from "@earendil-works/pi-roam/v1/web/coding";
export function contributeWorkbench(self: FacetSelf) {
self.contribute(ProjectGitUi,[{ Watch, Branch, Badge, Toggle, Diff, Sync, ConversationChanges, ConversationDiff }]);
self.contribute(SidebarSections,[
 { id: "forge.git.sidebar", title: messages.message("title"), icon: BranchIcon, component: Sidebar },
 { id: "pi.vcs.changes", title: messages.message("changes"), icon: PublishedWithChangesIcon, component: ChangesPanel },
]);
}
