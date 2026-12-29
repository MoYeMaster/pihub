import { collectedByKey, type FacetHost, type FacetSelf, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { componentOf, FolderOpenIcon, pageHold } from "@earendil-works/pi-roam/v1/web";
import { AppTitleBarView } from "@earendil-works/pi-roam/v1/web/chrome";
import { RailFootView, RailView } from "@earendil-works/pi-roam/v1/web/coding";
import { modalRouteView } from "@earendil-works/pi-roam/v1/web/kit";

import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentProps, useContext } from "react";
import { PageContextMenu } from "./context-menu.tsx";
import {
	NewTabKinds,
	ProjectGitUi,
	RailShortcutItems,
	RegionMenuActions,
	SidebarMenuActions,
	SidebarSections,
	TabActions,
} from "./contract.web.ts";

import { ProjectRail, RailFoot, TitleBar } from "./rail.tsx";
import { LayoutPreferences, LayoutSettingsIcon, LayoutSettingsSync, settingsTitle } from "./settings.tsx";
import { SettingsDialog, SettingsLinkPolicy, settingsModal, settingsRoute } from "./settings-window.tsx";
import { SidebarChatTarget } from "./sidebar-chat.tsx";
import { FileToolbar, filesSectionId, ProjectFiles } from "./sidebar-files.tsx";
import { EmbeddedUtility } from "./utility-view.tsx";
import "./theme.css";

export function installWorkbench(host: FacetHost<PiRoamPrincipal>, self: FacetSelf) {
	host.serve(NewTabKinds, {
		compose: (table, { report }) =>
			Array.from(collectedByKey(table, ({ kind }) => kind, report).values(), ({ value }) => value),
	});
	host.serve(TabActions, {
		compose: (table, { report }) =>
			Array.from(collectedByKey(table, ({ id }) => id, report).values(), ({ value }) => value),
	});
	host.serve(ProjectGitUi, {
		compose: (table, { report }) =>
			Array.from(collectedByKey(table, () => "project-git", report).values(), ({ value }) => value),
	});
	host.serve(SidebarSections, {
		compose: (table, { report }) =>
			Array.from(collectedByKey(table, ({ id }) => id, report).values(), ({ value }) => value),
	});
	host.serve(SidebarMenuActions, {
		compose: (table, { report }) =>
			Array.from(collectedByKey(table, ({ id }) => id, report).values(), ({ value }) => value),
	});
	host.serve(RegionMenuActions, {
		compose: (table, { report }) =>
			Array.from(collectedByKey(table, ({ id }) => id, report).values(), ({ value }) => value),
	});
	host.serve(RailShortcutItems, {
		compose: (table, { report }) =>
			Array.from(collectedByKey(table, ({ id }) => id, report).values(), ({ value }) => value),
	});
	self.contribute(SidebarSections, [
		{
			id: filesSectionId,
			title: settingsTitle.message("files"),
			icon: FolderOpenIcon,
			component: ProjectFiles,
			toolbar: FileToolbar,
		},
	]);
	modalRouteView(self, {
		id: settingsModal,
		route: settingsRoute,
		component: (props: ComponentProps<typeof SettingsDialog>) => <SettingsDialog {...props} />,
	});
	pageHold(self, SettingsLinkPolicy);

	pageHold(self, PageContextMenu);

	pageHold(self, LayoutSettingsSync);
	composerPart(self, { part: "pi.coding.sidebar-chat-target", slot: "controls", component: SidebarChatTarget });
	preferenceSection(self, {
		name: "forge-ui",
		title: settingsTitle.message("title"),
		icon: LayoutSettingsIcon,
		component: () => <LayoutPreferences />,
	});
}

export const workbenchComponents = [
	componentOf(AppTitleBarView, TitleBar),
	componentOf(RailView, (props) => (useContext(EmbeddedUtility) ? null : <ProjectRail {...props} />)),
	componentOf(RailFootView, (props) => (useContext(EmbeddedUtility) ? null : <RailFoot {...props} />)),
];
export const workbenchTranslations = settingsTitle.translations;
