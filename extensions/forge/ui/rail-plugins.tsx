// Show the native Plugins app in-place; its own links drill into this panel, not the settings window.
import { useLinkHref } from "@earendil-works/pi-roam/v1/web";
import { type MouseEvent, useLayoutEffect, useRef, useState } from "react";
import { UtilityView, utilityDestination } from "./utility-view.tsx";
import "./rail-plugins.css";

export function RailPlugins() {
  const href = useLinkHref();
  const [piece, setPiece] = useState<readonly string[]>([]);
  const scroll = useRef<HTMLDivElement>(null);
  const listReturn = useRef<{ top: number; href: string } | undefined>(undefined);
  useLayoutEffect(() => {
    const panel = scroll.current;
    if (!panel || !listReturn.current) return;
    const row = piece.length ? panel.querySelector<HTMLElement>("[data-chrome-plugin-up]")
      : Array.from(panel.querySelectorAll<HTMLAnchorElement>("a[href]")).find((link) => link.href === listReturn.current?.href);
    row?.focus({ preventScroll: true });
    panel.scrollTop = piece.length ? 0 : listReturn.current.top;
  }, [piece]);

  const follow = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = event.nativeEvent.composedPath().find((part) => part instanceof HTMLAnchorElement);
    if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
    const url = new URL(link.href);
    const base = new URL(href("/"), location.href);
    const prefix = base.pathname.replace(/\/$/, "");
    if (url.origin !== base.origin || (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`))) return;
    const page = utilityDestination(url, url.pathname.slice(prefix.length) || "/");
    if (page?.utility !== "plugins") return;
    event.preventDefault();
    if (!piece.length && page.piece.length) listReturn.current = { top: scroll.current?.scrollTop ?? 0, href: link.href };
    setPiece(page.piece);
  };

  return (
    <div className="forge-ui-rail-pane-body" data-forge-sidebar-plugins="" ref={scroll} onClickCapture={follow}>
      <UtilityView utility="plugins" piece={piece} onPiece={setPiece} onClose={() => setPiece([])} />
    </div>
  );
}
