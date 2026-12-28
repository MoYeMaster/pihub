// Git-owned versioned offer; no Forge workbench registry is needed to publish it.
import type { MessageData, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import type { ComponentType, ReactNode } from "react";

export type GitDiff = { readonly path: string; readonly mode: string };
export type ProjectFileTarget = { readonly workspace: WorkspaceId; readonly machine: MachineId; readonly path: string };
export type ProjectScope = { readonly workspace: WorkspaceId };
export type ConversationTab = { readonly workspace: WorkspaceId; readonly record: string; readonly file?: string; readonly title?: string };
export type SidebarProps = ProjectScope & {
	readonly openDiff: (change: GitDiff) => void;
	readonly openConversationDiff?: (target: Omit<ConversationTab, "workspace">) => void;
};
type SidebarSection = {
	readonly id: string;
	readonly title: MessageData;
	readonly icon: ComponentType;
	readonly component: ComponentType<SidebarProps>;
	readonly toolbar?: ComponentType<ProjectScope>;
	readonly defaultOpen?: boolean;
};
type ProjectGitUiEntry = {
	readonly Watch: ComponentType<ProjectScope>;
	readonly Branch: ComponentType<ProjectScope & { readonly openSettings: () => void }>;
	readonly Badge: ComponentType<ProjectFileTarget & { readonly folder: boolean }>;
	readonly Toggle: ComponentType<ProjectFileTarget & { readonly active: boolean; readonly toggle: () => void }>;
	readonly Diff: ComponentType<ProjectFileTarget | (ProjectScope & { readonly change: GitDiff })>;
	readonly Sync: ComponentType<ProjectScope & { readonly refresh: () => void }>;
	readonly ConversationChanges: ComponentType<{ readonly root: HTMLElement; readonly session: SessionId; readonly workspace?: WorkspaceId;
		readonly open: (target: Omit<ConversationTab, "workspace">) => void }>;
	readonly ConversationDiff: ComponentType<{ readonly workspace: WorkspaceId; readonly record: string; readonly file?: string }>;
};

export type GitWorkbenchOffer = { readonly git: ProjectGitUiEntry; readonly sidebar: SidebarSection; readonly changes: SidebarSection };
export type GitWorkbenchProps = { readonly children: (offer: GitWorkbenchOffer) => ReactNode };
export const GitWorkbench = plugin("forge.git").component<GitWorkbenchProps>("workbench-v2");
