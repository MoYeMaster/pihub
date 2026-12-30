import { useFeedback } from "./feedback.tsx";
import { useState, useEffect } from "react";
import { lanes, type Commit } from "./lanes.ts";
import type { Props } from "./web.tsx";
import css from "./panel.module.css";
type Status = {
	root: string;
	empty?: boolean;
	files: { file: string; index: string; tree: string }[];
	token: string;
	head: string;
	branch: string;
	branches: string[];
	trees: string;
	remotes: string[];
	history: string;
};
function parse(log: string) {
	const fields = log.split("\0"),
		list: Commit[] = [];
	for (let i = 0; i + 5 < fields.length; i += 6) {
		list.push({
			id: fields[i].trim(),
			parents: fields[i + 1].split(" ").filter(Boolean),
			author: fields[i + 2],
			date: fields[i + 3],
			refs: fields[i + 4],
			title: fields[i + 5],
		});
	}
	return lanes(list);
}
export function Panel({ call, writable, pending }: Props) {
	const feedback = useFeedback();
	const [state, set] = useState<Status>(),
		[diff, show] = useState(""),
		[note, hint] = useState("");
	const [message, describe] = useState(""),
		[name, rename] = useState(""),
		[remote, choose] = useState(""),
		[address, url] = useState(""),
		[alias, label] = useState("origin");
	async function refresh() {
		const data = await call("status");
		if (!data) return;
		set(data);
		show("");
		choose(data.remotes?.includes(remote) ? remote : data.remotes?.[0] || "");
	}
	useEffect(() => {
		void refresh();
	}, []);
	async function run(op: string, path = "", text = "", prompt = "") {
		if (prompt && !(await feedback.confirm(prompt))) return;
		hint("");
		const result = await call(op, path, text, state?.token || "", true);
		if (result) {
			if (op === "commit") describe("");
			hint("操作完成");
			await refresh();
		}
	}
	async function inspect(path: string, mode: string) {
		const result = await call(mode === "show" ? "show" : "diff", path, mode);
		if (result) show(result.output || "没有可显示的文本差异");
	}
	return (
		<>
			<header>
				<strong>Git 管理</strong>
				<small>{state?.root}</small>
				<button disabled={pending} onClick={refresh}>
					刷新
				</button>
				<small role="status">{note}</small>
			</header>
			{!state && pending && <p role="status" data-forge-state="loading">正在读取仓库…</p>}
			{state?.empty && <p role="status" data-forge-state="empty">当前目录不是 Git 仓库</p>}
			{state?.empty && writable && (
				<button disabled={pending} onClick={() => run("init", "", "", "在 " + state.root + " 初始化 Git 仓库？")}>初始化仓库</button>
			)}
			{state && !state.empty && (
				<>
					<header>
						<b>{state.branch || "分离 HEAD"}</b>
						<small>{state.head.slice(0, 9)}</small>
						{writable && (
							<>
								<input
									aria-label="分支名称"
									placeholder="新分支名称"
									value={name}
									onChange={(e) => rename(e.target.value)}
								/>
								<button disabled={!name || pending} onClick={() => run("branch", "", name)}>
									创建分支
								</button>
								<button
									disabled={!name || pending}
									onClick={() => run("worktree", "", name, "创建分支和相邻目录 ../forge-" + name + "？")}
								>
									新增工作树
								</button>
							</>
						)}
					</header>
					<details>
						<summary>分支、工作树与远端</summary>
						<nav>
							{state.branches.map((branch) => (
								<button
									key={branch}
									disabled={!writable || pending || branch === state.branch}
									onClick={() => run("switch", branch, "", "切换到 " + branch + "？")}
								>
									{branch}
								</button>
							))}
						</nav>
						<pre>{state.trees}</pre>
						{writable && (
							<header>
								<input aria-label="远端名称" value={alias} onChange={(e) => label(e.target.value)} />
								<input aria-label="远端地址" placeholder="https://…" value={address} onChange={(e) => url(e.target.value)} />
								<button disabled={!address || pending} onClick={() => run("remote", alias, address)}>
									添加远端
								</button>
							</header>
						)}
						<header>
							<select aria-label="选择远端" value={remote} onChange={(e) => choose(e.target.value)}>
								{state.remotes.map((r) => (
									<option key={r}>{r}</option>
								))}
							</select>
							{writable &&
								["fetch", "pull", "push"].map((op) => (
									<button
										key={op}
										disabled={pending || !remote}
										onClick={() => run(op, remote, "", op + " · " + remote + " / " + state.branch + "？")}
									>
										{op}
									</button>
								))}
						</header>
					</details>
					<div className={css.split} data-forge-split="">
						<aside>
							{["工作区", "暂存区"].map((title, i) => {
								const rows = state.files.filter((f) => (i ? ![" ", "?"].includes(f.index) : f.tree !== " "));
								return (
									<div key={title}>
										<strong>
											{title} · {rows.length}
										</strong>
										{rows.map((f) => (
											<div key={f.file}>
												<button onClick={() => inspect(f.file, i ? "index" : "tree")}>
													{i ? f.index : f.tree}　{f.file}
												</button>
												{writable && (
													<button disabled={pending} onClick={() => run(i ? "unstage" : "stage", f.file)}>
														{i ? "− 取消暂存" : "＋ 暂存"}
													</button>
												)}
											</div>
										))}
									</div>
								);
							})}
							{writable && (
								<>
									<input
										aria-label="提交说明"
										value={message}
										onChange={(e) => describe(e.target.value)}
										placeholder="提交说明"
									/>
									<button
										disabled={pending || !message.trim()}
										onClick={() => run("commit", "", message, "提交当前暂存区到 " + state.branch + "？")}
									>
										提交暂存区
									</button>
								</>
							)}
						</aside>
						<section>
							{diff ? (
								<>
									<button onClick={() => show("")}>返回提交历史</button>
									<pre>
										{diff.split("\n").map((line, i) => (
											<div
												key={i}
												style={{
													background: line.startsWith("+")
														? "color-mix(in srgb, var(--forge-success, var(--semantic-color-text-positive)) 14%, transparent)"
														: line.startsWith("-")
															? "color-mix(in srgb, var(--forge-error, var(--semantic-color-text-negative)) 14%, transparent)"
															: undefined,
												}}
											>
												{line || " "}
											</div>
										))}
									</pre>
								</>
							) : (
								<>
									<strong>提交历史 · 最近 150 条</strong>
									{parse(state.history).map(({ commit, column, count, edges }) => (
										<div
											key={commit.id}
											style={{ display: "flex", height: 46, alignItems: "center", whiteSpace: "nowrap" }}
										>
											<svg height={46} width={count * 17 + 8} style={{ flexShrink: 0 }}>
												{edges.map((edge, i) => (
													<line
														key={i}
														x1={edge.from * 17 + 10}
														y1={0}
														x2={edge.to * 17 + 10}
														y2={46}
														stroke={"hsl(" + edge.to * 65 + " 60% 55%)"}
														strokeWidth={2}
													/>
												))}
												<circle cx={column * 17 + 10} cy={12} r={5} fill="var(--forge-accent, #5688dc)" />
											</svg>
											<button onClick={() => inspect(commit.id, "show")}>
												{commit.title}{" "}
												<small>
													{commit.refs}　{commit.author} · {commit.date} · {commit.id.slice(0, 8)}
												</small>
											</button>
										</div>
									))}
								</>
							)}
						</section>
					</div>
				</>
			)}
		</>
	);
}
