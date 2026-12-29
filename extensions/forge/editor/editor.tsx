// Project editor tabs. The host supplies file access and open requests.

import { Button, Tabs } from "@earendil-works/elanor-react";
import { lastName } from "@earendil-works/pi-roam/v1";
import { CommandScope, useCommand, useMessages } from "@earendil-works/pi-roam/v1/web";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import styles from "./editor.module.css";
import type { EditorClient, EditorLocation, EditorOpenRequest } from "./editor-client.ts";
import { SaveEditorFile } from "./editor-commands.ts";
import { FileBuffer } from "./file-buffer.ts";
import { FileSurface } from "./file-surface.tsx";
import { messages } from "./messages.ts";

type OpenLocation = Pick<EditorOpenRequest, "path" | "line" | "column">;
type OpenTab = { readonly buffer: FileBuffer; readonly location: OpenLocation };
type TabsState = { readonly entries: readonly OpenTab[]; readonly selected?: string };

export type ForgeEditorProps = {
	readonly client: EditorClient;
	readonly openRequest?: EditorOpenRequest;
	readonly embedded?: boolean;
	/** Save slot in the host's tab row, used while only its own file is open. */
	readonly saveTarget?: HTMLElement | null;
	readonly onOpenDefinition?: (location: EditorLocation) => void;
};

/** Edits project files; one embedded file can use its host's tabs instead of a duplicate tab strip. */
export function ForgeEditor({ client, openRequest, embedded, saveTarget, onOpenDefinition }: ForgeEditorProps) {
	const { t } = useMessages(messages);
	const paneShown = usePaneShown();
	const [tabs, setTabs] = useState<TabsState>({ entries: [] });
	const clientRef = useRef(client);
	useLayoutEffect(() => {
		clientRef.current = client;
	}, [client]);
	const open = useCallback((location: OpenLocation) => {
		setTabs(({ entries }) => {
			const existing = entries.find(({ buffer }) => buffer.path === location.path);
			return {
				entries: existing
					? entries.map((entry) => (entry === existing ? { ...entry, location } : entry))
					: [...entries, { buffer: new FileBuffer(location.path, () => clientRef.current), location }],
				selected: location.path,
			};
		});
	}, []);
	const path = openRequest?.path;
	const line = openRequest?.line;
	const column = openRequest?.column;
	const request = openRequest?.id;
	useEffect(() => {
		if (path !== undefined && request !== undefined) open({ path, line, column });
	}, [path, line, column, request, open]);
	const close = useCallback((path: string) => {
		setTabs(({ entries, selected }) => {
			const index = entries.findIndex(({ buffer }) => buffer.path === path);
			const remaining = entries.filter(({ buffer }) => buffer.path !== path);
			return {
				entries: remaining,
				selected: selected === path ? (remaining[index] ?? remaining[index - 1])?.buffer.path : selected,
			};
		});
	}, []);
	const subscribeDirty = useCallback(
		(listener: () => void) => {
			const close = tabs.entries.map(({ buffer }) => buffer.subscribe(listener));
			return () => {
				for (const release of close) release();
			};
		},
		[tabs.entries],
	);
	const dirty = useSyncExternalStore(subscribeDirty, () =>
		tabs.entries.some(({ buffer }) => {
			const status = buffer.snapshot();
			return status.kind === "ready" && (status.dirty || status.saving);
		}),
	);
	useEffect(() => {
		if (!dirty) return;
		const warn = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = true;
		};
		window.addEventListener("beforeunload", warn);
		return () => window.removeEventListener("beforeunload", warn);
	}, [dirty]);
	const selectedBuffer = tabs.entries.find(({ buffer }) => buffer.path === tabs.selected)?.buffer;
	const singleEmbeddedFile = embedded && tabs.entries.length === 1 && tabs.selected === path;
	const externalSaveTarget = singleEmbeddedFile ? saveTarget : undefined;
	const save = selectedBuffer && <SaveButton buffer={selectedBuffer} active={paneShown} />;
	return (
		<CommandScope>
			<Tabs.Root
				className={styles.editor}
				data-forge-editor-dirty={dirty ? "" : undefined}
				value={tabs.selected ?? null}
				onValueChange={(selected) => {
					const entry = tabs.entries.find(({ buffer }) => buffer.path === selected);
					if (entry) setTabs({ ...tabs, selected: entry.buffer.path });
				}}
			>
				{externalSaveTarget
					? paneShown && createPortal(save, externalSaveTarget)
					: tabs.entries.length > 0 && (
							<div className={styles.header}>
								<Tabs.List className={styles.tabs} aria-label={t("files")}>
									{tabs.entries.map(({ buffer }) => (
										<EditorTab key={buffer.path} buffer={buffer} />
									))}
								</Tabs.List>
								<span className={styles.tools}>{save}</span>
							</div>
						)}
				{tabs.entries.length === 0 && <p className={styles.notice}>{t("empty")}</p>}
				{tabs.entries.map(({ buffer, location }) => (
					<Tabs.Panel key={buffer.path} value={buffer.path} keepMounted className={styles.panel}>
						<FileTab
							buffer={buffer}
							location={location}
							client={client}
							active={paneShown && tabs.selected === buffer.path}
							onOpenDefinition={onOpenDefinition ?? open}
							close={singleEmbeddedFile ? undefined : close}
						/>
					</Tabs.Panel>
				))}
			</Tabs.Root>
		</CommandScope>
	);
}

function SaveButton({ buffer, active }: { buffer: FileBuffer; active: boolean }) {
	const { t } = useMessages(messages);
	const status = useSyncExternalStore(buffer.subscribe, buffer.snapshot);
	const saving = status.kind === "ready" && status.saving;
	const save = () => {
		const current = buffer.snapshot();
		if (current.kind === "ready" && current.dirty && current.conflict === undefined) void buffer.save(current.base);
	};
	useCommand(SaveEditorFile, active ? save : undefined);
	return (
		<Button
			aria-label={t(saving ? "saving" : "save")}
			title={t(saving ? "saving" : "save")}
			density="compact"
			hierarchy="tertiary"
			onClick={save}
			disabled={status.kind !== "ready" || !status.dirty || saving || status.conflict !== undefined}
		>
			<svg
				aria-hidden="true"
				width="16"
				height="16"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
			>
				<path d="M4 4h13l3 3v13H4z M8 4v6h8V4 M8 20v-6h8v6" />
			</svg>
		</Button>
	);
}

function EditorTab({ buffer }: { buffer: FileBuffer }) {
	const { t } = useMessages(messages);
	const status = useSyncExternalStore(buffer.subscribe, buffer.snapshot);
	const dirty = status.kind === "ready" && status.dirty;
	const name = lastName(buffer.path);
	return (
		<Tabs.Tab
			className={styles.tab}
			value={buffer.path}
			title={buffer.path}
			aria-label={dirty ? t("unsaved", name) : name}
		>
			{dirty && <span className={styles.dirty} aria-hidden="true" />}
			{name}
		</Tabs.Tab>
	);
}

function FileTab({
	buffer,
	location,
	client,
	active,
	onOpenDefinition,
	close,
}: {
	buffer: FileBuffer;
	location: OpenLocation;
	client: EditorClient;
	active: boolean;
	onOpenDefinition: (location: EditorLocation) => void;
	close?: (path: string) => void;
}) {
	const { t } = useMessages(messages);
	const status = useSyncExternalStore(buffer.subscribe, buffer.snapshot);
	useEffect(() => buffer.mount(), [buffer]);
	const watch = client.subscribe;
	useEffect(() => {
		if (!active) return;
		const refresh = () => {
			if (document.visibilityState !== "hidden") void buffer.refresh();
		};
		const unsubscribe = watch?.(buffer.path, refresh);
		const interval = watch ? undefined : window.setInterval(refresh, 5_000);
		window.addEventListener("focus", refresh);
		document.addEventListener("visibilitychange", refresh);
		void buffer.refresh();
		return () => {
			unsubscribe?.();
			window.clearInterval(interval);
			window.removeEventListener("focus", refresh);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, [active, buffer, watch]);
	if (status.kind === "ready")
		return (
			<FileSurface
				buffer={buffer}
				status={status}
				active={active}
				location={location}
				canDefine={client.definition !== undefined}
				onOpenDefinition={onOpenDefinition}
				close={close}
			/>
		);
	return (
		<div className={styles.notice}>
			<output>{t(status.kind)}</output>
			{status.kind !== "loading" && (
				<Button density="compact" hierarchy="tertiary" onClick={() => void buffer.refresh()}>
					{t("retry")}
				</Button>
			)}
			{close && (
				<Button density="compact" hierarchy="tertiary" onClick={() => close(buffer.path)}>
					{t("close", lastName(buffer.path))}
				</Button>
			)}
		</div>
	);
}
