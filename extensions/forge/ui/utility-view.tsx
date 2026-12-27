import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { Apps, useHostedRoute, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { PluginsApp } from "@earendil-works/pi-roam/v1/web/chrome";
import { CommandScopeProvider, useKeyedCommandScopes } from "@earendil-works/pi-roam/v1/web/kit";
import { createContext } from "react";

export type UtilityKind = "inbox" | "plugins";
export type UtilityPage = { utility: UtilityKind; piece: readonly string[] };

export const EmbeddedUtility = createContext(false);

export function utilityDestination(url: URL, path: string): UtilityPage | undefined {
  if (url.searchParams.has("modal")) return undefined;
  try {
    const app = url.searchParams.get("app");
    if (app === PluginsApp && (path === "/" || path.startsWith("/-/"))) {
      return { utility: "plugins", piece: path === "/" ? [] : path.slice(3).split("/").map(decodeURIComponent) };
    }
    if (app && app !== CodingApp) return undefined;
    const inbox = path.match(/^(?:\/(?:at\/)?w\/[^/]+(?:\/[^/]+)*)?\/-\/~inbox(?:\/([^/]+))?$/);
    if (inbox) return { utility: "inbox", piece: inbox[1] ? ["~inbox", decodeURIComponent(inbox[1])] : ["~inbox"] };
  } catch {
    return undefined;
  }
}

/** Host Roam's registered views so their request controls, plugin actions and permissions are retained. */
export function UtilityView({ utility, piece, onPiece, onClose }: UtilityPage & {
  onPiece: (piece: readonly string[]) => void; onClose: () => void;
}) {
  const app = useRegistry(Apps)?.byId.get(utility === "inbox" ? CodingApp : PluginsApp)?.value;
  const route = useHostedRoute(app?.route, app ? piece : [], (next) => {
    if (utility === "inbox" && next[0] !== "~inbox") onClose();
    else onPiece(next);
  });
  // The embedded app's commands must not replace the surrounding workbench's commands.
  const scope = useKeyedCommandScopes("forge-utility", [utility])(utility);
  if (!app) return null;
  return (
    <CommandScopeProvider scope={scope}>
      <EmbeddedUtility.Provider value={true}>
        <div className="forge-ui-utility-view" data-forge-utility={utility}>
          <app.component focus={null} root={null} path={[]} route={route} />
        </div>
      </EmbeddedUtility.Provider>
    </CommandScopeProvider>
  );
}
