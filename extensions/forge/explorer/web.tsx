import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AddIcon, componentOf, Components, ErrorLine, plugin, thingPage, type ThingViewProps, useAction, useComponent } from "@earendil-works/pi-roam/v1/web";
import { Kind, View } from "./contract.ts";
import { messages } from "./messages.ts";
import { Panel } from "./panel.tsx";
import css from "./panel.module.css";
const ProjectFileWrites = plugin("forge.explorer").component<Record<never, never>>("project-file-writes-v1");
const PanelState = plugin("forge.ui").component<{ kind: "loading" | "empty" | "error" | "success"; text: string }>("panel-state-v1");
export default defineFacet((_host, self) => {
	thingPage(self, Kind, {
		title: messages.message("title"),
		icon: AddIcon,
		views: [
			{ id: View, title: messages.message("title"), area: "main", component: Page, keepMounted: true, read: [] },
		],
	});
	self.contribute(Components, [componentOf(ProjectFileWrites, () => null)]);
	self.contribute(Translations, messages.translations);
});
function Page({ held, workspace }: ThingViewProps<typeof Kind, []>) {
	const State = useComponent(PanelState);
	const action = useAction(held);
	const { read, write } = held.can;
	const call: Call = async (op, path = "", text = "", version = "", mutate = false) => {
		const input = { op, path, text, version };
		if (!read || (mutate && !write)) return;
		const result = await action.run((ctx) => (mutate ? write!.apply(input, ctx) : read.query(input, ctx)));
		if (result.kind === "done") return JSON.parse(result.value);
	};
	return (
		<main className={css.frame} data-forge-panel="" aria-busy={action.pending}>
			{!read && (State ? <State kind="error" text="没有读取权限" /> : <p role="alert">没有读取权限</p>)}
			<ErrorLine text={action.error} />
			{read && <Panel workspace={workspace} call={call} writable={!!write} pending={action.pending} />}
		</main>
	);
}
export type Call = (op: string, path?: string, text?: string, version?: string, mutate?: boolean) => Promise<any>;
export type Props = { workspace: string; call: Call; writable: boolean; pending: boolean };
