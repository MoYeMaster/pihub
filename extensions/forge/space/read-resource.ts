// Reads a bounded text resource as the session's agents, never with server or person privileges.
import { type Context, forbidden, invalid, parentPath } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { isFileNode, type Node } from "./canvas.ts";

const TEXT_LIMIT = 32 * 1024;

export async function readResource(
	node: Node | undefined,
	harness: Pick<OpenHarness, "env"> | undefined,
	context: Context,
) {
	if (!node || !isFileNode(node.kind)) throw invalid("args", "No file resource at that node ID");
	const folder = parentPath(node.body);
	if (!folder) throw invalid("args", "File reference has no parent folder");
	// The canvas validates file nodes when written; the agent's harness still has to admit Work on the machine.
	const env = await harness?.env({ machine: node.machine as MachineId, folder }, context);
	if (!env) throw forbidden("The session's agents cannot work on the referenced machine");
	const path = await env.canonicalPath(node.body, context);
	if (!path.ok) throw invalid("args", "The resource could not be resolved");
	const opened = await env.openBinaryReader(path.value, undefined, context);
	if (!opened.ok) throw invalid("args", "The resource could not be opened");
	try {
		const info = await opened.value.info(context);
		if (!info.ok) throw invalid("args", "The resource could not be inspected");
		const { size } = info.value;
		const result = await opened.value.read(0, Math.min(size, TEXT_LIMIT), context);
		if (!result.ok) throw invalid("args", "The resource could not be read");
		if (result.value.includes(0)) throw invalid("args", "The resource is not UTF-8 text");
		const truncated = size > TEXT_LIMIT;
		let text: string;
		try {
			text = new TextDecoder("utf-8", { fatal: true }).decode(result.value, { stream: truncated });
		} catch {
			throw invalid("args", "The resource is not UTF-8 text");
		}
		return { text, truncated };
	} finally {
		await opened.value.close(context);
	}
}
