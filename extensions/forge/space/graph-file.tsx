// Previews a referenced file with the installed Roam viewers, using the project's Files grant.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { ErrorLine, useAction, useHeld, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { FileViewers, type ViewedFile, type ViewerStatus } from "@earendil-works/pi-roam/v1/web/files";
import { useEffect, useMemo, useState } from "react";
import type { Node } from "./canvas.ts";
import { ObjPreview, TablePreview } from "./graph-data-preview.tsx";

export function GraphFile({ node, workspace }: { node: Node; workspace: WorkspaceId }) {
	const ready = useHeld(Files, { workspace, machine: node.machine as MachineId }, [] as const);
	const files = ready.kind === "ready" ? ready.held.plain : undefined;
	const { overlap, error } = useAction(files);
	const viewers = useRegistry(FileViewers);
	const [info, setInfo] = useState<{ name: string; size: number }>();
	const [status, setStatus] = useState<ViewerStatus>();
	const [explicit, load] = useState(false);
	const [preview, setPreview] = useState<string>();
	const [text, setText] = useState<string>();
	const path = node.body;
	const thumb = node.thumbnail;
	const file = useMemo<ViewedFile | undefined>(
		() =>
			files && info
				? {
						...info,
						path,
						text: async (ctx) => {
							const result = await files.read({ path }, ctx);
							return result.kind === "text" ? result.text : undefined;
						},
						url: async (lasts, ctx) => (await files.download({ path, lasts }, ctx)).url,
						page: async (ctx) => (await files.page({ path }, ctx)).url,
					}
				: undefined,
		[info, path, files],
	);
	useEffect(() => {
		if (!files) return;
		let active = true;
		void (async () => {
			const result = await overlap((ctx) => files.info({ path }, ctx));
			if (!active || result.kind !== "done" || result.value.kind === "directory") return;
			setInfo({ name: result.value.name, size: result.value.size });
			if (thumb) {
				const image = await overlap((ctx) => files.download({ path: thumb, lasts: "hour" }, ctx));
				if (active && image.kind === "done") setPreview(image.value.url);
			}
		})();
		return () => {
			active = false;
		};
	}, [files, overlap, path, thumb]);
	if (!files) return <small>{ready.kind === "loading" ? "正在检查资源权限…" : "无法访问此资源"}</small>;
	const ext = info?.name.split(".").at(-1)?.toLowerCase();
	const model = node.kind === "3D" && ext === "obj";
	const Viewer =
		ext && viewers
			? [...viewers.values()].find(({ value }) => value.extensions.includes(ext))?.value.component
			: undefined;
	return (
		<div data-graph-file="">
			<ErrorLine text={error} />
			{!info && !error && <small>正在读取资源…</small>}
			{file &&
				(preview && !explicit ? (
					<img alt={file.name} src={preview} loading="lazy" decoding="async" />
				) : Viewer && (explicit || (file.size <= 2_000_000 && ["图片", "文档"].includes(node.kind))) ? (
					<Viewer file={file} onStatus={setStatus} />
				) : text !== undefined ? (
					model ? (
						<ObjPreview text={text} />
					) : node.kind === "表格" ? (
						<TablePreview text={text} separator={ext === "tsv" ? "\t" : ","} />
					) : (
						<pre>{text}</pre>
					)
				) : (
					<small>{file.name}</small>
				))}
			{status?.kind === "failed" && <small>{status.text}</small>}
			{file && (
				<div>
					{Viewer && !explicit && (
						<button type="button" onClick={() => load(true)}>
							打开预览
						</button>
					)}
					{!Viewer && text === undefined && (node.kind === "文档" || node.kind === "表格" || model) && (
						<button
							type="button"
							onClick={async () => {
								const result = await overlap((ctx) => file.text(ctx));
								if (result.kind === "done" && result.value !== undefined)
									setText(model ? result.value : result.value.slice(0, 32768));
							}}
						>
							{model ? "预览模型" : "查看文本"}
						</button>
					)}
					<button
						type="button"
						onClick={async () => {
							const result = await overlap((ctx) => file.url("once", ctx));
							if (result.kind !== "done") return;
							const link = document.createElement("a");
							link.href = result.value;
							link.download = file.name;
							link.click();
						}}
					>
						下载
					</button>
				</div>
			)}
		</div>
	);
}
