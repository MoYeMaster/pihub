import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";

const labels = { node: "Node.js", npm: "npm", git: "Git", roam: "Pi Roam", dependencies: "项目依赖" };
const actions = {
	install: ["安装依赖", "npm install --ignore-scripts"],
	build: ["构建项目", "npm run build"],
	update: ["更新源码", "git pull --ff-only"],
} as const;
type Report = Record<keyof typeof labels, string>;

export function Environment({
	source,
	setSource,
	busy,
	task,
}: {
	source: string;
	setSource: (value: string) => void;
	busy: string;
	task: (label: string, work: () => Promise<void>) => Promise<void>;
}) {
	const [report, setReport] = useState<Report>();
	const [log, setLog] = useState("");
	const [confirm, setConfirm] = useState<keyof typeof actions>();
	function change(value: string) {
		setReport(undefined);
		setConfirm(undefined);
		setLog("");
		setSource(value);
	}
	async function check() {
		setReport(await invoke<Report>("environment", { source: source.trim() }));
	}
	return (
		<fieldset disabled={!!busy} className="environment">
			<div>
				<label htmlFor="source">源码目录</label>
				<div className="directory">
					<input
						id="source"
						value={source}
						onChange={(e) => change(e.target.value)}
						placeholder="留空使用默认 CLI，或指定仓库根目录"
					/>
					<button
						type="button"
						onClick={() =>
							task("正在选择目录…", async () => {
								const path = await invoke<string | null>("pick_folder");
								if (path) change(path);
							})
						}
					>
						选择目录
					</button>
				</div>
			</div>
			<small>检测和启动都会执行源码，请只选择可信仓库。修改后请重启实例。</small>
			<div className="tools">
				<button type="button" onClick={() => task("正在检测…", check)}>
					检测系统环境
				</button>
				{source.trim() &&
					(Object.keys(actions) as (keyof typeof actions)[]).map((action) => (
						<button type="button" key={action} onClick={() => setConfirm(action)}>
							{actions[action][0]}
						</button>
					))}
			</div>
			{report && (
				<dl>
					{(Object.keys(labels) as (keyof Report)[]).map((key) => (
						<div key={key}>
							<dt>{labels[key]}</dt>
							<dd>{report[key]}</dd>
						</div>
					))}
				</dl>
			)}
			{confirm && (
				<div className="confirmation">
					确认修改以下可信项目？构建会执行项目脚本。
					<pre>
						{source}
						{"\n"}
						{actions[confirm][1]}
					</pre>
					<div className="tools">
						<button type="button" onClick={() => setConfirm(undefined)}>
							取消
						</button>
						<button
							className="primary"
							type="button"
							onClick={() =>
								task(`正在${actions[confirm][0]}…`, async () => {
									setConfirm(undefined);
									setLog("");
									setLog(
										(await invoke<string>("maintenance", { source: source.trim(), action: confirm })) || "操作完成",
									);
									await check();
								})
							}
						>
							确认执行
						</button>
					</div>
				</div>
			)}
			{log && <pre>{log}</pre>}
		</fieldset>
	);
}
