// Route registered sidebar tools to the activity panes without changing their extension contract.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AppsIcon, CheckIcon, Menu, useMessageText, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useDockZoom, visibleDockZone } from "./dock-splitter.tsx";
import { useProjectTabs } from "./project-tabs.tsx";
import { sidebarToolSettings, ui, useLayoutSettings } from "./settings.tsx";
import { filesSectionId } from "./sidebar-files.tsx";
import {
	changesSectionId,
	dedicatedSectionIds,
	gitSectionId,
	NativeSidebarTool,
	type SidebarSession,
	sidebarToolEnabled,
	useSidebarToolCatalog,
} from "./sidebar-native-tools.tsx";
import { HoverTip } from "./tooltip.tsx";

const SelectedTool = ui.pageSlot("sidebar-active-tool", {
	initial: filesSectionId,
	stored: { version: 1, parse: (value: unknown) => (typeof value === "string" ? value : filesSectionId) },
});
const VisitedTools = ui.pageSlot("sidebar-visited-tools", { initial: [] as string[] });

export function useProjectSidebarTools(workspace: WorkspaceId, session?: SidebarSession) {
	const [zoom] = useDockZoom(workspace);
	const tabs = useProjectTabs(workspace, visibleDockZone(zoom, "workspace"));
	const entries = useSidebarToolCatalog();
	const [settings] = useLayoutSettings();
	const [selected, setSelected] = usePageSlot(SelectedTool, workspace);
	const [used, setUsed] = usePageSlot(VisitedTools, workspace);
	const text = useMessageText();
	const { hidden, nativeVisibility } = sidebarToolSettings(settings, workspace);
	const enabled = entries.filter(
		(tool) => dedicatedSectionIds.has(tool.id) || sidebarToolEnabled(tool, hidden, nativeVisibility),
	);
	const tools = enabled.filter(({ id }) => id !== changesSectionId && id !== gitSectionId && id !== filesSectionId);
	const active = tools.find(({ id }) => id === selected) ?? tools.find(({ defaultOpen }) => defaultOpen) ?? tools[0];
	const Toolbar = active?.kind === "plugin" ? active.toolbar : undefined;

	const draw = (tool: (typeof entries)[number], toolHidden = false) => (
		<div
			data-forge-sidebar-section={tool.id}
			data-forge-menu-name={text(tool.title)}
			data-forge-menu-workspace={workspace}
			data-forge-native-tool={tool.kind === "native" || undefined}
			key={`${workspace}:${tool.id}`}
			hidden={toolHidden}
		>
			{tool.kind === "native" ? (
				<NativeSidebarTool tool={tool} session={session} />
			) : (
				<tool.component
					workspace={workspace}
					openDiff={(change) => tabs.openDiff(change)}
					openConversationDiff={(target) => tabs.openConversationDiff({ ...target, workspace })}
				/>
			)}
		</div>
	);
	const filesTool = enabled.find(({ id }) => id === filesSectionId);
	const changes = enabled.find(({ id }) => id === changesSectionId);
	const git = enabled.find(({ id }) => id === gitSectionId);
	const GitToolbar = git?.kind === "plugin" ? git.toolbar : undefined;
	const FilesToolbar = filesTool?.kind === "plugin" ? filesTool.toolbar : undefined;

	return {
		available: active !== undefined,
		id: active?.id,
		title: active ? text(active.title) : "项目工具",
		toolbar: Toolbar && <Toolbar workspace={workspace} />,
		switcher: (show: () => void) =>
			tools.length > 0 && (
				<Menu.Root>
					<HoverTip text="切换侧栏工具">
						<Menu.Trigger className="forge-ui-icon" aria-label="切换侧栏工具">
							<AppsIcon />
						</Menu.Trigger>
					</HoverTip>
					<Menu.Portal>
						<Menu.Positioner align="end" sideOffset={5}>
							<Menu.Popup className="forge-ui-popup">
								{tools.map(({ id, title, icon: Icon }) => (
									<Menu.Item
										key={id}
										icon={<Icon />}
										onClick={() => {
											if (active && active.id !== id)
												setUsed((previous) =>
													previous.includes(active.id) ? previous : [...previous, active.id],
												);
											setSelected(id);
											show();
										}}
									>
										{text(title)}
										{active?.id === id && <CheckIcon className="forge-ui-active-tool-mark" />}
									</Menu.Item>
								))}
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			),
		content:
			active &&
			tools
				.filter(({ id }) => id === active.id || used.includes(id))
				.map((tool) => draw(tool, tool.id !== active.id)),
		files: (
			<>
				<div className="forge-ui-activity-toolbar">
					<h2 className="forge-ui-activity-heading">{filesTool ? text(filesTool.title) : "文件管理"}</h2>
					{FilesToolbar && (
						<div className="forge-ui-activity-tools">
							<FilesToolbar workspace={workspace} />
						</div>
					)}
				</div>
				{filesTool ? (
					<div className="forge-ui-rail-pane-body" data-coding-rail-scroll="">
						{draw(filesTool)}
					</div>
				) : (
					<p className="forge-ui-project-status">文件管理暂不可用，请检查项目权限和文件服务。</p>
				)}
			</>
		),
		changes: changes ? (
			draw(changes)
		) : (
			<p className="forge-ui-project-status">未找到原生更改面板，请确认相应插件已启用并加载。</p>
		),
		git: git ? (
			<>
				{GitToolbar && (
					<div className="forge-ui-rail-pane-head">
						<GitToolbar workspace={workspace} />
					</div>
				)}
				{draw(git)}
			</>
		) : (
			<>
				<h2 className="forge-ui-activity-heading">Git 管理</h2>
				<p className="forge-ui-project-status">未找到 Git 管理，请确认 Forge Git 已启用并加载。</p>
			</>
		),
	};
}
