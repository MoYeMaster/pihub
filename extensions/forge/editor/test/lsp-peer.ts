// Small real JSON-RPC peer for the LSP transport and manager tests.

import { createMessageConnection } from "vscode-jsonrpc/node.js";
import type {
	DidChangeTextDocumentParams,
	DidOpenTextDocumentParams,
	TextDocumentPositionParams,
} from "vscode-languageserver-protocol";

/** Starts a peer whose results expose the document snapshot it received. */
export function listen(input: NodeJS.ReadableStream, output: NodeJS.WritableStream, exit: () => void) {
	const rpc = createMessageConnection(input, output);
	const documents = new Map<string, { text: string; version: number }>();
	rpc.onRequest("initialize", () => ({
		capabilities: { textDocumentSync: 2, definitionProvider: true, hoverProvider: true, completionProvider: {} },
	}));
	rpc.onNotification("textDocument/didOpen", ({ textDocument }: DidOpenTextDocumentParams) => {
		documents.set(textDocument.uri, textDocument);
	});
	rpc.onNotification("textDocument/didChange", ({ textDocument, contentChanges }: DidChangeTextDocumentParams) => {
		const edit = contentChanges[0];
		if (edit) documents.set(textDocument.uri, { text: edit.text, version: textDocument.version });
	});
	rpc.onRequest("textDocument/completion", async ({ textDocument, position }: TextDocumentPositionParams) => {
		const document = documents.get(textDocument.uri);
		if (!document) return null;
		const range = { start: position, end: position };
		await rpc.sendNotification("textDocument/publishDiagnostics", {
			uri: textDocument.uri,
			version: document.version,
			diagnostics: [{ range, message: document.text }],
		});
		return [{ label: document.text }];
	});
	rpc.onRequest("textDocument/hover", ({ textDocument }: TextDocumentPositionParams) => ({
		contents: { kind: "plaintext", value: documents.get(textDocument.uri)?.text ?? "" },
	}));
	rpc.onRequest("textDocument/definition", ({ textDocument, position }: TextDocumentPositionParams) => ({
		uri: textDocument.uri,
		range: { start: position, end: position },
	}));
	rpc.onRequest("shutdown", () => null);
	rpc.onNotification("exit", () => {
		rpc.dispose();
		exit();
	});
	rpc.listen();
	return rpc;
}

if (process.argv[2] === "stdio") listen(process.stdin, process.stdout, () => process.stdin.destroy());
