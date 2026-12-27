import { lastName, type SessionId, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type SidePartToken, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { FilePane } from "@earendil-works/pi-roam/v1/web/files";
import { type SessionSide, type SideOpenOptions, SessionParts, SessionSideProvider, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useLayoutEffect, useMemo, useRef } from "react";
import type { DockZone } from "./dock-splitter.tsx";
import { type ChatFile, useProjectTabs } from "./project-tabs.tsx";

/** Routes resolved file chips through the dock while preserving the session's other side views. */
export function ChatFileLinks({ session, workspace, destination, onOpenFile, children }: {
  session: SessionId; workspace?: WorkspaceId; destination: DockZone; onOpenFile?: () => void; children: ReactNode;
}) {
  const side = useSessionSide();
  const parts = useRegistry(SessionParts);
  const hasFilePane = parts?.some(({ part }) => part === FilePane.part);
  const { open } = useProjectTabs(workspace, destination);
  const opener = useRef<(file: ChatFile) => void>(() => {});
  useLayoutEffect(() => {
    opener.current = (file) => {
      open({ ...file, kind: "session-file", id: `session-file:${file.session}:${file.machine}:${file.path}`, title: lastName(file.path) });
      onOpenFile?.();
    };
    return () => { opener.current = () => {}; };
  }, [open, onOpenFile]);
  const links = useMemo<SessionSide | undefined>(() => {
    if (!side || !workspace || !hasFilePane) return side;
    return {
      ...side,
      linkLocalFiles: true,
      open<V>(entry: SidePartToken<V> | ThingId, value?: V | SideOpenOptions, options?: SideOpenOptions) {
        if (typeof entry === "string") return side.open(entry, value as SideOpenOptions | undefined);
        if (entry.part === FilePane.part && value !== undefined && options?.focus !== false) {
          // Matching the part name identifies the value's native FilePane token.
          const spot = value as Omit<ChatFile, "session">;
          opener.current({ session, ...spot });
        } else side.open(entry, value as V | undefined, options);
      },
    };
  }, [side, workspace, hasFilePane, session]);
  return <SessionSideProvider value={links}>{children}</SessionSideProvider>;
}

