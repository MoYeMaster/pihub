import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AddIcon, ErrorLine, type ThingViewProps, thingPage, useAction, useMe } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { Kind, View } from "./contract.ts";
import { messages } from "./messages.ts";
import css from "./panel.module.css";
import { Panel } from "./panel.tsx";
import type { StorageReport } from "./storage.ts";
export default defineFacet((_host, self) => {
	thingPage(self, Kind, {
		title: messages.message("title"),
		icon: AddIcon,
		views: [{ id: View, title: messages.message("title"), area: "main", component: Page, read: [] }],
	});
	self.contribute(Translations, messages.translations);
});
function Page({ held, workspace }: ThingViewProps<typeof Kind, []>) {
	const me = useMe(),
		action = useAction(held);
	const [report, set] = useState<StorageReport>();
	const fmt = (n: number) => `${n.toLocaleString()} B`;
	const scan = async (clean = false) => {
		const { read, write } = held.can;
		if (
			!read ||
			(clean &&
				(!write || !confirm("清理整个实例超过 30 天未访问和修改的 Node 与 V8 编译缓存？会话和项目文件将保留。")))
		)
			return;
		const result = await action.run((ctx) => (clean ? write!.clean({}, ctx) : read.disk({}, ctx)));
		if (result.kind === "done") set(JSON.parse(result.value));
	};
	return (
		<main className={css.frame}>
			{me?.kind === "person" && me.owner && (
				<details>
					<summary>实例存储管理</summary>
					<p>仅统计服务器目录。用户项目、附件原件和临时文件不参与清理。数据库包含共享索引，不能按对话精确分摊。</p>
					<button type="button" disabled={action.pending} onClick={() => scan()}>
						扫描存储
					</button>
					<ErrorLine text={action.error} />
					{report && (
						<>
							{Object.entries(report.groups).map(([k, n]) => (
								<div key={k}>
									{k} · {fmt(n)}
								</div>
							))}
							<p>
								扫描时可清理 {fmt(report.candidates)} · 已释放 {fmt(report.removed)} · 跳过 {report.skipped} 项
							</p>
							<button
								type="button"
								disabled={!held.can.write || action.pending || report.candidates <= report.removed}
								onClick={() => scan(true)}
							>
								清理 30 天前的闲置编译缓存
							</button>
						</>
					)}
				</details>
			)}
			{held.can.read ? <Panel workspace={workspace} /> : <p>无查看权限</p>}
		</main>
	);
}
