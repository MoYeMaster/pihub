import type { KindName, MessageData, SessionId, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import type { Pane } from "@earendil-works/pi-roam/v1/web/layout";
import type { ComponentType, ReactElement, ReactNode } from "react";
import { ui } from "./plugin.ts";

export type TabActionProps = Pick<Pane, "pane" | "title" | "closable">;
export type TabAction = {
  readonly id: string;
  readonly appliesTo: (tab: TabActionProps) => boolean;
  readonly component: ComponentType<TabActionProps>;
};

/** Adds controls to the toolbar of matching active dock tabs. Components may render a Pi Roam Menu. */
export const TabActions = ui.registry<readonly TabAction[], readonly TabAction[]>("tab-actions", {
  version: 1,
});
export type NewTabKind = {
  readonly kind: KindName;
  readonly title?: MessageData;
};

/** Opts a plugin's creatable kind into the New menu if its view fits inside a tab. */
export const NewTabKinds = ui.registry<readonly NewTabKind[], readonly NewTabKind[]>("new-tab-kinds", {
  version: 1,
});

export type SidebarSection = {
  readonly id: string;
  readonly title: MessageData;
  readonly icon: ComponentType;
  readonly component: ComponentType<{
    readonly workspace: WorkspaceId;
    readonly openDiff: (change: GitDiff) => void;
    readonly openConversationDiff?: (target: Omit<ConversationChangeTab, "workspace">) => void;
  }>;
  readonly toolbar?: ComponentType<{ readonly workspace: WorkspaceId }>;
  readonly defaultOpen?: boolean;
};

/** Registers a tool in the Project Items switcher, with a workspace visibility setting. */
export const SidebarSections = ui.registry<readonly SidebarSection[], readonly SidebarSection[]>("sidebar-sections", {
  version: 1,
});

export type SidebarMenuTarget = { readonly workspace: WorkspaceId; readonly name: string } & (
  | { readonly kind: "project" }
  | { readonly kind: "category"; readonly folder: string }
  | { readonly kind: "session"; readonly session: WorkspaceId }
  | { readonly kind: "component"; readonly thing: ThingId; readonly thingKind: KindName }
  | { readonly kind: "folder" | "file"; readonly machine: MachineId; readonly path: string; readonly directory: string }
);

export type SidebarMenuAction = {
  readonly id: string;
  readonly title: MessageData;
  readonly icon?: ComponentType;
  readonly appliesTo: (target: SidebarMenuTarget) => boolean;
  readonly run: (target: SidebarMenuTarget) => void | Promise<void>;
};

export const SidebarMenuActions = ui.registry<readonly SidebarMenuAction[], readonly SidebarMenuAction[]>(
  "sidebar-menu-actions", { version: 1 },
);

export type RegionMenuTarget = {
  /** A built-in area or a plugin's namespaced data-forge-menu-area. */
  readonly area: string;
  readonly id?: string;
  readonly name?: string;
  readonly workspace?: WorkspaceId;
  readonly session?: WorkspaceId;
  readonly conversation?: string;
  readonly zone?: "session" | "workspace";
  readonly sidebar?: SidebarMenuTarget;
};

export type RegionMenuAction = {
  readonly id: string;
  readonly title: MessageData;
  readonly icon?: ComponentType;
  readonly appliesTo: (target: RegionMenuTarget) => boolean;
  readonly disabled?: (target: RegionMenuTarget) => boolean;
  readonly run: (target: RegionMenuTarget) => void | Promise<void>;
};

/** Adds actions to a region or item’s right-click menu. */
export const RegionMenuActions = ui.registry<readonly RegionMenuAction[], readonly RegionMenuAction[]>(
  "region-menu-actions", { version: 1 },
);

export type RailShortcutItem = {
  readonly id: string;
  /** Label in the shortcut card's visibility preferences; without it the id is shown. */
  readonly title?: MessageData;
  /** Below the entries of the shortcut whose kind prefix this is (e.g. "pi.providers."); without it, after all shortcuts. */
  readonly after?: string;
  readonly order?: number;
  readonly component: ComponentType<{ readonly workspace: WorkspaceId }>;
};

/** Adds entries to the sidebar's shortcut area: inside a shortcut's list (`after`), or after the built-in ones. */
export const RailShortcutItems = ui.registry<readonly RailShortcutItem[], readonly RailShortcutItem[]>(
  "rail-shortcut-items", { version: 1 },
);

export type GitDiff = { readonly path: string; readonly mode: string };
export type ProjectFileTarget = { readonly workspace: WorkspaceId; readonly machine: MachineId; readonly path: string };
export type ProjectScope = { readonly workspace: WorkspaceId };

/** Optional integration; Forge UI still works when the Git plugin is disabled. */
export const ProjectGitUi = ui.registry<readonly ProjectGitUiEntry[], readonly ProjectGitUiEntry[]>(
  "project-git-ui", { version: 1 },
);
export type ConversationChangeTab = { readonly workspace: WorkspaceId; readonly record: string; readonly file?: string; readonly title?: string };
export type ConversationChangesTarget = { readonly workspace: WorkspaceId; readonly record: string; readonly file?: string };
export type ProjectGitUiEntry = {
  readonly Watch: ComponentType<ProjectScope>;
  readonly Branch: ComponentType<ProjectScope & { readonly openSettings: () => void }>;
  readonly Badge: ComponentType<ProjectFileTarget & { readonly folder: boolean }>;
  readonly Toggle: ComponentType<ProjectFileTarget & { readonly active: boolean; readonly toggle: () => void }>;
  readonly Diff: ComponentType<ProjectFileTarget | (ProjectScope & { readonly change: GitDiff })>;
  readonly Sync: ComponentType<ProjectScope & { readonly refresh: () => void }>;
  readonly ConversationChanges: ComponentType<{ readonly root: HTMLElement; readonly session: SessionId; readonly workspace?: WorkspaceId;
    readonly open: (target: Omit<ConversationChangeTab, "workspace">) => void }>;
  readonly ConversationDiff: ComponentType<ConversationChangesTarget>;
};

/** Shared feedback for Web facets installed as independent plugin sources. */
export type PanelStateProps = {
  readonly kind: "loading" | "empty" | "error" | "success";
  readonly text: string;
};
export const PanelState = plugin("forge.ui").component<PanelStateProps>("panel-state-v1");

export type Feedback = {
  readonly confirm: (text: string) => Promise<boolean>;
  readonly notify: (kind: "success" | "error", text: string) => void;
};

/** A page-local service, not a list of third-party callbacks. */
export const FeedbackService = ui.registry<never, Feedback>("feedback", { version: 1 });

export type HoverTipProps = { text: ReactNode; children: ReactElement; side?: "inline-end" };
export const TooltipView = plugin("forge.ui").component<HoverTipProps>("tooltip-v1");
