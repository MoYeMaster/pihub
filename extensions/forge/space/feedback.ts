// Match the public forge.ui Web service by name; this folder is also an independent install source.
import { plugin, useRegistry } from "@earendil-works/pi-roam/v1/web";

const service = plugin("forge.ui").registry<never, {
	readonly confirm: (text: string) => Promise<boolean>;
}>("feedback", { version: 1 });

export function useConfirmation() {
	return useRegistry(service)?.confirm ?? window.confirm.bind(window);
}
