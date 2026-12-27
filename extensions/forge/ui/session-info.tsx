import { HoverTip } from "./tooltip.tsx";
import { sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { InfoIcon, Menu, useRegistry, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { SessionHere } from "@earendil-works/pi-roam/v1/web/coding";
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { openSettings } from "./settings-window.tsx";

export const sessionInfoPart = "pi.debug.session-info";

export function SessionInfo({ session, openDetails }: { session: WorkspaceId; openDetails?: () => void }) {
  const held = useWorkspace(session, ["info"] as const);
  const parts = useRegistry(SessionParts);
  const info = held.kind === "ready" ? held.held.data.info : undefined;
  const detailed = parts?.some((part) => part.slot === "side" && part.part === sessionInfoPart);
  return (
    <>
      <Menu.Root>
        <HoverTip text="会话信息"><Menu.Trigger className="forge-ui-icon" aria-label="会话信息"><InfoIcon /></Menu.Trigger></HoverTip>
        <Menu.Portal>
          <Menu.Positioner align="end" sideOffset={6}>
            <Menu.Popup className="forge-ui-popup">
              <Menu.Group>
                <Menu.GroupLabel>{info?.name || "会话信息"}</Menu.GroupLabel>
                {detailed && openDetails && <Menu.Item onClick={openDetails}>详细会话信息</Menu.Item>}
                <Menu.Item onClick={() => openSettings({ kind: "workspace", workspace: session })}>会话设置</Menu.Item>
              </Menu.Group>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <SessionHere session={sessionOf(session)} />
    </>
  );
}
