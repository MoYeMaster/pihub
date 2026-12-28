// Git may offer components without installing a Forge UI registry or importing this package.
import { plugin, useComponent, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { createContext, type ReactNode, useContext } from "react";
import { ProjectGitUi, type ProjectGitUiEntry, type SidebarSection } from "./contract.web.ts";

type Offer = { readonly git: ProjectGitUiEntry; readonly sidebar: SidebarSection; readonly changes: SidebarSection };
// Matches the Git package's public Web token by name. A new props shape needs a new token version.
const GitWorkbench = plugin("forge.git").component<{ readonly children: (offer: Offer) => ReactNode }>("workbench-v2");
const OfferedGit = createContext<Offer | undefined>(undefined);

export function WithGitWorkbench({ children }: { readonly children: ReactNode }) {
  const Offer = useComponent(GitWorkbench);
  return Offer ? <Offer>{(offer) => <OfferedGit.Provider value={offer}>{children}</OfferedGit.Provider>}</Offer> : children;
}

export function useProjectGit() {
  const offered = useContext(OfferedGit);
  const registered = useRegistry(ProjectGitUi);
  return registered?.[0] ?? offered?.git;
}

export function useGitSidebar() {
  return useContext(OfferedGit)?.sidebar;
}

export function useGitChanges() {
  return useContext(OfferedGit)?.changes;
}
