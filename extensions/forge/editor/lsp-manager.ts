// Resolves trusted providers and leases language servers and documents on demand.

import { extname, isAbsolute, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type {
	CompletionItem,
	CompletionList,
	Definition,
	DefinitionLink,
	Diagnostic,
	Hover,
	Position,
} from "vscode-languageserver-protocol";
import { LspClient } from "./lsp-client.ts";
import type { LspProject, LspProvider } from "./lsp-provider.ts";

/** An admitted document and workspace on this device, optionally isolated by caller. */
export interface LspPath {
	workspacePath: string;
	path: string;
	scope?: string;
}

/** The complete text to synchronize before using a document. */
export type LspDocument = LspPath & { text: string };

/** A UTF-16 position in the supplied text, with zero-based line and character. */
export type LspPosition = LspDocument & { position: Position };

/** The live trusted registry and optional installer for an allowlisted file extension. */
export interface LspManagerOptions {
	providers(): Iterable<LspProvider>;
	installProvider?(extension: string, signal: AbortSignal): Promise<void>;
}

type DocumentLease = { tail: Promise<void>; timer?: ReturnType<typeof setTimeout> };
type Session = {
	provider: WeakRef<LspProvider>;
	controller: AbortController;
	documents: Map<string, DocumentLease>;
	ready: Promise<LspClient>;
	client?: LspClient;
	closing?: Promise<void>;
};
type Workspace = {
	scope: string;
	path: string;
	controller: AbortController;
	languages: Map<string, Map<string, Session>>;
	active: number;
};

const DOCUMENT_IDLE_MS = 60_000;

/** Owns isolated LSP sessions and serializes sync plus semantic calls for each open URI. */
export class LspManager {
	readonly #options: LspManagerOptions;
	readonly #scopes = new Map<string, Map<string, Workspace>>();
	readonly #installing = new Map<string, Promise<void>>();
	readonly #closing = new Set<Promise<void>>();
	#installEpoch = new AbortController();
	#disposed = false;

	constructor(options: LspManagerOptions) {
		this.#options = options;
	}

	/** Opens a document or synchronizes its current text. */
	async open(input: LspDocument): Promise<void> {
		await this.#use(input, undefined, async () => {});
	}

	/** Synchronizes a document's current text, reopening after an idle close if necessary. */
	change(input: LspDocument): Promise<void> {
		return this.open(input);
	}

	/** Synchronizes and sends a save notification if the server requested it. */
	async save(input: LspDocument): Promise<void> {
		await this.#use(input, undefined, (client, uri) => client.save(uri, input.text));
	}

	/** Notifies servers already using this document, without installing or starting one. */
	async saveIfRunning(input: LspDocument): Promise<void> {
		const workspace = this.#scopes.get(input.scope ?? "")?.get(input.workspacePath);
		if (!workspace) return;
		const uri = pathToFileURL(input.path).href;
		const pending: Promise<void>[] = [];
		for (const [language, roots] of workspace.languages) {
			for (const [root, session] of roots) {
				if (!session.client || !session.documents.has(uri)) continue;
				pending.push(
					this.#run(workspace, language, root, session, uri, async (client) => {
						await client.syncDocument(uri, language, input.text);
						session.controller.signal.throwIfAborted();
						await client.save(uri, input.text);
					}),
				);
			}
		}
		await Promise.all(pending);
	}

	/** Synchronizes and returns diagnostics available for the supplied text. */
	diagnostics(input: LspDocument): Promise<readonly Diagnostic[]> {
		return this.#use(input, [], (client, uri) => client.diagnostics(uri));
	}

	/** Synchronizes and requests completion without another call changing this URI in between. */
	completion(input: LspPosition): Promise<CompletionList | CompletionItem[] | null> {
		return this.#use(input, null, (client, uri) => client.completion(uri, input.position));
	}

	/** Synchronizes and requests symbol information without another call changing the document. */
	hover(input: LspPosition): Promise<Hover | null> {
		return this.#use(input, null, (client, uri) => client.hover(uri, input.position));
	}

	/** Synchronizes and requests definitions without another call changing this URI in between. */
	definition(input: LspPosition): Promise<Definition | DefinitionLink[] | null> {
		return this.#use(input, null, (client, uri) => client.definition(uri, input.position));
	}

	/** Releases this document if open, without resolving or starting a server. */
	async close(input: LspPath): Promise<void> {
		const workspace = this.#scopes.get(input.scope ?? "")?.get(input.workspacePath);
		if (!workspace) return;
		const uri = pathToFileURL(input.path).href;
		const pending: Promise<void>[] = [];
		for (const [language, roots] of workspace.languages) {
			for (const [root, session] of roots) {
				const lease = session.documents.get(uri);
				if (lease) pending.push(this.#release(workspace, language, root, session, uri, lease));
			}
		}
		await Promise.all(pending);
	}

	/** Stops a workspace for one caller, or for all callers if no scope is given. */
	async closeWorkspace(workspacePath: string, scope?: string): Promise<void> {
		const scopes = scope === undefined ? this.#scopes.values() : [this.#scopes.get(scope)];
		const pending: Promise<void>[] = [];
		for (const workspaces of scopes) {
			const workspace = workspaces?.get(workspacePath);
			if (workspace) pending.push(this.#stopWorkspace(workspace));
		}
		await Promise.all(pending);
	}

	/** Releases sessions whose provider was removed or replaced; adding a provider does not interrupt calls. */
	async refreshProviders(): Promise<void> {
		const providers = new Set(this.#options.providers());
		const pending: Promise<void>[] = [];
		for (const workspaces of this.#scopes.values()) {
			for (const workspace of workspaces.values()) {
				for (const [language, roots] of workspace.languages) {
					for (const [root, session] of roots) {
						const provider = session.provider.deref();
						if (!provider || !providers.has(provider))
							pending.push(this.#stopSession(workspace, language, root, session));
					}
				}
			}
		}
		await Promise.all(pending);
	}

	/** Releases all sessions, without stopping future calls. */
	async reset(): Promise<void> {
		this.#installEpoch.abort();
		this.#installEpoch = new AbortController();
		this.#installing.clear();
		const pending = [...this.#closing];
		for (const workspaces of this.#scopes.values()) {
			for (const workspace of workspaces.values()) pending.push(this.#stopWorkspace(workspace));
		}
		await Promise.all(pending);
	}

	/** Stops all owned servers and prevents future calls from starting new ones. */
	dispose(): Promise<void> {
		this.#disposed = true;
		return this.reset();
	}

	async #use<T>(input: LspDocument, fallback: T, action: (client: LspClient, uri: string) => Promise<T>): Promise<T> {
		if (this.#disposed) throw new Error("forge.editor: language server manager is closed");
		if (!isAbsolute(input.workspacePath) || !isAbsolute(input.path) || !contains(input.workspacePath, input.path)) {
			throw new Error("forge.editor: language server needs an absolute document path inside its workspace");
		}
		const extension = extname(input.path).toLowerCase();
		if (!extension) return fallback;
		const workspace = this.#workspace(input);
		workspace.active++;
		try {
			const resolved = await this.#resolve(input, extension, workspace.controller.signal);
			if (!resolved) return fallback;
			const { provider, project } = resolved;
			const { languageId } = provider;
			const root = project.rootPath;
			if (!isAbsolute(root) || !contains(workspace.path, root) || !contains(root, input.path)) {
				throw new Error(
					"forge.editor: language server project root must contain the document and stay inside the workspace",
				);
			}
			workspace.controller.signal.throwIfAborted();
			const session = this.#session(workspace, provider, project);
			const uri = pathToFileURL(input.path).href;
			return await this.#run(workspace, languageId, root, session, uri, async (client) => {
				await client.syncDocument(uri, languageId, input.text);
				session.controller.signal.throwIfAborted();
				return action(client, uri);
			});
		} finally {
			workspace.active--;
			this.#forgetIdleWorkspace(workspace);
		}
	}

	#workspace(input: LspPath): Workspace {
		const scope = input.scope ?? "";
		let workspaces = this.#scopes.get(scope);
		if (!workspaces) {
			workspaces = new Map();
			this.#scopes.set(scope, workspaces);
		}
		let workspace = workspaces.get(input.workspacePath);
		if (!workspace) {
			workspace = {
				scope,
				path: input.workspacePath,
				controller: new AbortController(),
				languages: new Map(),
				active: 0,
			};
			workspaces.set(input.workspacePath, workspace);
		}
		return workspace;
	}

	async #resolve(input: LspPath, extension: string, signal: AbortSignal) {
		const matching = () =>
			Array.from(this.#options.providers()).filter((provider) =>
				provider.extensions.some((declared) => {
					const lower = declared.toLowerCase();
					return lower.startsWith(".") ? lower === extension : `.${lower}` === extension;
				}),
			);
		let providers = matching();
		const install = this.#options.installProvider;
		if (providers.length === 0 && install) {
			let pending = this.#installing.get(extension);
			if (!pending) {
				pending = install(extension, this.#installEpoch.signal).finally(() => {
					if (this.#installing.get(extension) === pending) this.#installing.delete(extension);
				});
				this.#installing.set(extension, pending);
			}
			await pending;
			signal.throwIfAborted();
			providers = matching();
		}
		for (const provider of providers) {
			const project = await provider.resolve({ workspacePath: input.workspacePath, path: input.path }, signal);
			signal.throwIfAborted();
			// The registry may have changed while the provider was resolving its root.
			if (project && Array.from(this.#options.providers()).includes(provider)) return { provider, project };
		}
		return null;
	}

	#session(workspace: Workspace, provider: LspProvider, project: LspProject): Session {
		const { languageId: language } = provider;
		const root = project.rootPath;
		const existing = workspace.languages.get(language)?.get(root);
		if (existing?.provider.deref() === provider) return existing;
		if (existing) void this.#stopSession(workspace, language, root, existing).catch(() => {});
		let roots = workspace.languages.get(language);
		if (!roots) {
			roots = new Map();
			workspace.languages.set(language, roots);
		}
		const controller = new AbortController();
		const session: Session = {
			provider: new WeakRef(provider),
			controller,
			documents: new Map(),
			ready: Promise.resolve().then(async () => {
				const signal = controller.signal;
				signal.throwIfAborted();
				const launch = await project.launch(signal);
				const client = await LspClient.start(launch, root, signal);
				session.client = client;
				client.ended.addEventListener(
					"abort",
					() => {
						void this.#stopSession(workspace, language, root, session).catch(() => {});
					},
					{ once: true },
				);
				return client;
			}),
		};
		roots.set(root, session);
		void session.ready.catch(() => this.#stopSession(workspace, language, root, session)).catch(() => {});
		return session;
	}

	#run<T>(
		workspace: Workspace,
		language: string,
		root: string,
		session: Session,
		uri: string,
		use: (client: LspClient) => Promise<T>,
	): Promise<T> {
		let lease = session.documents.get(uri);
		if (!lease) {
			lease = { tail: Promise.resolve() };
			session.documents.set(uri, lease);
		}
		clearTimeout(lease.timer);
		const document = lease;
		const result = document.tail.then(async () => {
			const client = await session.ready;
			session.controller.signal.throwIfAborted();
			return use(client);
		});
		const tail = result.then(
			() => {},
			() => {},
		);
		document.tail = tail;
		void tail.then(() => {
			if (document.tail !== tail || session.controller.signal.aborted) return;
			document.timer = setTimeout(() => {
				void this.#release(workspace, language, root, session, uri, document).catch(() => {});
			}, DOCUMENT_IDLE_MS);
			document.timer.unref();
		});
		return result;
	}

	async #release(
		workspace: Workspace,
		language: string,
		root: string,
		session: Session,
		uri: string,
		lease: DocumentLease,
	): Promise<void> {
		clearTimeout(lease.timer);
		const result = lease.tail.then(async () => {
			const client = await session.ready;
			if (!session.controller.signal.aborted) await client.closeDocument(uri);
		});
		const tail = result.then(
			() => {},
			() => {},
		);
		lease.tail = tail;
		try {
			await result;
		} finally {
			if (lease.tail === tail && session.documents.get(uri) === lease) {
				session.documents.delete(uri);
				if (session.documents.size === 0) await this.#stopSession(workspace, language, root, session);
			}
		}
	}

	#stopSession(workspace: Workspace, language: string, root: string, session: Session): Promise<void> {
		if (session.closing) return session.closing;
		const roots = workspace.languages.get(language);
		if (roots?.get(root) === session) {
			roots.delete(root);
			if (roots.size === 0) workspace.languages.delete(language);
		}
		this.#forgetIdleWorkspace(workspace);
		session.controller.abort();
		for (const lease of session.documents.values()) clearTimeout(lease.timer);
		session.documents.clear();
		const closing = session.ready.then(
			(client) => client.close(),
			() => {},
		);
		session.closing = closing;
		this.#closing.add(closing);
		void closing.then(
			() => this.#closing.delete(closing),
			() => this.#closing.delete(closing),
		);
		return closing;
	}

	async #stopWorkspace(workspace: Workspace): Promise<void> {
		workspace.controller.abort();
		this.#forgetWorkspace(workspace);
		const pending: Promise<void>[] = [];
		for (const [language, roots] of workspace.languages) {
			for (const [root, session] of roots) pending.push(this.#stopSession(workspace, language, root, session));
		}
		await Promise.all(pending);
	}

	#forgetIdleWorkspace(workspace: Workspace): void {
		if (workspace.active === 0 && workspace.languages.size === 0) this.#forgetWorkspace(workspace);
	}

	#forgetWorkspace(workspace: Workspace): void {
		const workspaces = this.#scopes.get(workspace.scope);
		if (workspaces?.get(workspace.path) !== workspace) return;
		workspaces.delete(workspace.path);
		if (workspaces.size === 0) this.#scopes.delete(workspace.scope);
	}
}

function contains(root: string, path: string): boolean {
	const nested = relative(root, path);
	return nested !== ".." && !nested.startsWith(`..${sep}`) && !isAbsolute(nested);
}
