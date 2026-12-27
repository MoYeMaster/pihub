import { Button } from "@earendil-works/elanor-react";
import type { ManagedRow, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { McpServerKind } from "@earendil-works/pi-roam/v1/mcp";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
  AddIcon, AddThing, ChevronRightIcon, NeurologyIcon, PersonIcon, PiMark, PlugConnectIcon, Settings, SettingsIcon,
  useKindIcon, useLinks, useNames, usePageSlot, useRegistry, useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute } from "@earendil-works/pi-roam/v1/web/chrome";
import { CodingRailRows, type RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import { useId, useState } from "react";
import { RailShortcutItems } from "./contract.web.ts";
import { shortcuts, useGlobalShortcutCatalog } from "./global-shortcut-catalog.ts";
import { ui, useLayoutSettings } from "./settings.tsx";
import { ShortcutThingMenu } from "./shortcut-thing-menu.tsx";
import { RegionContextMenu } from "./context-menu.tsx";

const icons = [NeurologyIcon, () => <PiMark size={16} />, PlugConnectIcon];
const OpenShortcuts = ui.pageSlot("expanded-shortcuts", {
  initial: [] as string[],
  stored: {
    version: 1,
    parse(value: unknown) {
      return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
    },
  },
});

export function GlobalShortcuts({ id, hidden }: { id: string; hidden: boolean }) {
  const [settings] = useLayoutSettings();
  const catalog = useGlobalShortcutCatalog();
  return catalog.workspace
    ? <ShortcutTree id={id} hidden={hidden} workspace={catalog.workspace} enabled={settings.shortcuts}
        pinned={settings.pinnedGlobal ?? []} catalog={catalog} />
    : <div id={id} hidden />;
}

function ShortcutTree({ id: regionId, hidden, workspace, enabled, pinned, catalog }: {
  id: string; hidden: boolean;
  workspace: WorkspaceId; enabled: readonly boolean[]; pinned: readonly string[]; catalog: ReturnType<typeof useGlobalShortcutCatalog>;
}) {
  const info = useWorkspace(workspace, ["makes"] as const);
  const links = useLinks();
  const modalHref = useModalRouteHref();
  const names = useNames();
  const iconFor = useKindIcon();
  const railRows = useRegistry(CodingRailRows);
  const extras = [...(useRegistry(RailShortcutItems) ?? [])].toSorted((a, b) => (a.order ?? 100) - (b.order ?? 100));
  const id = useId();
  const [expanded, setExpanded] = usePageSlot(OpenShortcuts);
  const [adding, setAdding] = useState<"providers" | "mcp">();
  const makes = info.kind === "ready" ? info.held.data.makes : [];
  const toggle = (key: string) => setExpanded((previous) =>
    previous.includes(key) ? previous.filter((entry) => entry !== key) : [...previous, key]);
  const item = (row: ManagedRow) => {
    const EntryIcon = iconFor(row.kind);
    const Line = railRows?.get(row.kind)?.line;
    const name = names.thing(row.kind, row.name);
    return (
      <ShortcutThingMenu key={row.thing} workspace={workspace} row={row} name={name}>
        <a className="forge-ui-shortcut-link" href={links.href({ kind: "thing", workspace, thing: row.thing }, { kind: "settings" })}>
          <EntryIcon /><span>{name}</span>
        </a>
        {Line && <Line row={railRowOf(row, workspace)} />}
      </ShortcutThingMenu>
    );
  };
  const overviews = new Set(catalog.overviews.filter(({ id }) => pinned.includes(id)).map(({ part }) => part));
  return (
    <div className="forge-ui-shortcuts" id={regionId} aria-label="固定条目" data-forge-menu-workspace={workspace} hidden={hidden}>
      {shortcuts.map(({ label, prefix }, index) => {
        if (!enabled[index]) return null;
        const Icon = icons[index];
        const open = expanded.includes(prefix);
        const entries = catalog.primary[index];
        const add = index === 0 && makes.some((kind) => kind.startsWith(prefix)) ? "providers"
          : index === 2 && makes.includes(McpServerKind.name) ? "mcp" : undefined;
        const children = `${id}-${index}`;
        return (
          <div key={prefix} data-forge-menu-area="shortcut-group" data-forge-menu-id={prefix} data-forge-menu-name={label}>
            <RegionContextMenu target={{ area: "shortcut-group", id: prefix, name: label, workspace }} items={[
              { id: "toggle", title: open ? "收起" : "展开", run: () => toggle(prefix) },
              ...(add ? [{ id: "add", title: add === "providers" ? "添加模型供应商…" : "添加 MCP 服务…",
                Icon: AddIcon, run: () => setAdding(add) }] : []),
            ]} render={<button
              type="button"
              className="forge-ui-shortcut"
              aria-expanded={open}
              aria-controls={children}
              aria-label={label}
              onClick={() => toggle(prefix)}
            />}>
              <Icon /><span>{label}</span>
              {entries.length > 0 && <small>{entries.length}</small>}
              <ChevronRightIcon className="forge-ui-disclosure" />
            </RegionContextMenu>
            <div id={children} className="forge-ui-shortcut-children" hidden={!open}>
              {open && entries.map(item)}
              {open && add && <Button hierarchy="tertiary" iconStart={<AddIcon />} onClick={() => setAdding(add)}>
                {add === "providers" ? "添加模型供应商…" : "添加 MCP 服务…"}
              </Button>}
              {open && !add && entries.length === 0 && (
                <span className="forge-ui-shortcut-empty">{catalog.loading ? "正在加载…" : "暂无条目"}</span>
              )}
              {open && extras.filter((item) => item.after === prefix).map(({ id: key, component: Extra }) =>
                <Extra key={key} workspace={workspace} />,
              )}
            </div>
          </div>
        );
      })}
      {catalog.groups.filter(({ id }) => pinned.includes(id)).map(({ id: key, label, rows, Icon }) => rows.length === 1
        ? item(rows[0])
        : <div key={key} data-forge-menu-area="shortcut-group" data-forge-menu-id={key} data-forge-menu-name={label}>
            <button type="button" className="forge-ui-shortcut" aria-expanded={expanded.includes(key)}
              aria-controls={`${id}-${key}`} onClick={() => toggle(key)}>
              <Icon /><span>{label}</span><small>{rows.length}</small><ChevronRightIcon className="forge-ui-disclosure" />
            </button>
            <div id={`${id}-${key}`} className="forge-ui-shortcut-children" hidden={!expanded.includes(key)}>
              {expanded.includes(key) && rows.map(item)}
            </div>
          </div>)}
      {catalog.account.filter(({ id }) => pinned.includes(id)).map(({ id, label, piece }) => (
        <a key={id} className="forge-ui-shortcut-entry" data-forge-menu-area="shortcut-item"
          data-forge-menu-id={id} href={modalHref(MeModalRoute, [piece])}>
          {piece === "profile" ? <PersonIcon /> : <SettingsIcon />}{label}
        </a>
      ))}
      {catalog.settingsRows.filter(({ id }) => pinned.includes(id)).map(({ id, label, Component }) => (
        <div key={id} data-forge-menu-area="shortcut-item" data-forge-menu-id={id} data-forge-menu-name={label}><Component /></div>
      ))}
      {overviews.size > 0 && <div className="forge-ui-pinned-overviews" data-forge-menu-area="shortcut-item" data-forge-menu-id="overviews"
        data-show-people={overviews.has("people") || undefined} data-show-groups={overviews.has("groups") || undefined}
        data-show-links={overviews.has("links") || undefined}>
        <Settings target={{ kind: "workspace", workspace }} />
      </div>}
      {pinned.includes("global") && <a className="forge-ui-shortcut-entry" data-forge-menu-area="shortcut-item" data-forge-menu-id="global"
        href={links.href({ kind: "workspace", workspace }, { kind: "settings" })}><SettingsIcon />全局设置</a>}
      {extras.filter((item) => !item.after || !shortcuts.some(({ prefix }) => prefix === item.after)).map(
        ({ id: key, component: Extra }) => <Extra key={key} workspace={workspace} />,
      )}
      {adding && <AddThing workspace={workspace}
        kind={adding === "providers" ? ModelProvider : undefined}
        start={adding === "mcp" ? { kind: McpServerKind.name } : undefined}
        onClose={() => setAdding(undefined)} onAdded={() => setAdding(undefined)} />}
    </div>
  );
}

/** A shortcut row's thing as a rail row, for the native `CodingRailRows` look (its `line` draws a provider's quota). */
function railRowOf(row: ManagedRow, workspace: WorkspaceId): RailRow {
  return {
    kind: "thing", workspace, thing: row.thing, thingKind: row.kind, name: row.name,
    from: row.from, letIn: row.letIn, shares: row.shares, places: row.places,
    fixed: row.fixed, kept: row.kept !== null, hidden: row.hidden, path: [],
  };
}
