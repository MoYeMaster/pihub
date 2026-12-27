import { defineFacet, type ThingId, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AddIcon, ErrorLine, plugin, type RouteShape, thingPage, type ThingViewProps, useAction, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import { Kind, View } from "./contract.ts";
import { messages } from "./messages.ts";
import { Panel } from "./panel.tsx";
import css from "./panel.module.css";

type TerminalRoute = { kind: "new" | "terminal"; id: string } | undefined;
const terminalRoute: RouteShape<TerminalRoute> = {
	parse: (segments) => ({
		value: (segments[0] === "new" || segments[0] === "terminal") && segments[1]
			? { kind: segments[0], id: segments[1] } : undefined,
		inner: [],
	}),
	format: (request) => request ? [request.kind, request.id] : [],
};
const RuntimeLaunch = plugin("forge.runtime").pageSlot("launch-request", {
	initial: null as { workspace: WorkspaceId; thing: ThingId; id: string } | null,
});
export default defineFacet((_host, self) => {
	thingPage(self, Kind, {
		title: messages.message("title"),
		icon: AddIcon,
		views: [{ id: View, title: messages.message("title"), area: "main", component: Page, read: [], route: terminalRoute }],
	});
	self.contribute(Translations, messages.translations);
});
function Page({ held, thing, workspace, route }: ThingViewProps<typeof Kind, [], TerminalRoute>) {
	const action = useAction(held);
	const launch = useAction(held);
	const { read, write } = held.can;
	const [requested, consume] = usePageSlot(RuntimeLaunch);
	const started = useRef<string | undefined>(undefined);
	const latest = useRef(route.value);
	latest.current = route.value;
	useEffect(() => {
		const request = route.value;
		if (request?.kind !== "new" || !write || launch.pending || started.current === request.id) return;
		if (requested?.id !== request.id || requested.workspace !== workspace || requested.thing !== thing) return;
		started.current = request.id;
		consume(null);
		route.replace(undefined);
		void launch.run(async (ctx) => {
			const reply: { id?: string } = JSON.parse(await write.apply({ op: "open", path: "", text: "", version: "" }, ctx));
			return reply.id;
		}).then((result) => {
			if (result.kind === "done" && result.value && latest.current?.kind !== "new")
				route.replace({ kind: "terminal", id: result.value });
		});
	}, [route.value, route.replace, launch.pending, launch.run, write, requested, consume, workspace, thing]);
	const call: Call = async (op, path = "", text = "", version = "", mutate = false) => {
		const input = { op, path, text, version };
		if (!read || (mutate && !write)) return;
		const result = await action.run((ctx) => (mutate ? write!.apply(input, ctx) : read.query(input, ctx)));
		if (result.kind === "done") return JSON.parse(result.value);
	};
	return (
		<main className={css.frame}>
			<ErrorLine text={action.error} />
			<ErrorLine text={launch.error} />
			<Panel workspace={workspace} call={call} writable={!!write} pending={action.pending}
				opened={route.value?.kind === "terminal" ? route.value.id : undefined} />
		</main>
	);
}
export type Call = (op: string, path?: string, text?: string, version?: string, mutate?: boolean) => Promise<any>;
export type Props = {
	workspace: import("@earendil-works/pi-roam/v1").WorkspaceId;
	call: Call;
	writable: boolean;
	pending: boolean;
	opened?: string;
};
