// Forge's cross-project activity view, drawn by Coding's native rail sections.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { RailModel } from "@earendil-works/pi-roam/v1/web/coding";
import { type MouseEvent, useMemo } from "react";
import styles from "./rail-project-browser.module.css";

const browserSections = new Set(["pi.coding.pinned-section", "pi.coding.places", "pi.coding.archive-section"]);

/** Browse all projects from the rail root without changing the active project when a row expands. */
export function RailProjectBrowser({ model, openSession }: {
  model: RailModel;
  openSession: (session: WorkspaceId, title: string, workspace: WorkspaceId) => boolean;
}) {
  // Show content with views, not configuration. Keep Coding's selection, routes and persisted folds.
  const browserModel = useMemo<RailModel>(() => ({
    ...model,
    thingsShown: "content",
    folds: model.holdsOwn,
    look(row) {
      const look = model.look(row);
      return look.lead === "disclosure" ? { ...look, lead: look.mark ? "none" : "icon" } : look;
    },
  }), [model]);
  const sections = model.sections.filter(({ part }) => browserSections.has(part));

  function onClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey ||
      event.metaKey || event.shiftKey || !(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>("a[data-coding-row]");
    if (!link || !event.currentTarget.contains(link) ||
      link.closest("[data-coding-item]")?.getAttribute("data-coding-item-of") !== "session") return;
    // Coding writes both IDs and the name to these markers. Other links keep their native routes.
    const workspace = link.closest<HTMLElement>("[data-coding-level]")?.dataset.codingLevel as WorkspaceId | undefined;
    const session = link.dataset.codingRow as WorkspaceId | undefined;
    const title = link.querySelector("[data-coding-row-name]")?.textContent;
    if (workspace && session && title != null && openSession(session, title, workspace)) event.preventDefault();
  }

  return (
    <div className={styles.browser} data-forge-project-browser="" onClickCapture={onClickCapture}>
      {sections.map(({ part, component: Section }) => (
        <section className={styles.section} data-coding-section={part} key={part}>
          <Section model={browserModel} root={model.root} />
        </section>
      ))}
    </div>
  );
}
