import { fromHome, isFullPath, PI_WORKSPACE, resolvedPath } from "@earendil-works/pi-roam/v1";
import { messages as codingMessages } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { messages } from "@earendil-works/pi-roam/v1/sessions";
import { createPortal, ErrorLine, useAction, useHeld, useMessages, usePageSlot, useThings } from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useState } from "react";
import { ProjectFolderDialog, isLocalWindowsPage } from "./project-folder.ts";
import { CurrentProject } from "./project-tabs.tsx";

const rowLabel = (row: Element) => row.querySelector("[data-command-label]")?.textContent;
const groupRows = "[data-command-row][data-command-continue]";

function enterFolder(group: HTMLElement, field: HTMLInputElement, path: string, home: string | undefined, onSameMachine: () => boolean) {
  const wanted = resolvedPath(path, "") ?? path;
  const labels = [wanted, ...(home ? [fromHome(wanted, home)] : [])];
  const pick = () => {
    if (!onSameMachine() || field.value !== path) return;
    const row = Array.from(group.querySelectorAll<HTMLElement>(groupRows)).find((item) =>
      !item.hasAttribute("data-disabled") && item.getAttribute("aria-disabled") !== "true" && labels.includes(rowLabel(item) ?? ""));
    if (row) {
      observer.disconnect();
      window.clearTimeout(timeout);
      row.click();
    }
  };
  const observer = new MutationObserver(pick);
  observer.observe(group, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-disabled", "aria-disabled"] });
  const timeout = window.setTimeout(() => observer.disconnect(), 5000);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, path);
  field.dispatchEvent(new Event("input", { bubbles: true }));
  pick();
  return () => {
    observer.disconnect();
    window.clearTimeout(timeout);
  };
}

/**
 * Roam's location menu is also mounted directly by built-in settings and commands. Route its local Browse row through
 * Explorer, then let Roam validate and apply the result with the same command it uses for a typed path.
 */
export function ExplorerLocationBrowse() {
  const { t } = useMessages(messages);
  const { t: codingText } = useMessages(codingMessages);
  const browse = t("browse");
  const homeLabel = t("home");
  const chooseFolder = codingText("changeFolder");
  const [project] = usePageSlot(CurrentProject);
  const defaults = useNearestDefaults(project ?? PI_WORKSPACE);
  const location = defaults.kind === "ready" ? defaults.defaults?.location : undefined;
  const devices = useThings(PI_WORKSPACE, { kind: ThisDevice });
  const device = devices.kind === "ready" ? devices.rows.at(-1) : undefined;
  const machines = useMachines(project ?? PI_WORKSPACE);
  const groupTitle = device && machines.kind === "ready" && !machines.rows.some(
    (machine) => machine.machine !== device.thing && machine.name === device.name,
  ) ? t("folderOnMachine", device.name) : undefined;
  const hold = useHeld(ProjectFolderDialog, isLocalWindowsPage() ? {} : undefined, [] as const);
  const dialog = hold.kind === "ready" ? hold.held : undefined;
  const { run, error } = useAction(dialog);
  const [activeGroup, showStatus] = useState<HTMLElement>();
  const start = location?.kind === "folder" && location.location.machine === device?.thing ? location.location.folder : undefined;

  useEffect(() => {
    if (!dialog || !groupTitle) return;
    let pending = false;
    let disposed = false;
    let stopPicking: (() => void) | undefined;
    let stopWaiting: (() => void) | undefined;
    const isLocalGroup = (group: HTMLElement) => {
      const heading = group.getAttribute("aria-labelledby");
      return heading !== null && group.isConnected && document.getElementById(heading)?.textContent === groupTitle;
    };
    const choose = (row: Element | null, event?: Event) => {
      if (!row?.matches(groupRows) || rowLabel(row) !== browse) return false;
      const group = row.closest<HTMLElement>("[data-command-group]");
      const menu = group?.closest("[data-command-menu]");
      const field = menu?.querySelector<HTMLInputElement>('input[role="combobox"]');
      if (!group || !field || !isLocalGroup(group)) return false;
      event?.preventDefault();
      event?.stopImmediatePropagation();
      if (pending) return true;
      pending = true;
      stopPicking?.();
      showStatus(group);
      const home = Array.from(group.querySelectorAll(groupRows)).find((item) => rowLabel(item) === homeLabel)
        ?.querySelector("[data-command-hint]")?.textContent ?? undefined;
      const query = field.value;
      void run((ctx) => dialog.plain.choose({ start: start ?? home, general: true }, ctx)).then((answer) => {
        pending = false;
        if (disposed || answer.kind !== "done" || !answer.value.folder || !isLocalGroup(group) || field.value !== query) return;
        if (isFullPath(answer.value.folder)) stopPicking = enterFolder(group, field, answer.value.folder, home, () => isLocalGroup(group));
      });
      return true;
    };
    const followFolderPage = () => {
      stopWaiting?.();
      const observer = new MutationObserver(() => {
        if (Array.from(document.querySelectorAll("[data-command-menu] " + groupRows)).some((row) => choose(row))) stopWaiting?.();
      });
      const timeout = window.setTimeout(() => stopWaiting?.(), 2500);
      stopWaiting = () => {
        observer.disconnect();
        window.clearTimeout(timeout);
      };
      observer.observe(document.body, { childList: true, subtree: true });
    };
    const click = (event: MouseEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      const row = event.target.closest("[data-command-row]");
      if (choose(row, event)) return;
      if ((row?.closest("[data-command-menu]") && rowLabel(row) === chooseFolder) ||
        event.target.closest("[data-coding-start-change-folder], [data-coding-project-make] [data-sessions-location]")) {
        followFolderPage();
      }
    };
    const key = (event: KeyboardEvent) => {
      if (event.isComposing || (event.key !== "Enter" && (event.key !== "Tab" || event.shiftKey))) return;
      const field = event.target;
      if (!(field instanceof HTMLInputElement) || !field.closest("[data-command-menu]")) return;
      const row = document.getElementById(field.getAttribute("aria-activedescendant") ?? "");
      if (!choose(row, event) && event.key === "Enter" && row && rowLabel(row) === chooseFolder) followFolderPage();
    };
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", key, true);
    return () => {
      disposed = true;
      stopPicking?.();
      stopWaiting?.();
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [browse, chooseFolder, dialog, groupTitle, homeLabel, run, start]);

  return error && activeGroup?.isConnected ? createPortal(<ErrorLine text={error} />, activeGroup) : null;
}
