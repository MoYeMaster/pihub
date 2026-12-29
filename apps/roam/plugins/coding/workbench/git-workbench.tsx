// Git contributes the optional project controls via the host registry.
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { ProjectGitUi } from "./contract.web.ts";
export function useProjectGit() {
	return useRegistry(ProjectGitUi)?.[0];
}
