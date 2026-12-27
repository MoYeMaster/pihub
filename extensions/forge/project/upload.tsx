import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { ErrorLine, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import css from "./surface.module.css";
export function Upload({
	workspace,
	machine,
	kind,
	cancel,
	done,
}: {
	workspace: WorkspaceId;
	machine: MachineId;
	kind: string;
	cancel: () => void;
	done: (path: string) => void;
}) {
	const h = useHeld(Files, { workspace, machine }, [] as const);
	const held = h.kind === "ready" ? h.held : undefined;
	const action = useAction(held);
	const [busy, set] = useState(false),
		[error, warn] = useState("");
	async function upload(file: File) {
		if (!held || busy) return;
		set(true);
		warn("");
		try {
			if (file.size > 2147483648) throw Error("文件超过 2 GiB");
			const result = await action.run((ctx) => held.plain.attach({ name: file.name }, ctx));
			if (result.kind !== "done") return;
			const response = await fetch(result.value.url, { method: "PUT", body: file });
			if (!response.ok) throw Error(`上传失败 ${response.status}`);
			done(result.value.path);
		} catch (e) {
			warn(String(e));
		} finally {
			set(false);
		}
	}
	return (
		<section className={css.edit}>
			<p>从本机上传{kind}到工作区。移除节点后源文件仍会保留。</p>
			<input
				type="file"
				aria-label="上传文件"
				disabled={!held || busy}
				onChange={(e) => {
					const f = e.target.files?.[0];
					if (f) void upload(f);
				}}
			/>
			{busy ? (
				"上传中…"
			) : (
				<button type="button" onClick={cancel}>
					取消
				</button>
			)}
			<ErrorLine text={action.error} />
			{error}
		</section>
	);
}
