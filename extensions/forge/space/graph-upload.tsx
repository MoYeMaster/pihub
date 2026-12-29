// Attaches a local file (and optional image preview) without putting its bytes in the graph.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { FILES_UPLOAD_MAX, Files } from "@earendil-works/pi-roam/v1/files";
import { ErrorLine, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";

export function GraphUpload({
	workspace,
	machine,
	file,
	cancel,
	done,
}: {
	workspace: WorkspaceId;
	machine: MachineId;
	file: File;
	cancel: () => void;
	done: (path: string, preview?: string) => Promise<void>;
}) {
	const held = useHeld(Files, { workspace, machine }, [] as const);
	const files = held.kind === "ready" ? held.held.plain : undefined;
	const action = useAction(files);
	const [busy, working] = useState(false);
	const [error, report] = useState("");
	async function upload() {
		if (!files || busy) return;
		working(true);
		report("");
		try {
			if (file.size > FILES_UPLOAD_MAX) throw Error("文件超过上传上限");
			const result = await action.run((ctx) => files.attach({ name: file.name }, ctx));
			if (result.kind !== "done") return;
			if (!(await fetch(result.value.url, { method: "PUT", body: file })).ok) throw Error("文件上传失败");
			let preview: string | undefined;
			if (file.type.startsWith("image/") && file.size < 20_000_000) {
				try {
					const bitmap = await createImageBitmap(file);
					try {
						const factor = 480 / Math.max(bitmap.width, bitmap.height);
						if (factor < 1) {
							const output = new OffscreenCanvas(
								Math.max(1, Math.round(bitmap.width * factor)),
								Math.max(1, Math.round(bitmap.height * factor)),
							);
							output.getContext("2d")?.drawImage(bitmap, 0, 0, output.width, output.height);
							const blob = await output.convertToBlob({ type: "image/webp", quality: 0.8 });
							if (blob.size < file.size && blob.type === "image/webp") {
								const target = await action.overlap((ctx) => files.attach({ name: "preview.webp" }, ctx));
								if (target.kind === "done" && (await fetch(target.value.url, { method: "PUT", body: blob })).ok)
									preview = target.value.path;
							}
						}
					} finally {
						bitmap.close();
					}
				} catch {
					/* The original remains usable without a preview. */
				}
			}
			await done(result.value.path, preview);
		} catch (problem) {
			report(String(problem));
		} finally {
			working(false);
		}
	}
	return (
		<>
			<p>将 {file.name} 上传到项目并添加引用？</p>
			<button type="button" disabled={!files || busy} onClick={() => void upload()}>
				{busy ? "上传中…" : "上传并添加"}
			</button>
			<button type="button" disabled={busy} onClick={cancel}>
				取消
			</button>
			<ErrorLine text={error || action.error} />
		</>
	);
}
