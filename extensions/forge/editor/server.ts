// Authorizes editor requests through the current Roam workspace and owns language servers for this facet.

import { realpath } from "node:fs/promises";
import {
	allow,
	type Ctx,
	callerKeyOf,
	collectedByKey,
	constant,
	contribute,
	defineFacet,
	deny,
	forbidden,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { callerOfPrincipal, givesTo, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { placeAccess } from "@earendil-works/pi-roam/v1/server/files";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { LspProviders, lspProvider } from "./contract.server.ts";
import { EditorFiles } from "./contract.ts";
import { FileStore, projectFile, readSnapshot } from "./file-store.ts";
import { LspManager } from "./lsp-manager.ts";
import { completionsFor, definitionsFor, diagnosticsFor, documentPosition } from "./lsp-results.ts";
import { forgeEditorPlugin } from "./plugin.ts";
import { typescriptProviders } from "./typescript-server.ts";

type EditorRuntime = { lsp: LspManager; files: FileStore };
const Runtime = forgeEditorPlugin.registry<EditorRuntime, EditorRuntime | undefined>("runtime", { version: 1 });

export default defineFacet((host) => {
	host.serve(LspProviders, {
		compose: (table, { report }) => collectedByKey(table, (entry) => entry.languageId, report),
	});
	host.serve(Runtime, { compose: (table) => table[Symbol.iterator]().next().value?.value });
	contribute(host, forgeEditorPlugin.id("manager"), (self) => {
		const providers = self.registry(LspProviders);
		const { dataDir } = self.registry(ServerRuntime).value;
		const lifetime = new AbortController();
		const lsp = new LspManager({ providers: () => Array.from(providers.value.values(), ({ value }) => value) });
		for (const provider of typescriptProviders(dataDir, lifetime.signal)) lspProvider(self, provider);
		self.on(providers, () => lsp.refreshProviders());
		self.open(
			async () => lsp,
			async (manager) => {
				lifetime.abort();
				await manager.dispose();
			},
		);
		self.contribute(Runtime, { lsp, files: new FileStore() });
	});

	host.serve(
		EditorFiles,
		({ workspace, machine }, principal, _admission, self) => {
			const things = self.get(Things, {});
			const runtime = self.registry(Runtime);
			function services(): EditorRuntime {
				const live = runtime.value;
				if (!live) throw Error("forge.editor: the editor is not ready");
				return live;
			}
			async function project(ctx: Ctx<PiRoamPrincipal>) {
				const { location } = await nearestDefaults(workspace, ctx);
				if (location?.kind !== "folder" || location.location.machine !== machine) {
					throw forbidden("forge.editor: the file isn't on the project's machine");
				}
				const answer = await things.answerOf(
					{ workspace, thing: machine, callerKey: callerKeyOf({ kind: "server" }) },
					ctx,
				);
				if (answer?.kind !== ThisDevice.name) throw forbidden("forge.editor: editing requires This device");
				return realpath(location.location.folder);
			}
			async function document(input: { path: string; text: string }, ctx: Ctx<PiRoamPrincipal>) {
				const workspacePath = await project(ctx);
				const path = await projectFile(workspacePath, input.path);
				return {
					workspacePath,
					path,
					text: input.text,
					scope: principal.kind === "person" ? `${principal.person}:${workspace}` : undefined,
				};
			}
			return {
				read: async ({ path }, ctx) => readSnapshot(await projectFile(await project(ctx), path)),
				write: async ({ path, text, revision }, ctx) => {
					const doc = await document({ path, text }, ctx);
					const { files, lsp } = services();
					const saved = await files.save(doc.workspacePath, path, text, revision, ctx.abortSignal);
					// A notification is best-effort; its failure must not turn a committed write into a failed one.
					if (saved.kind === "saved")
						void lsp.saveIfRunning({ ...doc, text: text.replaceAll("\r\n", "\n") }).catch(() => {});
					return saved;
				},
				complete: async (input, ctx) => {
					const doc = await document(input, ctx);
					return completionsFor(
						doc.text,
						input.offset,
						await services().lsp.completion({ ...doc, position: documentPosition(doc.text, input.offset) }),
					);
				},
				diagnostics: async (input, ctx) => {
					const doc = await document(input, ctx);
					return diagnosticsFor(doc.text, await services().lsp.diagnostics(doc));
				},
				definition: async (input, ctx) => {
					const doc = await document(input, ctx);
					return definitionsFor(
						doc.workspacePath,
						await services().lsp.definition({ ...doc, position: documentPosition(doc.text, input.offset) }),
					);
				},
			};
		},
		{
			admit: (at, principal, self) => {
				const caller = callerOfPrincipal(principal);
				if (caller.kind !== "person") return constant(deny("forge.editor: only people can edit files"));
				return self.derive(
					[placeAccess(at, caller, self), givesTo(self, at.workspace, caller)],
					([access, granted]) =>
						access.kind === "use" && granted[at.workspace]?.ticks.includes("rename")
							? allow({})
							: deny("forge.editor: workspace editor and machine Use are required"),
				);
			},
		},
	);
});
