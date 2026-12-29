// Public types follow the host's versioned sidebar and diff contracts.
import type { SidebarSection } from "@earendil-works/pi-roam/v1/web/coding";
import type { ComponentProps } from "react";
export type { GitDiff, ProjectFileTarget, ProjectScope } from "@earendil-works/pi-roam/v1/web/coding";
export type SidebarProps = ComponentProps<SidebarSection["component"]>;
