import { HoverTip } from "./tooltip.tsx";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AppsIcon, CheckIcon, Menu, useMessageText, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import { ui, useLayoutSettings, sidebarToolSettings } from "./settings.tsx";
import { useProjectTabs } from "./project-tabs.tsx";
import { filesSectionId } from "./sidebar-files.tsx";
import { NativeSidebarTool, sidebarToolEnabled, useSidebarToolCatalog, type SidebarSession } from "./sidebar-native-tools.tsx";
const SelectedTool = ui.pageSlot("sidebar-active-tool", {
  initial: filesSectionId,
  stored: { version: 1, parse: (value: unknown) => typeof value === "string" ? value : filesSectionId },
});
const VisitedTools = ui.pageSlot("sidebar-visited-tools", { initial: [] as string[] });

export function useProjectSidebarTools(workspace: WorkspaceId, session?: SidebarSession) {
  const tabs = useProjectTabs(workspace);
  const entries = useSidebarToolCatalog();
  const [settings] = useLayoutSettings();
  const [selected, setSelected] = usePageSlot(SelectedTool, workspace);
  const [used, setUsed] = usePageSlot(VisitedTools, workspace);
  const text = useMessageText();
  const { hidden, nativeVisibility } = sidebarToolSettings(settings, workspace);
  const tools = entries.filter((tool) => sidebarToolEnabled(tool, hidden, nativeVisibility));
  const active = tools.find(({ id }) => id === selected) ?? tools.find(({ id }) => id === filesSectionId)
    ?? tools.find(({ defaultOpen }) => defaultOpen) ?? tools[0];
  const Toolbar = active?.kind === "plugin" ? active.toolbar : undefined;
  return {
    id: active?.id,
    title: active ? text(active.title) : "项目工具",
    toolbar: Toolbar && <Toolbar workspace={workspace} />,
    switcher: (show: () => void): ReactNode => tools.length > 0 && (
      <Menu.Root>
        <HoverTip text="切换侧栏工具"><Menu.Trigger className="forge-ui-icon" aria-label="切换侧栏工具"><AppsIcon /></Menu.Trigger></HoverTip>
        <Menu.Portal>
          <Menu.Positioner align="end" sideOffset={5}>
            <Menu.Popup className="forge-ui-popup">
              {tools.map(({ id, title, icon: Icon }) => (
                <Menu.Item key={id} icon={<Icon />} onClick={() => {
                  if (active && active.id !== id) setUsed((previous) => previous.includes(active.id) ? previous : [...previous, active.id]);
                  setSelected(id);
                  show();
                }}>
                  {text(title)}{active?.id === id && <CheckIcon className="forge-ui-active-tool-mark" />}
                </Menu.Item>
              ))}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    ),
    content: active ? tools.filter(({ id }) => id === active.id || used.includes(id)).map((tool) =>
      <div data-forge-sidebar-section={tool.id} data-forge-menu-name={text(tool.title)} data-forge-menu-workspace={workspace}
        data-forge-native-tool={tool.kind === "native" || undefined}
        key={`${workspace}:${tool.id}`} hidden={tool.id !== active.id}>
        {tool.kind === "native" ? <NativeSidebarTool tool={tool} session={session} /> : <tool.component workspace={workspace} openDiff={(change) => tabs.openDiff(change)} />}
      </div>
    ) : <p className="forge-ui-project-status">没有启用的侧栏工具。</p>,
  };
}


