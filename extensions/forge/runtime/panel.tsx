import { useEffect, useState } from "react";
import type { Props } from "./web.tsx";
import type { Proc } from "./operations.ts";
import css from "./panel.module.css";
type Job = {
	id: string;
	pid: number;
	started: number;
	bytes: number;
	exit: number | null;
	tag: { title: string; task: string; kind: string };
};
type Status = { root: string; owner: boolean; platform: string; local: boolean; available: boolean; jobs: Job[] };
export function Panel({ call, writable, pending, opened }: Props) {
	const [state, set] = useState<Status>(),
		[id, select] = useState(""),
		[output, show] = useState("");
	const [name, title] = useState(""),
		[task, link] = useState(""),
		[line, command] = useState(""),
		[input, type] = useState("");
	const [rows, list] = useState<Proc[]>(),
		[query, search] = useState(""),
		[live, follow] = useState(true);
	const job = state?.jobs.find((j) => j.id === id);
	async function refresh(key = id) {
		const s: Status = await call("status");
		if (!s) return;
		set(s);
		if (key && s.jobs.some((j) => j.id === key)) {
			const out = await call("output", key);
			if (out) show((out.truncated ? "（只显示最近的输出）\n" : "") + out.text);
		} else {
			show("");
			select("");
		}
	}
	useEffect(() => {
		void refresh();
	}, []);
	const [seenOpen, setSeenOpen] = useState<string>();
	useEffect(() => {
		if (!opened || opened === seenOpen || pending) return;
		setSeenOpen(opened);
		select(opened);
		void refresh(opened);
	}, [opened, seenOpen, pending]);
	useEffect(() => {
		if (pending || !live || !state?.jobs.some((j) => j.exit === null)) return;
		const timer = setInterval(() => {
			if (!document.hidden) void refresh();
		}, 3000);
		return () => clearInterval(timer);
	}, [id, pending, live, state]);
	async function create(op: string) {
		const r = await call(op, name, op === "run" ? line : "", task, true);
		if (r) {
			select(r.id);
			show("");
			title("");
			command("");
			await refresh(r.id);
		}
	}
	return (
		<>
			<header>
				<strong>终端与进程</strong>
				<small>
					{state?.root} · {state?.platform}
				</small>
				<button disabled={pending} onClick={() => refresh()}>
					刷新
				</button>
				<label>
					<input type="checkbox" checked={live} onChange={(e) => follow(e.target.checked)} />
					跟随输出
				</label>
			</header>
			{state && !state.available && <p>该机器暂不支持持久终端。</p>}
			{state?.available && writable && (
				<>
					<header>
						<input
							placeholder="终端或任务名称"
							value={name}
							maxLength={120}
							onChange={(e) => title(e.target.value)}
						/>
						<input
							placeholder="关联任务或会话"
							maxLength={180}
							value={task}
							onChange={(e) => link(e.target.value)}
						/>
						<button disabled={pending} onClick={() => create("open")}>
							新建终端
						</button>
					</header>
					<header>
						<input
							style={{ flex: 1 }}
							placeholder={state.platform === "windows" ? "PowerShell 后台命令" : "Shell 后台命令"}
							value={line}
							maxLength={8192}
							onChange={(e) => command(e.target.value)}
						/>
						<button disabled={pending || !line.trim()} onClick={() => create("run")}>
							运行后台任务
						</button>
					</header>
				</>
			)}
			<div className={css.split}>
				<aside>
					{state?.jobs.map((j) => (
						<button
							disabled={pending}
							aria-pressed={j === job}
							key={j.id}
							onClick={() => {
								select(j.id);
								show("");
								void refresh(j.id);
							}}
						>
							{j.tag.title} · {j.exit === null ? "运行中" : "退出 " + j.exit}
							<br />
							<small>
								{j.tag.kind} · PID {j.pid} · {j.tag.task}
							</small>
						</button>
					))}
					{!state?.jobs.length && <p>当前项目尚无受管任务</p>}
				</aside>
				<section>
					{job && (
						<>
							<header>
								<b>{job.tag.title}</b>
								<small>
									{new Date(job.started).toLocaleString()} · 输出 {job.bytes} B
								</small>
								{writable && (
									<button
										disabled={pending}
										onClick={async () => {
											if (
												confirm("关闭并移除这条终端记录？运行中的程序也将停止。") &&
												(await call("close", id, "", "", true))
											) {
												select("");
												await refresh("");
											}
										}}
									>
										关闭并移除
									</button>
								)}
							</header>
							<pre style={{ maxHeight: "38vh", whiteSpace: "pre-wrap", background: "#8881", padding: 12 }}>
								{output || "等待输出…"}
							</pre>
							{job.exit === null && job.tag.kind === "终端" && writable && (
								<form
									onSubmit={async (e) => {
										e.preventDefault();
										if (!input || pending) return;
										const result = await call("send", id, input, "", true);
										if (result) {
											type("");
											await refresh();
										}
									}}
								>
									<input
										style={{ width: "75%" }}
										placeholder="输入命令"
										value={input}
										onChange={(e) => type(e.target.value)}
									/>
									<button disabled={pending}>发送</button>
								</form>
							)}
						</>
					)}
				</section>
			</div>
			<small>此处按个人和项目列出已启动的任务。会话内的交互式终端继续由 Roam 原生终端管理。</small>
			{state?.owner && (
				<>
					<header>
						<button
							disabled={pending}
							onClick={async () => {
								const r = await call("processes");
								if (r) list(r);
							}}
						>
							采样系统进程
						</button>
						<input value={query} placeholder="名称、PID 或类型" onChange={(e) => search(e.target.value)} />
					</header>
					{rows && (
						<table>
							<thead>
								<tr>
									<th>进程</th>
									<th>PID</th>
									<th>类型</th>
									<th>内存 MiB</th>
									<th>累计 CPU 秒</th>
								</tr>
							</thead>
							<tbody>
								{rows
									.filter((r) => [r.pid, r.name, r.kind].join(" ").toLowerCase().includes(query.toLowerCase()))
									.map((r) => (
										<tr key={r.pid}>
											<td>{r.name}</td>
											<td>{r.pid}</td>
											<td>{r.kind}</td>
											<td>{r.memory === null ? "—" : (r.memory / 1048576).toFixed(1)}</td>
											<td>{r.cpu?.toFixed(2) ?? "—"}</td>
										</tr>
									))}
							</tbody>
						</table>
					)}
				</>
			)}
		</>
	);
}
