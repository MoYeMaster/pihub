import { collectedByKey, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, FolderOpenIcon, componentOf, pageHold } from "@earendil-works/pi-roam/v1/web";
import { TitleBarView } from "@earendil-works/pi-roam/v1/web/chrome";
import { RailFootView, RailView, SessionStripView } from "@earendil-works/pi-roam/v1/web/coding";
import { modalRouteView } from "@earendil-works/pi-roam/v1/web/kit";
import { PaneLayout } from "@earendil-works/pi-roam/v1/web/layout";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentProps, useContext } from "react";
import { HoverTip } from "./tooltip.tsx";
import { createFeedback } from "./feedback.tsx";
import { FeedbackService, TooltipView, NewTabKinds, PanelState, ProjectGitUi, RailShortcutItems, RegionMenuActions, SidebarMenuActions, SidebarSections, TabActions } from "./contract.web.ts";
import { PageContextMenu } from "./context-menu.tsx";
import { Dock } from "./dock.tsx";
import { PhoneSessionStrip } from "./phone-tabs.tsx";
import { WithGitWorkbench } from "./git-workbench.tsx";
import { DialogCloseButtons } from "./dialog-close.tsx";
import { ExplorerLocationBrowse } from "./location-browse.tsx";
import { ProjectRail, RailFoot, TitleBar } from "./rail.tsx";
import { LayoutPreferences, LayoutSettingsIcon, LayoutSettingsSync, settingsTitle } from "./settings.tsx";
import { SettingsDialog, SettingsLinkPolicy, settingsModal, settingsRoute } from "./settings-window.tsx";
import { filesSectionId, FileToolbar, ProjectFiles } from "./sidebar-files.tsx";
import { SidebarChatTarget } from "./sidebar-chat.tsx";
import { EmbeddedUtility } from "./utility-view.tsx";
import "./theme.css";
import "./kit.css";

export default defineFacet((host, self) => {
  const { feedback, FeedbackHost } = createFeedback();
  host.serve(FeedbackService, { compose: () => feedback });
  pageHold(self, FeedbackHost);
  host.serve(NewTabKinds, {
    compose: (table, { report }) => Array.from(collectedByKey(table, ({ kind }) => kind, report).values(), ({ value }) => value),
  });
  host.serve(TabActions, {
    compose: (table, { report }) => Array.from(collectedByKey(table, ({ id }) => id, report).values(), ({ value }) => value),
  });
  host.serve(ProjectGitUi, {
    compose: (table, { report }) => Array.from(collectedByKey(table, () => "project-git", report).values(), ({ value }) => value),
  });
  host.serve(SidebarSections, {
    compose: (table, { report }) => Array.from(collectedByKey(table, ({ id }) => id, report).values(), ({ value }) => value),
  });
  host.serve(SidebarMenuActions, {
    compose: (table, { report }) => Array.from(collectedByKey(table, ({ id }) => id, report).values(), ({ value }) => value),
  });
  host.serve(RegionMenuActions, {
    compose: (table, { report }) => Array.from(collectedByKey(table, ({ id }) => id, report).values(), ({ value }) => value),
  });
  host.serve(RailShortcutItems, {
    compose: (table, { report }) => Array.from(collectedByKey(table, ({ id }) => id, report).values(), ({ value }) => value),
  });
  self.contribute(SidebarSections, [{
    id: filesSectionId, title: settingsTitle.message("files"), icon: FolderOpenIcon,
    component: ProjectFiles, toolbar: FileToolbar,
  }]);
  self.contribute(Components, [
    componentOf(TooltipView, HoverTip),
    componentOf(PanelState, ({ kind, text }) => (
      <div data-forge-state={kind} role={kind === "error" ? "alert" : "status"}>{text}</div>
    )),
    componentOf(TitleBarView, TitleBar, { replaces: true }),
    componentOf(RailView, (props) => useContext(EmbeddedUtility) ? null : <WithGitWorkbench><ProjectRail {...props} /></WithGitWorkbench>, { replaces: true }),
    componentOf(RailFootView, (props) => useContext(EmbeddedUtility) ? null : <RailFoot {...props} />, { replaces: true }),
    componentOf(PaneLayout, (props) => <WithGitWorkbench><Dock {...props} /></WithGitWorkbench>, { replaces: true }),
    componentOf(SessionStripView, PhoneSessionStrip, { replaces: true }),
  ]);
  self.contribute(Translations, settingsTitle.translations);
  modalRouteView(self, { id: settingsModal, route: settingsRoute, component: (props: ComponentProps<typeof SettingsDialog>) => <WithGitWorkbench><SettingsDialog {...props} /></WithGitWorkbench> });
  pageHold(self, SettingsLinkPolicy);
  pageHold(self, DialogCloseButtons);
  pageHold(self, PageContextMenu);
  pageHold(self, ExplorerLocationBrowse);
  pageHold(self, LayoutSettingsSync);
  composerPart(self, { part: "forge.ui.sidebar-chat-target", slot: "controls", component: SidebarChatTarget });
  preferenceSection(self, {
    name: "forge-ui",
    title: settingsTitle.message("title"),
    icon: LayoutSettingsIcon,
    component: () => <WithGitWorkbench><LayoutPreferences /></WithGitWorkbench>,
  });
});
