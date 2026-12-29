import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { slotOf, type useHost, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, type PointerEvent, useRef, useState } from "react";
import { DOCK_WIDTH_MAX, DOCK_WIDTH_MIN, ui, useSaveLayoutSettings } from "./settings.tsx";

export type DockZone = "session" | "workspace";
type SplitPosition = { width: number; zone?: DockZone };
export type DockZoom = DockZone | "floating";

const DockZoomSlot = ui.pageSlot<DockZoom | null>("dock-zoom", {
  initial: null,
  stored: {
    version: 1,
    parse: (value) => value === "session" || value === "workspace" || value === "floating" ? value : null,
  },
});

export function useDockZoom(workspace?: WorkspaceId) {
  return usePageSlot(DockZoomSlot, workspace ?? "default");
}

export function dockZoomOf(host: ReturnType<typeof useHost>, workspace?: WorkspaceId) {
  return slotOf(host, DockZoomSlot, workspace ?? "default");
}

/** Open a new tab in the fullscreen zone when its preferred zone is hidden. */
export function visibleDockZone(zoom: DockZoom | null | undefined, preferred: DockZone): DockZone {
  return zoom === "session" || zoom === "workspace" ? (zoom !== preferred ? zoom : preferred) : preferred;
}

export function useDockWidth(workspace?: WorkspaceId) {
  const [settings, save] = useSaveLayoutSettings();
  const [drag, preview] = useState<SplitPosition>();
  const project = workspace ? settings.projects[workspace] : undefined;
  const saved = project?.sessionWidth ?? settings.sessionWidth;
  const width = drag?.width ?? saved;
  return {
    width, drag, preview,
    style: { "--forge-session-width": `${width}fr`, "--forge-workspace-width": `${100 - width}fr` } as CSSProperties,
    save: (sessionWidth: number) => {
      preview(undefined);
      if (sessionWidth !== saved) save(workspace
        ? { ...settings, projects: { ...settings.projects, [workspace]: { ...project, sessionWidth } } }
        : { ...settings, sessionWidth });
    },
  };
}

export function DockSplitter({ width, preview, save, zone, expand }: ReturnType<typeof useDockWidth> & {
  zone?: DockZone;
  expand: (zone: DockZone | undefined) => void;
}) {
  const start = useRef<{ clientX: number; moved: boolean } | undefined>(undefined);
  const position = (event: PointerEvent<HTMLDivElement>): SplitPosition | undefined => {
    const dock = event.currentTarget.closest(".forge-ui-dock, [data-coding-start], [data-coding-project]");
    const bounds = dock?.getBoundingClientRect();
    if (!dock || !bounds || bounds.width <= 6) return;
    const rtl = getComputedStyle(dock).direction === "rtl";
    const left = (rtl ? bounds.right - event.clientX : event.clientX - bounds.left) - 3;
    const available = bounds.width - 6;
    const fraction = 100 * left / available;
    const snap = Math.max(available * DOCK_WIDTH_MIN / 100, Math.min(160, available * 0.25));
    return {
      width: clamp(Math.round(fraction)),
      zone: left < snap ? "workspace" : available - left < snap ? "session" : undefined,
    };
  };
  return (
    <div className="forge-ui-splitter" data-edge={zone} role="separator" tabIndex={0}
      aria-label="调整会话区和工作区宽度" aria-orientation="vertical"
      aria-valuenow={zone === "workspace" ? 0 : zone === "session" ? 100 : width} aria-valuemin={0} aria-valuemax={100}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        start.current = { clientX: event.clientX, moved: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const initial = start.current;
        if (!initial || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        if (!initial.moved && Math.abs(event.clientX - initial.clientX) < 3) return;
        initial.moved = true;
        preview(position(event));
      }}
      onPointerUp={(event) => {
        if (!start.current?.moved || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const next = position(event);
        if (!next) return;
        if (next.zone) preview(undefined);
        else save(next.width);
        expand(next.zone);
      }}
      onLostPointerCapture={() => { start.current = undefined; preview(undefined); }}
      onKeyDown={(event) => {
        const { key } = event;
        if (key !== "ArrowLeft" && key !== "ArrowRight" && key !== "Home" && key !== "End") return;
        event.preventDefault();
        if (key === "Home" || key === "End") {
          expand(key === "Home" ? "workspace" : "session");
        } else {
          const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
          const increase = (key === "ArrowRight") !== rtl;
          if (zone) {
            if ((zone === "workspace") === increase) expand(undefined);
          } else {
            save(clamp(width + (increase ? 2 : -2)));
          }
        }
      }}
    />
  );
}

function clamp(width: number) {
  return Math.max(DOCK_WIDTH_MIN, Math.min(DOCK_WIDTH_MAX, width));
}

