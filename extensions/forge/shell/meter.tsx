import { useState } from "react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { Reader } from "./reader.tsx";
import { totals, localDay } from "./records.ts";
import { byDay, unique, type Sample } from "./usage.ts";
type Target = { id: WorkspaceId; project: string; name: string };
export function Scope({ workspace, compact = false }: { workspace: WorkspaceId; compact?: boolean }) {
	const wh = useWorkspace(workspace, ["children", "info"] as const);
	const targets =
		wh.kind === "ready"
			? wh.held.data.children.rows
					.filter((s) => s.kind === "pi.sessions.session")
					.map((s) => ({ id: s.workspace, name: s.name, project: workspace }))
			: [];
	const [queue, enqueue] = useState<Target[]>([]),
		[scanned, set] = useState<Record<string, Sample[]>>({}),
		[problems, issue] = useState<string[]>([]);
	const [sid, pick] = useState(""),
		[vendor, provider] = useState(""),
		[model, select] = useState(""),
		[from, start] = useState(""),
		[to, end] = useState("");
	const active = queue[0];
	const visible = targets.flatMap((t) => scanned[t.id] || []);
	const base = unique(visible.filter((u) => !sid || u.session === sid));
	const filtered = base.filter(
		(u) =>
			(!vendor || u.provider === vendor) &&
			(!model || u.model === model) &&
			(!from || localDay(u.at) >= from) &&
			(!to || localDay(u.at) <= to),
	);
	const total = totals(filtered),
		days = byDay(filtered);
	const lookup = new Map(days.map((d) => [d.day, d.tokens])),
		max = Math.max(1, ...lookup.values());
	return (
		<section>
			<header>
				<select aria-label="选择会话" disabled={!!active} value={sid} onChange={(e) => pick(e.target.value)}>
					<option value="">全部会话（{targets.length}）</option>
					{targets.map((s) => (
						<option key={s.id} value={s.id}>
							{s.name}
						</option>
					))}
				</select>
				<button
					disabled={!targets.length || !!active}
					onClick={() => {
						issue([]);
						enqueue(targets.filter((s) => !sid || s.id === sid));
					}}
				>
					读取用量
				</button>
				{active && <button onClick={() => enqueue([])}>停止 · 剩余 {queue.length}</button>}
				<small>逐个读取可见会话，可能启动 Worker。仅本地统计，不调用模型。</small>
			</header>
			{active && (
				<Reader
					key={active.id}
					id={active.id}
					report={(reports) => {
						const values = reports.flatMap((r) =>
							r.rows.flatMap((row) =>
								row.usage.map((u) => ({ ...u, project: active.project, session: active.id })),
							),
						);
						set((s) => ({ ...s, [active.id]: values }));
						issue((old) => [
							...old,
							...reports.filter((r) => r.problem).map((r) => active.name + " · " + r.problem),
						]);
						enqueue((q) => q.slice(1));
					}}
				/>
			)}
			{problems.map((p, i) => (
				<small key={i}>{p}</small>
			))}
			{!targets.length ? (
				<p>当前项目没有可统计的会话。</p>
			) : !targets.filter((t) => scanned[t.id]).length ? (
				<p>尚未读取记录</p>
			) : (
				<>
					<header>
						<select aria-label="供应商" value={vendor} onChange={(e) => provider(e.target.value)}>
							<option value="">全部供应商</option>
							{[...new Set(base.map((x) => x.provider))].map((x) => (
								<option key={x}>{x}</option>
							))}
						</select>
						<select aria-label="模型" value={model} onChange={(e) => select(e.target.value)}>
							<option value="">全部模型</option>
							{[...new Set(base.map((x) => x.model))].map((x) => (
								<option key={x}>{x}</option>
							))}
						</select>
						<input type="date" aria-label="起始日期" value={from} onChange={(e) => start(e.target.value)} />至
						<input type="date" aria-label="结束日期" value={to} onChange={(e) => end(e.target.value)} />
					</header>
					<p>
						已读取 {targets.filter((t) => scanned[t.id]).length} / {targets.length} 个会话 · {filtered.length}{" "}
						条用量 · {total.tokens.toLocaleString()} tokens（含缓存 {total.cache}） · 费用估算{" "}
						{total.priced ? "$" + total.cost.toFixed(4) + "（" + total.priced + " 条有价格）" : "未知"}
					</p>
					<div
						style={{
							display: "grid",
							gridAutoFlow: "column",
							gridTemplateRows: "repeat(7,12px)",
							gap: 3,
							justifyContent: "start",
							overflow: "auto",
						}}
					>
						{Array.from({ length: 182 }, (_, i) => {
							const d = to ? new Date(to + "T12:00:00") : new Date();
							d.setDate(d.getDate() + i - 181);
							const key = localDay(+d),
								n = lookup.get(key);
							return (
								<button
									key={key}
									title={key + " · " + (n === undefined ? "无记录" : n + " tokens")}
									style={{
										width: 12,
										height: 12,
										padding: 0,
										border: 0,
										borderRadius: 2,
										background:
											n === undefined ? "#8882" : "rgba(35,164,112," + (0.2 + 0.8 * Math.sqrt(n / max)) + ")",
									}}
									onClick={() => {
										start(key);
										end(key);
									}}
								/>
							);
						})}
					</div>
					<small>
						截至结束日的 26 周 · 灰格表示未读到记录。相同供应商、模型和响应 ID 只计一次，无 ID 的分叉可能重复。
					</small>
					{!compact && (
						<table>
							<thead>
								<tr>
									<th>日期</th>
									<th>记录数</th>
									<th>Tokens</th>
									<th>缓存</th>
									<th>费用估算 USD</th>
								</tr>
							</thead>
							<tbody>
								{days.map((d) => (
									<tr key={d.day}>
										<td>{d.day}</td>
										<td>{d.count}</td>
										<td>{d.tokens}</td>
										<td>{d.cache}</td>
										<td>{d.priced ? d.cost.toFixed(4) : "未知"}</td>
									</tr>
								))}
							</tbody>
						</table>
					)}
				</>
			)}
		</section>
	);
}
