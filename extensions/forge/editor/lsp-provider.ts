// Trusted server contributions for resolving and starting a language server.

/** Resolves a document to a project on this device, or declines it. */
export interface LspProvider {
	languageId: string;
	extensions: readonly string[];
	resolve(input: { workspacePath: string; path: string }, signal: AbortSignal): Promise<LspProject | null>;
}

/** A project root shared by documents that use the same server instance. */
export interface LspProject {
	rootPath: string;
	launch(signal: AbortSignal): LspLaunch | Promise<LspLaunch>;
}

/** A server running over stdio or listening on IPv4 loopback, optionally started by the editor. */
export type LspLaunch = (
	| { transport: "stdio"; command: string }
	| { transport: "tcp"; port: number; command?: string }
) & {
	args?: readonly string[];
	env?: Readonly<Record<string, string>>;
	/** Provider settings included in the standard LSP initialize request. */
	initializationOptions?: unknown;
	/** Project selection messages sent after initialized, before opening documents. */
	startupNotifications?: readonly { method: string; params: object }[];
	/** Trusted server configuration keyed by exact LSP workspace/configuration section. */
	settings?: Readonly<Record<string, unknown>>;
	/** Some servers only offer completion if the client can insert snippet defaults. */
	completionSnippets?: true;
	/** Releases launch resources after the transport closes and the child exits. */
	dispose?: () => void | Promise<void>;
};
