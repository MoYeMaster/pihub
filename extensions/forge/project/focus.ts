import { useMe } from "@earendil-works/pi-roam/v1/web";
import { useCallback } from "react";

declare global {
	interface Window {
		__forgeFocusV1?: Map<string, { at: number; text: string }>;
	}
}

export function useCapture(workspace: string, label: string) {
	const me = useMe();
	const person = me?.kind === "person" ? me.person : undefined;
	return useCallback(
		(data: unknown) => {
			if (!person) return;
			const key = `${person}/${workspace}/${label}`;
			window.__forgeFocusV1 ??= new Map();
			const cache = window.__forgeFocusV1;
			if (data) {
				const item = { at: Date.now(), text: JSON.stringify(data) };
				cache.set(key, item);
				setTimeout(() => {
					if (cache.get(key) === item) cache.delete(key);
				}, 600000);
			} else cache.delete(key);
			window.dispatchEvent(new Event("forge-focus-v1"));
		},
		[person, workspace, label],
	);
}
