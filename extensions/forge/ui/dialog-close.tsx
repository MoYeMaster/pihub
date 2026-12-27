import { HoverTip } from "./tooltip.tsx";
import { CloseIcon, createPortal } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useState } from "react";

const sheets = '[role="dialog"]:is([data-things-row-sheet], [data-sheet-frame="drawer"])';

/** Gives compact Pi Roam sheets a visible close control when their native frame only supports dismissal gestures. */
export function DialogCloseButtons() {
  const [missing, setMissing] = useState<HTMLElement[]>([]);
  useLayoutEffect(() => {
    const find = () => setMissing([...document.querySelectorAll<HTMLElement>(sheets)].filter((sheet) =>
      !sheet.querySelector("[data-sheet-close]"),
    ));
    const containsSheet = (node: Node) => node instanceof Element &&
      (node.matches(sheets) || node.querySelector(sheets) !== null);
    find();
    const observer = new MutationObserver((records) => {
      if (records.some((record) => [...record.addedNodes, ...record.removedNodes].some(containsSheet))) find();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return missing.map((sheet, index) => createPortal(
    <HoverTip text="关闭弹窗"><button type="button" className="forge-ui-icon forge-ui-sheet-close" aria-label="关闭弹窗"
      onClick={() => {
        if (sheet.hasAttribute("data-things-row-sheet")) {
          // RowSheet always pushes its own history entry via Pi Roam's useDialog.
          window.history.back();
        } else {
          sheet.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
        }
      }}><CloseIcon /></button></HoverTip>,
    sheet,
    String(index),
  ));
}
