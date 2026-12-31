// Speaks LSP over one transport and tracks versions of its open documents.

import { basename } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createMessageConnection, type MessageConnection } from "vscode-jsonrpc/node.js";
import type {
	CompletionItem,
	CompletionList,
	ConfigurationParams,
	Definition,
	DefinitionLink,
	Diagnostic,
	DocumentDiagnosticReport,
	Hover,
	InitializeParams,
	InitializeResult,
	Position,
	PublishDiagnosticsParams,
	ServerCapabilities,
	TextDocumentContentChangeEvent,
	TextDocumentSyncOptions,
	WorkspaceFolder,
} from "vscode-languageserver-protocol";
import type { LspLaunch } from "./lsp-provider.ts";
import { type LspTransport, openLspTransport } from "./lsp-transport.ts";

type Document = {
	text: string;
	version: number;
	diagnostics?: Diagnostic[];
};

/** Converts a local LSP file URI to a native path; other URI schemes and remote hosts are unsupported. */
export function lspPathFromUri(uri: string): string | null {
	try {
		// Godot percent-encodes the Windows drive colon, which fileURLToPath rejects.
		const url = new URL(process.platform === "win32" ? uri.replace(/^(file:\/\/\/[a-z])%3a(?=\/)/i, "$1:") : uri);
		return url.hostname ? null : fileURLToPath(url);
	} catch {
		return null;
	}
}

/** A live LSP connection with one synchronization history per document. */
export class LspClient {
	readonly #connection: MessageConnection;
	readonly #transport: LspTransport;
	readonly #folder: WorkspaceFolder;
	readonly #done = new AbortController();
	readonly #documents = new Map<string, Document>();
	#capabilities: ServerCapabilities = {};
	#sync: TextDocumentSyncOptions = {};
	#version = 0;
	#closing?: Promise<void>;

	private constructor(transport: LspTransport, rootPath: string, settings: LspLaunch["settings"]) {
		this.#transport = transport;
		this.#folder = { uri: pathToFileURL(rootPath).href, name: basename(rootPath) || rootPath };
		const connection = createMessageConnection(transport.input, transport.output);
		this.#connection = connection;
		transport.ended.addEventListener("abort", this.#transportEnded, { once: true });
		connection.onClose(() => this.#disconnect());
		connection.onError(([error]) => this.#disconnect(error));
		connection.onRequest("workspace/workspaceFolders", () => [this.#folder]);
		connection.onRequest("workspace/configuration", ({ items }: ConfigurationParams) =>
			items.map(({ section }) =>
				section === undefined || !settings || !Object.hasOwn(settings, section) ? null : settings[section],
			),
		);
		connection.onNotification("textDocument/publishDiagnostics", (params: PublishDiagnosticsParams) => {
			const path = lspPathFromUri(params.uri);
			if (path === null) return;
			const document = this.#documents.get(uriKey(pathToFileURL(path).href));
			if (document && (params.version === undefined || document.version === params.version)) {
				document.diagnostics = params.diagnostics;
			}
		});
		connection.listen();
	}

	/** Opens and initializes a server, cleaning up if initialization fails. */
	static async start(launch: LspLaunch, rootPath: string, signal: AbortSignal): Promise<LspClient> {
		const transport = await openLspTransport(launch, rootPath, signal);
		try {
			signal.throwIfAborted();
			transport.ended.throwIfAborted();
			const client = new LspClient(transport, rootPath, launch.settings);
			try {
				await client.#initialize(launch, signal);
				return client;
			} catch (error) {
				client.#disconnect(error);
				throw error;
			}
		} catch (error) {
			await transport.close().catch(() => {});
			throw error;
		}
	}

	/** Aborts when the connection can no longer serve requests. */
	get ended(): AbortSignal {
		return this.#done.signal;
	}

	/** Opens a document or synchronizes different text using the server's advertised sync mode. */
	async syncDocument(uri: string, languageId: string, text: string): Promise<void> {
		const key = uriKey(uri);
		const previous = this.#documents.get(key);
		if (previous?.text === text) return;
		const document = { text, version: ++this.#version };
		this.#documents.set(key, document);
		if (!previous && this.#sync.openClose) {
			await this.#notify("textDocument/didOpen", { textDocument: { uri, languageId, ...document } });
		} else if (previous && this.#sync.change) {
			const change: TextDocumentContentChangeEvent =
				this.#sync.change === 2
					? { range: { start: { line: 0, character: 0 }, end: endPosition(previous.text) }, text }
					: { text };
			await this.#notify("textDocument/didChange", {
				textDocument: { uri, version: document.version },
				contentChanges: [change],
			});
		}
	}

	/** Notifies a server that requested save events. */
	async save(uri: string, text: string): Promise<void> {
		const save = this.#sync.save;
		if (save)
			await this.#notify("textDocument/didSave", {
				textDocument: { uri },
				text: save === true || !save.includeText ? undefined : text,
			});
	}

	/** Closes an open document and forgets its diagnostics. */
	async closeDocument(uri: string): Promise<void> {
		if (this.#documents.delete(uriKey(uri)) && this.#sync.openClose) {
			await this.#notify("textDocument/didClose", { textDocument: { uri } });
		}
	}

	/** Returns diagnostics for the synchronized document, pulling from servers that support it. */
	async diagnostics(uri: string): Promise<readonly Diagnostic[]> {
		const document = this.#documents.get(uriKey(uri));
		if (document && this.#capabilities.diagnosticProvider && !document.diagnostics) {
			const report = await this.#request<DocumentDiagnosticReport>("textDocument/diagnostic", {
				textDocument: { uri },
			});
			if (report.kind === "full") document.diagnostics = report.items;
		}
		return document?.diagnostics ?? [];
	}

	/** Requests completion on the current document version. */
	async completion(uri: string, position: Position): Promise<CompletionList | CompletionItem[] | null> {
		return this.#capabilities.completionProvider
			? this.#request("textDocument/completion", { textDocument: { uri }, position })
			: null;
	}

	/** Requests symbol information on the synchronized document version. */
	async hover(uri: string, position: Position): Promise<Hover | null> {
		return this.#capabilities.hoverProvider
			? this.#request("textDocument/hover", { textDocument: { uri }, position })
			: null;
	}

	/** Requests definitions on the current document version. */
	async definition(uri: string, position: Position): Promise<Definition | DefinitionLink[] | null> {
		return this.#capabilities.definitionProvider
			? this.#request("textDocument/definition", { textDocument: { uri }, position })
			: null;
	}

	/** Attempts the LSP shutdown handshake and releases the transport regardless of the outcome. */
	close(): Promise<void> {
		this.#closing ??= this.#shutdown();
		return this.#closing;
	}

	async #initialize(
		{ initializationOptions, completionSnippets, startupNotifications }: LspLaunch,
		signal: AbortSignal,
	): Promise<void> {
		const params: InitializeParams = {
			processId: process.pid,
			clientInfo: { name: "Forge Editor" },
			rootUri: this.#folder.uri,
			initializationOptions,
			workspaceFolders: [this.#folder],
			capabilities: {
				general: { positionEncodings: ["utf-16"] },
				workspace: { configuration: true, workspaceFolders: true },
				textDocument: {
					diagnostic: {},
					publishDiagnostics: { versionSupport: true },
					definition: { linkSupport: true },
					hover: { contentFormat: ["markdown", "plaintext"] },
					completion: completionSnippets ? { completionItem: { snippetSupport: true } } : undefined,
				},
			},
		};
		const { capabilities } = await this.#request<InitializeResult>("initialize", params, signal, 30_000);
		// Capabilities come from the wire; no position encoding in older servers means UTF-16.
		if (capabilities.positionEncoding && capabilities.positionEncoding !== "utf-16") {
			throw new Error("forge.editor: language server does not support UTF-16 positions");
		}
		this.#capabilities = capabilities;
		const sync = capabilities.textDocumentSync;
		this.#sync = typeof sync === "number" ? { openClose: sync !== 0, change: sync } : (sync ?? {});
		await this.#notify("initialized", {}, signal);
		for (const { method, params } of startupNotifications ?? []) await this.#notify(method, params, signal);
	}

	#request<T>(method: string, params: object | null, signal = this.ended, timeout = 5_000): Promise<T> {
		return this.#bounded(
			() =>
				params === null ? this.#connection.sendRequest<T>(method) : this.#connection.sendRequest<T>(method, params),
			signal,
			timeout,
		);
	}

	#notify(method: string, params: object | null, signal = this.ended, timeout = 5_000): Promise<void> {
		return this.#bounded(
			() =>
				params === null ? this.#connection.sendNotification(method) : this.#connection.sendNotification(method, params),
			signal,
			timeout,
		);
	}

	async #bounded<T>(send: () => Promise<T>, signal: AbortSignal, timeout: number): Promise<T> {
		const deadline = AbortSignal.timeout(timeout);
		const stop = AbortSignal.any([this.ended, signal, deadline]);
		stop.throwIfAborted();
		let abort: () => void = () => {};
		const interrupted = new Promise<never>((_, reject) => {
			abort = () => reject(stop.reason);
			stop.addEventListener("abort", abort, { once: true });
		});
		try {
			return await Promise.race([interrupted, send()]);
		} finally {
			stop.removeEventListener("abort", abort);
			// Disposing releases pending JSON-RPC responses even if the server never answers.
			if (deadline.aborted) this.#disconnect(deadline.reason);
		}
	}

	async #shutdown(): Promise<void> {
		if (!this.ended.aborted) {
			try {
				await this.#request("shutdown", null, this.ended, 1_000);
				await this.#notify("exit", null, this.ended, 1_000);
			} catch {
				// The transport can already be gone, or the server can ignore shutdown.
			}
		}
		this.#disconnect();
		await this.#transport.close();
	}

	#transportEnded = () => this.#disconnect(this.#transport.ended.reason);

	#disconnect(reason?: unknown): void {
		if (this.ended.aborted) return;
		this.#transport.ended.removeEventListener("abort", this.#transportEnded);
		this.#done.abort(reason);
		this.#connection.dispose();
	}
}

function uriKey(uri: string): string {
	return process.platform === "win32"
		? uri.replace(/^file:\/\/\/[a-z](?=:)/i, (prefix) => `file:///${prefix.at(-1)?.toUpperCase()}`)
		: uri;
}

function endPosition(text: string): Position {
	let line = 0;
	let start = 0;
	for (let index = 0; index < text.length; index++) {
		const code = text.charCodeAt(index);
		if (code === 10 || code === 13) {
			if (code === 13 && text.charCodeAt(index + 1) === 10) index++;
			line++;
			start = index + 1;
		}
	}
	return { line, character: text.length - start };
}
