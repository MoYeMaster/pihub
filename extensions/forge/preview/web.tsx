// Extend the native media viewers; Forge project tabs consume the same registry.
import { type Context, defineFacet, Translations, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type FileViewerProps, fileViewer, type ViewedFile } from "@earendil-works/pi-roam/v1/web/files";
import { useEffect, useEffectEvent, useState } from "react";
import { Model } from "./model.tsx";
import { Office, type OfficeContent, readOffice } from "./office.tsx";

import { previewPlugin } from "./plugin.ts";

const messages = previewPlugin.messages({
	en: {
		office: "Office",
		model: "3D model",
		failed: "Can't preview this file. Check the format or download the original.",
		limit: "File is too large for preview (24 MiB limit).",
	},
	"zh-Hans": {
		office: "Office",
		model: "3D 模型",
		failed: "无法预览，请检查文件格式或下载原文件。",
		limit: "文件超过 24 MiB 的预览限制。",
	},
});

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	fileViewer(self, {
		viewer: "forge.preview.office",
		title: messages.message("office"),
		extensions: ["docx", "xlsx", "pptx"],
		holds: "bytes",
		component: OfficePreview,
	});
	fileViewer(self, {
		viewer: "forge.preview.model",
		title: messages.message("model"),
		extensions: ["glb", "stl"],
		holds: "bytes",
		component: ModelPreview,
	});
	fileViewer(self, {
		viewer: "forge.preview.mesh",
		title: messages.message("model"),
		extensions: ["obj", "gltf"],
		holds: "text",
		component: ModelPreview,
	});
});

const limit = 24 * 1024 * 1024;

async function download(file: ViewedFile, ctx: Context) {
	const url = await file.url("once", ctx);
	const response = await fetch(url, { signal: ctx.abortSignal });
	if (!response.ok || !response.body) throw Error();
	const reader = response.body.getReader();
	const bytes = new Uint8Array(file.size);
	let offset = 0;
	try {
		for (;;) {
			const chunk = await reader.read();
			if (chunk.done) break;
			bytes.set(chunk.value, offset);
			offset += chunk.value.length;
		}
	} finally {
		await reader.cancel();
	}
	if (offset !== bytes.length) throw Error();
	return bytes;
}

function usePreview<T>(props: FileViewerProps, parse: (data: Uint8Array<ArrayBuffer>, extension: string) => T) {
	const { file, onStatus } = props;
	const { t } = useMessages(messages);
	const { overlap } = useAction();
	const [loaded, setLoaded] = useState<{ file: ViewedFile; value: T }>();
	const report = useEffectEvent(onStatus);
	const problem = useEffectEvent((key: "failed" | "limit") => report({ kind: "failed", text: t(key) }));
	useEffect(() => {
		if (file.size > limit) return problem("limit");
		const controller = new AbortController();
		report({ kind: "loading" });
		void overlap(async (ctx) => {
			const data = await download(file, withAbortSignal(controller.signal, ctx));
			controller.signal.throwIfAborted();
			return parse(data, file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase());
		}).then((result) => {
			if (controller.signal.aborted) return;
			if (result.kind === "failed") return problem("failed");
			setLoaded({ file, value: result.value });
			report({ kind: "shown" });
		});
		return () => controller.abort();
	}, [file, overlap, parse]);
	return loaded?.file === file ? loaded.value : undefined;
}

function OfficePreview(props: FileViewerProps) {
	const content = usePreview<OfficeContent>(props, readOffice);
	return content && <Office key={props.file.path} content={content} />;
}

function modelData(data: Uint8Array<ArrayBuffer>, extension: string) {
	return { bytes: data.buffer, extension };
}

function ModelPreview(props: FileViewerProps) {
	const model = usePreview(props, modelData);
	return model && <Model model={model} onStatus={props.onStatus} />;
}
