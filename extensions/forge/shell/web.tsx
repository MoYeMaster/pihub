import { Guide, Tile, Insert, guide, Shortcut } from "./guide.tsx";
import { app } from "./plugin.ts";
import { appView } from "@earendil-works/pi-roam/v1/web";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { FilesPane } from "@earendil-works/pi-roam/v1/web/files";
import { TerminalsPane } from "@earendil-works/pi-roam/v1/web/terminals";
import { ChangesPaneToken } from "@earendil-works/pi-roam/v1/web/vcs";
import { plugin, useRegistry, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import {
	useSessionSide,
	SessionParts,
	sidePart,
	type SessionPartProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AddIcon, thingPage, type ThingViewProps } from "@earendil-works/pi-roam/v1/web";
import { Kind, View } from "./contract.ts";
import { messages } from "./messages.ts";
import { Panel } from "./panel.tsx";
import css from "./panel.module.css";

const shellSide = plugin("forge.shell").sidePart<undefined>("workbench");

export default defineFacet((_host, self) => {
	appView(self, { id: guide, title: messages.message("guide"), icon: AddIcon, component: Guide });
	homePart(self, { slot: "tile", part: app.id("guide"), component: Tile });
	composerPart(self, { slot: "below", part: app.id("context"), component: Insert });
	self.contribute(SessionParts, [
		sidePart({
			token: shellSide,
			title: messages.message("title"),
			icon: AddIcon,
			component: SessionPanel,
		}),
	]);
	thingPage(self, Kind, {
		title: messages.message("title"),
		icon: AddIcon,
		views: [{ id: View, title: messages.message("title"), area: "main", component: Page, read: [] }],
	});
	self.contribute(Translations, messages.translations);
});
function Page({ held, workspace }: ThingViewProps<typeof Kind, []>) {
	return (
		<main className={css.frame}>
			<Shortcut />
			{held.can.read ? <Panel workspace={workspace} /> : <p>无查看权限</p>}
		</main>
	);
}

function SessionPanel({ session }: Pick<SessionPartProps, "session">) {
	const side = useSessionSide();
	const parts = useRegistry(SessionParts);
	const shows = (name: string) => parts?.some((part) => part.slot === "side" && part.part === name);
	const h = useWorkspace(session, ["info"] as const);
	const info = h.kind === "ready" ? h.held.data.info : undefined;
	return (
		<main className={css.frame}>
			<Shortcut />
			{side && (
				<header>
					{shows(FilesPane.part) && <button onClick={() => side.open(FilesPane, undefined)}>会话文件</button>}
					{shows(ChangesPaneToken.part) && <button onClick={() => side.open(ChangesPaneToken, undefined)}>会话变更</button>}
					{shows(TerminalsPane.part) && <button onClick={() => side.open(TerminalsPane, undefined)}>会话终端</button>}
				</header>
			)}
			{info?.present && info.parent && <Panel workspace={info.parent} />}
		</main>
	);
}
