import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { DockToRightIcon, plugin, useMe, useMessageText, usePageSlot, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect } from "react";
import { changesSectionId, dedicatedSectionIds, sidebarToolEnabled, useSidebarToolCatalog } from "./sidebar-native-tools.tsx";
import { shortcuts, useGlobalShortcutCatalog } from "./global-shortcut-catalog.ts";
import { activities } from "./activity-catalog.ts";
import { RailShortcutItems } from "./contract.web.ts";

import { ui as maker } from "./plugin.ts";

export const ui = plugin(maker.name);
export const settingsTitle = ui.messages({
  en: { title: "Workspace layout", files: "Files", moveToFolder: "Move to group…", addToChat: "Add to chat" },
  "zh-Hans": { title: "工作台布局", files: "文件管理", moveToFolder: "移到组…", addToChat: "添加到对话框" },
});

type ProjectLayout = { sessionWidth?: number; hiddenSections?: string[]; nativeSectionVisibility?: Record<string, boolean> };
export const DOCK_WIDTH_MIN = 15;
export const DOCK_WIDTH_MAX = 85;
const defaults = {
  sessionWidth: 33, shortcuts: [true, true, true], pinnedGlobal: [] as string[], hiddenActivities: [] as string[],
  hiddenShortcutExtras: [] as string[], hiddenSections: [] as string[],
  nativeSectionVisibility: {} as Record<string, boolean>,
  projects: {} as Record<string, ProjectLayout>,
};
function validWidth(value: unknown): value is number {
  return typeof value === "number" && value >= DOCK_WIDTH_MIN && value <= DOCK_WIDTH_MAX;
}

function sectionIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
}

function sectionVisibility(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== "object") return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"));
}

function readSettings(value: unknown) {
  if (!value || typeof value !== "object") return defaults;
  const saved = value as Partial<typeof defaults>;
  const projects: Record<string, ProjectLayout> = Object.fromEntries(Object.entries(saved.projects ?? {})
    .filter(([, project]) => project && typeof project === "object")
    .map(([id, project]) => [id, {
      ...(validWidth(project.sessionWidth) ? { sessionWidth: project.sessionWidth } : {}),
      ...(Array.isArray(project.hiddenSections) ? { hiddenSections: sectionIds(project.hiddenSections) } : {}),
      nativeSectionVisibility: sectionVisibility(project.nativeSectionVisibility),
    }]));
  return {
    sessionWidth: validWidth(saved.sessionWidth) ? saved.sessionWidth : defaults.sessionWidth,
    shortcuts: shortcuts.map((_, index) => saved.shortcuts?.[index] !== false),
    pinnedGlobal: sectionIds(saved.pinnedGlobal),
    hiddenActivities: sectionIds(saved.hiddenActivities),
    hiddenShortcutExtras: sectionIds(saved.hiddenShortcutExtras),
    hiddenSections: sectionIds(saved.hiddenSections),
    nativeSectionVisibility: sectionVisibility(saved.nativeSectionVisibility),
    projects,
  };
}

export function sidebarToolSettings(settings: typeof defaults, workspace?: WorkspaceId) {
  const project = workspace ? settings.projects[workspace] : undefined;
  return {
    hidden: project?.hiddenSections ?? settings.hiddenSections,
    nativeVisibility: { ...settings.nativeSectionVisibility, ...project?.nativeSectionVisibility },
  };
}

const LayoutSettings = ui.pageSlot("settings", {
  initial: defaults,
  stored: { version: 1, parse: readSettings },
});

export const useLayoutSettings = () => usePageSlot(LayoutSettings);
export const LayoutSettingsIcon = DockToRightIcon;

function useSettingsChannel() {
  const me = useMe();
  return me?.kind === "person" ? `forge.ui.settings:${me.person}` : undefined;
}

export function LayoutSettingsSync() {
  const channelName = useSettingsChannel();
  const [, setSettings] = useLayoutSettings();
  useEffect(() => {
    if (!channelName) return;
    const channel = new BroadcastChannel(channelName);
    channel.onmessage = (event) => setSettings(readSettings(event.data));
    return () => channel.close();
  }, [channelName, setSettings]);
  return null;
}

export function useSaveLayoutSettings() {
  const [settings, setSettings] = useLayoutSettings();
  const channelName = useSettingsChannel();
  const save = useCallback((next: typeof defaults) => {
    setSettings(next);
    if (!channelName) return;
    const channel = new BroadcastChannel(channelName);
    channel.postMessage(next);
    channel.close();
  }, [channelName, setSettings]);
  return [settings, save] as const;
}

export function LayoutPreferences({ workspace }: { workspace?: WorkspaceId } = {}) {
  const [settings, save] = useSaveLayoutSettings();
  const sections = useSidebarToolCatalog().filter(({ id }) => !dedicatedSectionIds.has(id));
  const shortcutExtras = useRegistry(RailShortcutItems) ?? [];
  const text = useMessageText();
  const project = workspace ? settings.projects[workspace] : undefined;
  const sessionWidth = project?.sessionWidth ?? settings.sessionWidth;
  const { hidden, nativeVisibility } = sidebarToolSettings(settings, workspace);
  const explicitVisibility = workspace ? project?.nativeSectionVisibility : settings.nativeSectionVisibility;
  const update = (change: ProjectLayout) => save(workspace
    ? { ...settings, projects: { ...settings.projects, [workspace]: { ...project, ...change } } }
    : { ...settings, ...change });
  return (
    <div className="forge-ui-preferences">
      <label>
        会话区宽度 <output>{sessionWidth}%</output>
        <input
          aria-label="会话区宽度"
          type="range"
          min={DOCK_WIDTH_MIN}
          max={DOCK_WIDTH_MAX}
          value={sessionWidth}
          onChange={(event) => update({ sessionWidth: Number(event.currentTarget.value) })}
        />
      </label>
      {!workspace && <>
        <fieldset>
          <legend>活动栏</legend>
          {activities.map(({ id, title }) => {
            const checked = !settings.hiddenActivities.includes(id);
            const lastVisible = checked && activities.filter((entry) => !settings.hiddenActivities.includes(entry.id)).length === 1;
            return (
              <label key={id}>
                <input type="checkbox" data-forge-activity-visibility={id} checked={checked} disabled={lastVisible}
                  onChange={(event) => {
                    const visible = event.currentTarget.checked;
                    save({
                      ...settings,
                      hiddenActivities: visible ? settings.hiddenActivities.filter((entry) => entry !== id)
                        : [...settings.hiddenActivities.filter((entry) => entry !== id), id],
                    });
                  }} />
                {title}
              </label>
            );
          })}
        </fieldset>
        <fieldset>
          <legend>快捷条目卡片</legend>
          {shortcuts.map(({ label, prefix }, index) => (
            <label key={label}>
              <input type="checkbox" data-forge-shortcut-visibility={prefix} checked={settings.shortcuts[index]}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  save({
                    ...settings,
                    shortcuts: settings.shortcuts.map((current, position) => position === index ? checked : current),
                  });
                }} />
              {label}
            </label>
          ))}
          <GlobalShortcutChoices enabled={settings.pinnedGlobal} onChange={(pinnedGlobal) => save({ ...settings, pinnedGlobal })} />
          {shortcutExtras.toSorted((a, b) => (a.order ?? 100) - (b.order ?? 100)).map(({ id, title }) => (
            <label key={id}>
              <input type="checkbox" data-forge-shortcut-visibility={`extra:${id}`}
                checked={!settings.hiddenShortcutExtras.includes(id)}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  save({
                    ...settings,
                    hiddenShortcutExtras: checked ? settings.hiddenShortcutExtras.filter((entry) => entry !== id)
                      : [...settings.hiddenShortcutExtras.filter((entry) => entry !== id), id],
                  });
                }} />
              {title ? text(title) : id === "forge.usage.usage" ? "使用情况" : id}
            </label>
          ))}
        </fieldset>
      </>}
      {sections.length > 0 && (
        <fieldset>
          <legend>项目侧边栏工具</legend>
          {sections.map((section) => (
            <label key={section.id}>
              <input type="checkbox" checked={sidebarToolEnabled(section, hidden, nativeVisibility)}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  const { id } = section;
                  if (section.kind === "native" || id === changesSectionId) {
                    update({ nativeSectionVisibility: { ...explicitVisibility, [id]: checked } });
                  } else {
                    update({ hiddenSections: checked ? hidden.filter((entry) => entry !== id) : [...hidden, id] });
                  }
                }} />
              {text(section.title)}
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}

function GlobalShortcutChoices({ enabled, onChange }: { enabled: readonly string[]; onChange: (next: string[]) => void }) {
  const { groups, account, overviews, settingsRows } = useGlobalShortcutCatalog();
  const entries = [{ id: "global", label: "全局设置" }, ...groups, ...account, ...settingsRows, ...overviews];
  return entries.map(({ id, label }) => (
    <label key={id}>
      <input type="checkbox" data-forge-shortcut-visibility={id} checked={enabled.includes(id)}
        onChange={(event) => onChange(event.currentTarget.checked
          ? [...enabled, id] : enabled.filter((each) => each !== id))} />
      {label}
    </label>
  ));
}
