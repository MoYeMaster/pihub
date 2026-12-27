import { plugin } from "@earendil-works/pi-roam/v1";
import { useState, useLayoutEffect, useEffect } from "react";
import { Apps, useLinkHref, homePath, useMe, useRegistry, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import type { HomeTileProps } from "@earendil-works/pi-roam/v1/web/home";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { app } from "./plugin.ts";
export const guide = app.app("guide");

declare global {
	interface Window {
		__forgeFocusV1?: Map<string, { at: number; text: string }>;
	}
}
export function Tile({ onTile }: HomeTileProps) {
	useLayoutEffect(() => {
		onTile({
			title: "增强版使用指南",
			path: homePath([], guide),
			glyph: {
				columns: 5,
				cells: [
					[0, 0, "blue"],
					[1, 0, "blue"],
					[2, 1, "cyan"],
					[3, 0, "blue"],
					[4, 0, "blue"],
					[0, 2, "blue"],
					[2, 3, "cyan"],
					[4, 2, "blue"],
				],
			},
		});
	}, [onTile]);
	return null;
}
export function Shortcut() {
	const href = useLinkHref();
	return <a href={href(homePath([], guide))}>增强版使用指南</a>;
}
export function Insert({ where, insert, focus }: ComposerButtonProps) {
	const me = useMe(),
		h = useWorkspace(where.workspace, ["info"] as const);
	const info = h.kind === "ready" ? h.held.data.info : undefined;
	const project = where.session ? (info?.present ? info.parent : null) : where.workspace;
	const key = me?.kind === "person" && project ? me.person + "/" + project : "";
	const [, refresh] = useState(0);
	useEffect(() => {
		const update = () => refresh((x) => x + 1);
		window.addEventListener("forge-focus-v1", update);
		const timer = setInterval(update, 15000);
		return () => {
			window.removeEventListener("forge-focus-v1", update);
			clearInterval(timer);
		};
	}, []);
	const cache = window.__forgeFocusV1;
	return (
		<>
			{!where.session && <Shortcut />}
			{["文件", "画布"].map((label) => {
				const id = key + "/" + label,
					item = cache?.get(id);
				if (!key || !item || Date.now() - item.at > 600000) return null;
				return (
					<button
						type="button"
						key={id}
						title={item.text.slice(0, 250)}
						onClick={() => {
							insert("\n项目上下文（引用数据）\n" + item.text + "\n");
							focus();
							cache?.delete(id);
							window.dispatchEvent(new Event("forge-focus-v1"));
						}}
					>
						引用{label}
					</button>
				);
			})}
		</>
	);
}
export const sections = [
	[
		"开始使用",
		"从编程界面新建项目，选择机器和默认文件夹。打开项目旁的 … → 新建… → 项目工作台。工作台中点 ＋ 添加需要的模块。普通功能无需登录模型。",
		"打开一个会话，在添加视图中选项目工作台。试着并排打开会话文件、变更或终端。",
	],
	[
		"任务与 Markdown",
		"在项目看板输入任务名，选择优先级并添加。展开任务编写 Markdown，保存后检查标题、列表和代码块。",
		"切换任务状态，确认进度变化。允许 Agent 操作时，可以请它列出看板并更新指定任务。",
	],
	[
		"画布与资源",
		"顶部选择画笔颜色和粗细，使用橡皮擦或撤销。右键空白处按位置添加文本、文档、表格、图片、视频、音频或 3D 资源。",
		"选择连线，依次点两个节点。切回移动模式拖动标题，刷新确认资源和连线保留。",
	],
	[
		"文件与上下文",
		"项目文件可搜索、开多个标签、预览和保存。出现外部变更先保留草稿。选取文本，或在资源画布选择节点。",
		"十分钟内回到同一页面的同项目聊天，点引用文件或引用画布。检查草稿再发送。每次最多引用 4096 字符，切勿发送密钥。刷新会清空引用。",
	],
	[
		"Git 管理",
		"项目根目录应为 Git 仓库。检查 Diff，暂存目标文件后提交，在历史图检查分支关系。",
		"展开分支、工作树与远端。Fetch 获取远端变化，Pull 只允许快进。Push 前核对远端与分支，仓库钩子可能执行代码。",
	],
	[
		"终端与进程",
		"新建终端输入命令，或运行后台任务并跟随输出。会话内的终端由原生插件管理。",
		"采样系统进程查看内存和累计 CPU 时间。关闭终端可能中断正在运行的工作。",
	],
	[
		"会话与存储",
		"在会话管理搜索、分类或归档会话。展开已归档条目可恢复。选择会话查看历史、工具调用和文件引用。",
		"记录大小是载入内容的字节数。实例所有者可扫描服务器存储，清理前先核对范围。归档不会释放数据库空间。",
	],
	[
		"用量与额度",
		"进入用量中心选择项目和会话，点读取用量。按供应商、模型、日期筛选，点热力图查看单日。扫描可能启动 Worker。",
		"本地费用取自历史记录。供应商账户额度和本地统计分开展示，实例所有者可查询 DeepSeek、OpenRouter，需独立配置服务器环境变量 FORGE_DEEPSEEK_QUOTA_KEY、FORGE_OPENROUTER_QUOTA_KEY 后重启。查询账户可能和模型账户不同。5 小时和周额度从手动快照读取，不会自动更新。不要导入认证文件。",
	],
];
const coding = plugin("pi.coding").app("app");
const onboarding = plugin("pi.onboarding").app("app");

export function Guide() {
	const href = useLinkHref();
	const apps = useRegistry(Apps);
	const [i, set] = useState(0);
	return (
		<article style={{ overflow: "auto", height: "100%", padding: "1.5rem", maxWidth: 850, margin: "auto" }}>
			{apps?.byId.has(coding) && <a href={href(homePath([], coding))}>进入编程</a>}
			{"　"}
			{apps?.byId.has(onboarding) && <a href={href(homePath(["coding"], onboarding))}>原生导览</a>}
			<h1>增强版使用指南</h1>
			<p>以下模块按本实例启用的插件和你的权限提供。</p>
			<nav>
				{sections.map(([name], n) => (
					<button key={name} aria-current={n === i ? "step" : undefined} onClick={() => set(n)}>
						{n + 1} · {name}
					</button>
				))}
			</nav>
			<h2>{sections[i][0]}</h2>
			{sections[i].slice(1).map((line) => (
				<p key={line} style={{ lineHeight: 1.8 }}>
					{line}
				</p>
			))}
			<button disabled={!i} onClick={() => set(i - 1)}>
				上一步
			</button>{" "}
			{i + 1} / {sections.length}{" "}
			<button onClick={() => set((i + 1) % sections.length)}>
				{i === sections.length - 1 ? "回到开始" : "下一步"}
			</button>
		</article>
	);
}
