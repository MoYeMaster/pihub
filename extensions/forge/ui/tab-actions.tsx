import { AddIcon, CompressIcon, Menu, MoreHorizIcon, OpenInFullIcon, RefreshIcon, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { type ComponentType, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { TabActions, type TabActionProps } from "./contract.web.ts";
import { HoverTip } from "./tooltip.tsx";

export function useEscapeZoom(zoomed: boolean, exit: () => void) {
  useEffect(() => {
    if (!zoomed) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented &&
        !document.querySelector('[role="menu"][data-open], [role="dialog"][data-open]')) exit();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [zoomed, exit]);
}

export function DockButton({ label, icon: Icon, onClick, expanded, disabled }: {
  label: string; icon: ComponentType; onClick: () => void; expanded?: boolean; disabled?: boolean;
}) {
  return <HoverTip text={label}><button type="button" className="forge-ui-icon" aria-label={label}
    aria-expanded={expanded} disabled={disabled} onClick={onClick}><Icon /></button></HoverTip>;
}

export function TabToolbar({ tab, zoomed, onZoom, onMove, onClose, children }: {
  tab?: TabActionProps;
  zoomed: boolean;
  onZoom: () => void;
  onMove?: { label: string; run: () => void };
  onClose?: () => void;
  children?: ReactNode;
}) {
  const actions = useRegistry(TabActions);
  const native = tab && nativeTools.find(({ part }) => tab.pane === part || tab.pane.startsWith(`${part}/`));
  return (
    <div className="forge-ui-tab-toolbar" role="group" aria-label={tab ? `${tab.title}操作` : "标签操作"}>
      {children}
      {tab && native && <NativeTabTool key={tab.pane} tab={tab} tool={native} />}
      {tab && actions?.filter((action) => action.appliesTo(tab)).map(({ id, component: Action }) =>
        <Action key={id} pane={tab.pane} title={tab.title} closable={tab.closable} />,
      )}
      {(onMove || onClose) && (
        <Menu.Root>
          <HoverTip text="标签菜单"><Menu.Trigger className="forge-ui-icon" aria-label="标签菜单"><MoreHorizIcon /></Menu.Trigger></HoverTip>
          <Menu.Portal>
            <Menu.Positioner align="end" sideOffset={6}>
              <Menu.Popup className="forge-ui-popup">
                {onMove && <Menu.Item onClick={onMove.run}>{onMove.label}</Menu.Item>}
                {onClose && <Menu.Item onClick={onClose}>关闭标签页</Menu.Item>}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      )}
      <DockButton label={zoomed ? "退出标签页全屏" : "全屏该标签页"}
        icon={zoomed ? CompressIcon : OpenInFullIcon} onClick={onZoom} />
    </div>
  );
}

const nativeTools = [
  { part: "side:pi.vcs.changes", selector: "button[data-vcs-refresh]", label: "刷新更改", icon: RefreshIcon },
  { part: "side:pi.terminals.pane", selector: "button[data-terminals-new]", label: "新建终端", icon: AddIcon },
];

/** Mirrors the existing pane action, including the pane's permission and disabled state. */
function NativeTabTool({ tab, tool }: { tab: TabActionProps; tool: typeof nativeTools[number] }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const action = useRef<HTMLButtonElement | null>(null);
  const [status, setStatus] = useState<"missing" | "disabled" | "enabled">("missing");
  useLayoutEffect(() => {
    const dock = anchor.current?.closest(".forge-ui-dock");
    if (!dock) return;
    const paneOf = () => dock.querySelector(`[data-forge-pane="${CSS.escape(tab.pane)}"]`);
    const sync = () => {
      action.current = paneOf()?.querySelector<HTMLButtonElement>(tool.selector) ?? null;
      setStatus(!action.current ? "missing" : action.current.matches(":disabled, [aria-disabled=true]") ? "disabled" : "enabled");
    };
    sync();
    const containsAction = (node: Node) => node instanceof Element &&
      (node.matches(tool.selector) || node.querySelector(tool.selector) !== null);
    const observer = new MutationObserver((records) => {
      if (records.some((record) => record.type === "attributes"
        ? record.target === action.current
        : [...record.addedNodes, ...record.removedNodes].some(containsAction))) sync();
    });
    const pane = paneOf();
    observer.observe(pane ?? dock, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "aria-disabled"] });
    return () => observer.disconnect();
  }, [tab.pane, tool]);
  return (
    <span ref={anchor} hidden={status === "missing"}>
      {status !== "missing" && <DockButton label={tool.label} icon={tool.icon}
        disabled={status === "disabled"} onClick={() => action.current?.click()} />}
    </span>
  );
}
