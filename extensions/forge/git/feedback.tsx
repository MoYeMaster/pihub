// Match the public forge.ui Web service by name; this folder is also an independent install source.
import { Tooltip } from "@earendil-works/elanor-react";
import type { ReactElement, ReactNode } from "react";
import { plugin, useComponent, useRegistry } from "@earendil-works/pi-roam/v1/web";

type Feedback = {
	readonly confirm: (text: string) => Promise<boolean>;
	readonly notify: (kind: "success" | "error", text: string) => void;
};
const service = plugin("forge.ui").registry<never, Feedback>("feedback", { version: 1 });
const standalone: Feedback = {
	confirm: async (text) => window.confirm(text),
	notify: (kind, text) => { if (kind === "error") window.alert(text); },
};

export function useFeedback() {
	return useRegistry(service) ?? standalone;
}

const ForgeTip = plugin("forge.ui").component<{ text: ReactNode; children: ReactElement; side?: "inline-end" }>("tooltip-v1");
export function IconTip({ label, children }: { label: string; children: ReactElement }) {
	const Tip = useComponent(ForgeTip);
	if (Tip) return <Tip text={label}>{children}</Tip>;
	return <Tooltip.Root><Tooltip.Trigger render={children} /><Tooltip.Portal><Tooltip.Positioner>
		<Tooltip.Popup data-forge-tooltip="">{label}</Tooltip.Popup>
	</Tooltip.Positioner></Tooltip.Portal></Tooltip.Root>;
}
