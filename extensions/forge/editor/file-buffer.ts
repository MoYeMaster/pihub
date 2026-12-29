// One tab's buffer, disk revision and in-flight file operations.

import { isolateHistory, redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { diff } from "@codemirror/merge";
import { type Annotation, type EditorState, type Text, Transaction } from "@codemirror/state";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import { type DiskVersion, diskVersion, reconcile } from "./buffer.ts";
import type { EditorClient } from "./editor-client.ts";
import { editorState } from "./editor-view.ts";

export type ReadyBuffer = {
	readonly kind: "ready";
	readonly base: DiskVersion;
	readonly conflict?: DiskVersion;
	readonly dirty: boolean;
	readonly undoable: boolean;
	readonly redoable: boolean;
	readonly saving: boolean;
	readonly failure?: "saveFailed" | "refreshFailed";
};

type Status = ReadyBuffer | { readonly kind: "loading" | "missing" | "readFailed" };

/** Keeps the CodeMirror state (including history) independently of its live DOM view. */
export class FileBuffer {
	readonly path: string;
	readonly client: () => EditorClient;
	state: EditorState | undefined;
	view: EditorView | undefined;
	#status: Status = { kind: "loading" };
	#listeners = new Set<() => void>();
	#documentListeners = new Set<(doc: Text) => void>();
	#read = 0;
	#reading = false;
	#readAgain = false;
	#mounted = false;

	constructor(path: string, client: () => EditorClient) {
		this.path = path;
		this.client = client;
	}

	/** Connects React to status changes, not to each keystroke or caret move. */
	subscribe = (listener: () => void) => {
		this.#listeners.add(listener);
		return () => {
			this.#listeners.delete(listener);
		};
	};

	snapshot = () => this.#status;

	/** Watches text changes, including disk reloads and history changes with no source view. */
	subscribeDocument(listener: (doc: Text) => void): () => void {
		this.#documentListeners.add(listener);
		return () => {
			this.#documentListeners.delete(listener);
		};
	}

	/** Applies a visual edit only to the source version it was based on. */
	editMarkdown(expected: Text, markdown: string): void {
		const state = this.state;
		if (this.view || !state || state.doc !== expected) return;
		const changes = diff(expected.toString(), markdown, { scanLimit: 500, timeout: 25 }).map(
			({ fromA, toA, fromB, toB }) => ({ from: fromA, to: toA, insert: markdown.slice(fromB, toB) }),
		);
		if (changes.length) this.#dispatch(state.update({ changes, userEvent: "input" }));
	}

	/** Reverses an edit from either editing surface, using the shared buffer history. */
	undo(): boolean {
		const state = this.state;
		return state ? undo({ state, dispatch: (transaction) => this.#dispatch(transaction) }) : false;
	}

	/** Reapplies an edit from either editing surface, using the shared buffer history. */
	redo(): boolean {
		const state = this.state;
		return state ? redo({ state, dispatch: (transaction) => this.#dispatch(transaction) }) : false;
	}

	/** Starts the tab's lifetime, and invalidates reads on close. */
	mount(): () => void {
		this.#mounted = true;
		return () => {
			this.#mounted = false;
			this.#read++;
			this.#reading = false;
			this.#readAgain = false;
		};
	}

	/** Reads the current disk revision and keeps unsaved text when the file changed outside the editor. */
	async refresh(): Promise<void> {
		if (!this.#mounted || (this.#status.kind === "ready" && this.#status.saving)) return;
		if (this.#reading) {
			this.#readAgain = true;
			return;
		}
		const read = ++this.#read;
		this.#reading = true;
		try {
			const latest = diskVersion(await this.client().read(this.path));
			if (read === this.#read) this.#onRead(latest);
		} catch {
			if (read !== this.#read) return;
			const status = this.#status;
			if (status.kind !== "ready") this.#set({ kind: "readFailed" });
			else if (status.failure === undefined) this.#set({ ...status, failure: "refreshFailed" });
		} finally {
			if (read === this.#read) {
				this.#reading = false;
				if (this.#readAgain) {
					this.#readAgain = false;
					void this.refresh();
				}
			}
		}
	}

	/** Saves either to the base revision or, by explicit choice, to the observed conflict revision. */
	async save(expected: DiskVersion): Promise<void> {
		const status = this.#status;
		const doc = this.state?.doc;
		if (status.kind !== "ready" || status.saving || !doc || expected !== (status.conflict ?? status.base)) return;
		const separator = expected.revision === null ? status.base.separator : expected.separator;
		// An earlier read may finish after the write and report our own old revision as an external edit.
		this.#read++;
		this.#reading = false;
		this.#readAgain = false;
		this.#set({ ...status, saving: true, failure: undefined });
		try {
			const result = await this.client().write(
				this.path,
				doc.sliceString(0, doc.length, separator),
				expected.revision,
			);
			if (!this.#mounted) return;
			const current = this.#status;
			if (current.kind !== "ready") return;
			if (result.kind === "saved") {
				this.#set({
					...current,
					base: { doc, separator, revision: result.revision },
					conflict: undefined,
					saving: false,
					dirty: !this.state?.doc.eq(doc),
				});
			} else {
				this.#set({ ...current, conflict: diskVersion(result.current), saving: false });
			}
		} catch {
			const current = this.#status;
			if (this.#mounted && current.kind === "ready") this.#set({ ...current, saving: false, failure: "saveFailed" });
		}
	}

	/** Takes the exact disk version being displayed. A replacement can be undone as one step. */
	takeDisk(disk: DiskVersion): void {
		const status = this.#status;
		if (status.kind !== "ready" || status.saving || status.conflict !== disk) return;
		if (disk.revision === null) {
			this.state = undefined;
			this.#set({ kind: "missing" });
			return;
		}
		this.#replace(disk, [isolateHistory.of("full")]);
	}

	#onRead(disk: DiskVersion): void {
		const status = this.#status;
		if (status.kind !== "ready") {
			if (disk.revision === null) {
				if (status.kind !== "missing") this.#set({ kind: "missing" });
				return;
			}
			this.state = editorState(disk.doc, this.path, this.client, (update) => this.#update(update));
			this.#set({ kind: "ready", base: disk, dirty: false, undoable: false, redoable: false, saving: false });
			return;
		}
		if (!this.state) return;
		const next = reconcile(status.base, this.state.doc, disk);
		const failure = status.failure === "refreshFailed" ? undefined : status.failure;
		switch (next.kind) {
			case "reload":
				this.#replace(disk, [Transaction.addToHistory.of(false)]);
				break;
			case "unchanged":
				if (status.conflict || failure !== status.failure) this.#set({ ...status, conflict: undefined, failure });
				break;
			case "conflict":
				if (status.conflict?.revision !== disk.revision || failure !== status.failure) {
					this.#set({ ...status, conflict: disk, failure });
				}
		}
	}

	#replace(base: DiskVersion, annotations: readonly Annotation<unknown>[]): void {
		const status = this.#status;
		const state = this.state;
		if (status.kind !== "ready" || !state) return;
		// Install the new baseline before notifying listeners about the replacement transaction.
		this.#status = { ...status, base, conflict: undefined, dirty: false, failure: undefined };
		if (!state.doc.eq(base.doc)) {
			// Applying changed ranges lets CodeMirror map a caret outside the edits instead of moving it to the start.
			const changes = diff(state.doc.toString(), base.doc.toString(), { scanLimit: 500, timeout: 25 }).map(
				({ fromA, toA, fromB, toB }) => ({ from: fromA, to: toA, insert: base.doc.slice(fromB, toB) }),
			);
			this.#dispatch(state.update({ changes, annotations }));
		}
		this.#set({
			...this.#status,
			undoable: undoDepth(this.state ?? state) > 0,
			redoable: redoDepth(this.state ?? state) > 0,
		});
	}

	#dispatch(transaction: Transaction): void {
		if (this.view) this.view.dispatch(transaction);
		else this.#update(transaction);
	}

	#update({ state, docChanged }: Pick<ViewUpdate, "state" | "docChanged">): void {
		this.state = state;
		if (!docChanged) return;
		const status = this.#status;
		if (status.kind !== "ready") return;
		const dirty = !state.doc.eq(status.base.doc);
		const undoable = undoDepth(state) > 0;
		const redoable = redoDepth(state) > 0;
		if (dirty !== status.dirty || undoable !== status.undoable || redoable !== status.redoable) {
			this.#set({ ...status, dirty, undoable, redoable });
		}
		for (const listener of this.#documentListeners) listener(state.doc);
	}

	#set(status: Status): void {
		this.#status = status;
		for (const listener of this.#listeners) listener();
	}
}
