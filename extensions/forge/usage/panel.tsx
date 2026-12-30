import { Tooltip } from "@earendil-works/elanor-react";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { UsageStats } from "./contract.ts";
import css from "./quota.module.css";
import type { LedgerRow, Sample, ScanAnswer, SessionInfo } from "./types.ts";
import { byDay, localDay, unique } from "./usage.ts";

type Period = "all" | "day" | "week" | "month";
const HEAT_CELL = 12;
const HEAT_GAP = 2;
const HEAT_COL = HEAT_CELL + HEAT_GAP;
const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"] as const;
const periods: readonly { id: Period; label: string }[] = [
	{ id: "all", label: "全部" },
	{ id: "day", label: "按日" },
	{ id: "week", label: "按周" },
	{ id: "month", label: "按月" },
];
/** The picker's value for every place at once. */
const ALL = "*";
/** Between two scan rounds while the server still has changed sessions to read; and the most rounds one open makes. */
const ROUND_DELAY_MS = 250;
const MAX_ROUNDS = 60;

function weekStart(day: string): string {
	const d = new Date(`${day}T12:00:00`);
	d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
	return localDay(+d);
}

function bucketOf(at: number, period: Period): string {
	const day = localDay(at);
	if (period === "day") return day;
	if (period === "week") return `${weekStart(day)} 周`;
	if (period === "month") return day.slice(0, 7);
	return "";
}

type ModelRow = {
	key: string;
	bucket: string;
	provider: string;
	model: string;
	count?: number;
	input: number;
	output: number;
	cache: number;
	cost: number;
	priced: number;
};

function aggregate(samples: readonly Sample[], period: Period): ModelRow[] {
	const map = new Map<string, ModelRow>();
	for (const u of samples) {
		const bucket = bucketOf(u.at, period);
		const key = `${bucket}\u0000${u.provider}\u0000${u.model}`;
		const row = map.get(key) ?? {
			key,
			bucket,
			provider: u.provider,
			model: u.model,
			count: 0,
			input: 0,
			output: 0,
			cache: 0,
			cost: 0,
			priced: 0,
		};
		row.count = (row.count ?? 0) + 1;
		row.input += u.input;
		row.output += u.output;
		row.cache += u.cache;
		row.cost += u.usd ?? 0;
		row.priced += Number(u.usd !== null);
		map.set(key, row);
	}
	const tokens = (r: ModelRow) => r.input + r.output + r.cache;
	return [...map.values()].sort((a, b) =>
		period === "all" ? tokens(b) - tokens(a) : b.bucket.localeCompare(a.bucket) || tokens(b) - tokens(a),
	);
}

/** All-time rows straight from Pi Roam's `pi.usage` ledger (every conversation: models and tools). */
function aggregateLedger(rows: readonly LedgerRow[], calls: ReadonlyMap<string, number>): ModelRow[] {
	const map = new Map<string, ModelRow>();
	for (const r of rows) {
		const key = `${r.provider}\u0000${r.model}`;
		const row = map.get(key) ?? {
			key,
			bucket: "",
			provider: r.provider,
			model: r.model,
			count: r.tool ? undefined : calls.get(key),
			input: 0,
			output: 0,
			cache: 0,
			cost: 0,
			priced: 0,
		};
		row.input += r.input;
		row.output += r.output;
		row.cache += r.cacheRead + r.cacheWrite;
		row.cost += r.cost;
		if (r.cost > 0) row.priced += 1;
		map.set(key, row);
	}
	const tokens = (r: ModelRow) => r.input + r.output + r.cache;
	return [...map.values()].sort((a, b) => tokens(b) - tokens(a));
}

type DataState = { answer?: ScanAnswer; loading: boolean; error?: string };

/**
 * The last answer this page saw: reopening the window paints it at once, while the server scans again in the
 * background (its persistent cache answers unchanged sessions without reading them).
 */
let lastAnswer: ScanAnswer | undefined;

/** Reads the usage answer from the server's `UsageStats.scan`, caching it in the page and following its `more` rounds. */
function useUsageData(): DataState {
	const held = useHeld(UsageStats, {}, [] as const);
	const remote = held.kind === "ready" ? held.held : undefined;
	const action = useAction(remote);
	const [state, set] = useState<DataState>(() => ({ answer: lastAnswer, loading: true }));
	const started = useRef(false);
	const alive = useRef(true);
	useEffect(
		() => () => {
			alive.current = false;
		},
		[],
	);
	useEffect(() => {
		if (held.kind === "loading") return;
		if (held.kind !== "ready") {
			set({
				answer: lastAnswer,
				loading: false,
				error: held.kind === "unavailable" ? "仅实例所有者可查看用量统计" : "无法读取用量统计",
			});
			return;
		}
		if (!remote || started.current) return;
		started.current = true;
		void (async () => {
			for (let round = 0; round < MAX_ROUNDS; round++) {
				const result = await action.run((ctx) => remote.plain.scan({}, ctx));
				if (!alive.current) return;
				if (result.kind !== "done") {
					set({
						answer: lastAnswer,
						loading: false,
						error: result.kind === "failed" ? result.error : "正在读取，请稍后再试",
					});
					return;
				}
				let answer: ScanAnswer;
				try {
					answer = JSON.parse(result.value) as ScanAnswer;
				} catch {
					set({ answer: lastAnswer, loading: false, error: "用量数据无法解析" });
					return;
				}
				lastAnswer = answer;
				console.debug(
					"[forge.usage] scan",
					JSON.stringify(answer.timings),
					`more=${answer.more}`,
					`sessions=${answer.sessions.length}`,
				);
				set({ answer, loading: answer.more, error: undefined });
				if (!answer.more) return;
				await new Promise((resolve) => setTimeout(resolve, ROUND_DELAY_MS));
				if (!alive.current) return;
			}
			set({ answer: lastAnswer, loading: false, error: "仍有会话未读取完，请稍后重试" });
		})();
	}, [held.kind, remote, action]);
	return state;
}

/** The usage window's content: heatmap first, then model usage with all / day / week / month statistics. */
export function UsageReport() {
	const { answer, loading, error } = useUsageData();
	const locationId = useId();
	const places = answer?.places ?? [];
	const sessions = answer?.sessions ?? [];
	const [chosen, choose] = useState<string>(ALL);
	const placeNames = useMemo(() => new Map(places.map((p) => [p.id, p.name])), [places]);
	const current = chosen === ALL || places.some((p) => p.id === chosen) ? chosen : ALL;
	const scoped = useMemo(
		() => (current === ALL ? sessions : sessions.filter((s) => s.place === current)),
		[current, sessions],
	);
	return (
		<div data-forge-controls="" className={css.report} aria-busy={loading}>
			<header>
				<label htmlFor={locationId}>位置</label>
				<select id={locationId} aria-label="选择位置" value={current} onChange={(e) => choose(e.target.value)}>
					<option value={ALL}>全部</option>
					{places.map((p) => (
						<option key={p.id} value={p.id}>
							{p.name}
						</option>
					))}
				</select>
			</header>
			<UsageView
				key={current}
				sessions={scoped}
				placeNames={placeNames}
				multiPlace={current === ALL && places.length > 0}
				loading={loading}
				error={error}
			/>
		</div>
	);
}

/** A place's sessions split from the answer's sessions; here just the sessions of the picked scope. */
function UsageView({
	sessions,
	placeNames,
	multiPlace,
	loading,
	error,
}: {
	sessions: readonly SessionInfo[];
	placeNames: ReadonlyMap<string, string>;
	multiPlace: boolean;
	loading: boolean;
	error?: string;
}) {
	const [sid, pick] = useState("");
	const [vendor, provider] = useState("");
	const [model, select] = useState("");
	const [from, start] = useState("");
	const [to, end] = useState("");
	const [period, setPeriod] = useState<Period>("all");
	const activeSid = sessions.some((s) => s.id === sid) ? sid : "";
	const chosenSessions = useMemo(
		() => (activeSid ? sessions.filter((s) => s.id === activeSid) : sessions),
		[activeSid, sessions],
	);
	const base = useMemo(() => unique(chosenSessions.flatMap((s) => s.samples)), [chosenSessions]);
	const visibleLedger = useMemo(() => chosenSessions.flatMap((s) => s.ledger), [chosenSessions]);
	const scoped = useMemo(
		() => base.filter((u) => (!vendor || u.provider === vendor) && (!model || u.model === model)),
		[base, model, vendor],
	);
	const scopedLedger = useMemo(
		() => visibleLedger.filter((r) => (!vendor || r.provider === vendor) && (!model || r.model === model)),
		[model, vendor, visibleLedger],
	);
	const vendorOptions = useMemo(
		() => [...new Set([...base.map((x) => x.provider), ...visibleLedger.map((x) => x.provider)])].filter(Boolean),
		[base, visibleLedger],
	);
	const modelOptions = useMemo(
		() => [...new Set([...base.map((x) => x.model), ...visibleLedger.map((x) => x.model)])].filter(Boolean),
		[base, visibleLedger],
	);
	const days = useMemo(() => byDay(scoped), [scoped]);
	const lookup = useMemo(() => new Map(days.map((d) => [d.day, d.tokens])), [days]);
	const max = useMemo(() => Math.max(1, ...lookup.values()), [lookup]);
	const filtered = useMemo(
		() => scoped.filter((u) => (!from || localDay(u.at) >= from) && (!to || localDay(u.at) <= to)),
		[from, scoped, to],
	);
	// "全部" with no date range reads Pi Roam's own `pi.usage` ledger; time buckets come from message timestamps.
	const ledgerMode = period === "all" && !from && !to;
	const calls = useMemo(() => {
		const map = new Map<string, number>();
		for (const u of scoped) {
			const key = `${u.provider}\u0000${u.model}`;
			map.set(key, (map.get(key) ?? 0) + 1);
		}
		return map;
	}, [scoped]);
	const rows = useMemo(
		() => (ledgerMode ? aggregateLedger(scopedLedger, calls) : aggregate(filtered, period)),
		[calls, filtered, ledgerMode, period, scopedLedger],
	);
	const summary = useMemo(
		() =>
			ledgerMode
				? scopedLedger.reduce(
						(acc, r) => ({
							tokens: acc.tokens + r.input + r.output + r.cacheRead + r.cacheWrite,
							cache: acc.cache + r.cacheRead + r.cacheWrite,
							cost: acc.cost + r.cost,
							priced: acc.priced + Number(r.cost > 0),
						}),
						{ tokens: 0, cache: 0, cost: 0, priced: 0 },
					)
				: filtered.reduce(
						(acc, u) => ({
							tokens: acc.tokens + u.input + u.output + u.cache,
							cache: acc.cache + u.cache,
							cost: acc.cost + (u.usd ?? 0),
							priced: acc.priced + Number(u.usd !== null),
						}),
						{ tokens: 0, cache: 0, cost: 0, priced: 0 },
					),
		[filtered, ledgerMode, scopedLedger],
	);
	const pickDay = useCallback(
		(day: string) => {
			if (from === day && to === day) {
				start("");
				end("");
			} else {
				start(day);
				end(day);
			}
		},
		[from, to],
	);
	return (
		<>
			<Heatmap lookup={lookup} max={max} from={from} to={to} pickDay={pickDay} />
			<div className={css.controls}>
				<select aria-label="选择会话" value={activeSid} onChange={(e) => pick(e.target.value)}>
					<option value="">全部会话（{sessions.length}）</option>
					{sessions.map((s) => (
						<option key={s.id} value={s.id}>
							{multiPlace && placeNames.get(s.place) ? `${s.name} · ${placeNames.get(s.place)}` : s.name}
						</option>
					))}
				</select>
				<select aria-label="供应商" value={vendor} onChange={(e) => provider(e.target.value)}>
					<option value="">全部供应商</option>
					{vendorOptions.map((x) => (
						<option key={x}>{x}</option>
					))}
				</select>
				<select aria-label="模型" value={model} onChange={(e) => select(e.target.value)}>
					<option value="">全部模型</option>
					{modelOptions.map((x) => (
						<option key={x}>{x}</option>
					))}
				</select>
				<input type="date" aria-label="起始日期" value={from} onChange={(e) => start(e.target.value)} />
				<span>至</span>
				<input type="date" aria-label="结束日期" value={to} onChange={(e) => end(e.target.value)} />
				{from || to ? (
					<button
						type="button"
						onClick={() => {
							start("");
							end("");
						}}
					>
						清除日期
					</button>
				) : null}
			</div>
			<small className={css.note}>
				{sessions.length} 个会话 · {ledgerMode ? "pi.usage 账本" : "按消息记录"} {summary.tokens.toLocaleString()}{" "}
				tokens（缓存 {summary.cache}） · 费用估算 {summary.priced ? `$${summary.cost.toFixed(4)}` : "未知"}
				{loading ? " · 正在刷新…" : ""}
			</small>
			{sessions.map((s) =>
				s.problem ? (
					<small className={css.error} key={s.id}>
						{s.name} · {s.problem}
					</small>
				) : null,
			)}
			{error ? <small role="alert" className={css.error}>{error}</small> : null}
			<section className={css.models} aria-label="模型使用情况">
				<header>
					<strong>模型使用情况</strong>
					<div className={css.periods} role="group" aria-label="统计周期">
						{periods.map((p) => (
							<button
								key={p.id}
								type="button"
								aria-pressed={period === p.id}
								className={css.period}
								data-on={period === p.id || undefined}
								onClick={() => setPeriod(p.id)}
							>
								{p.label}
							</button>
						))}
					</div>
				</header>
				{rows.length === 0 ? (
					<p role="status" data-forge-state={loading ? "loading" : "empty"} className={css.status}>
						{loading && sessions.length === 0
							? "正在读取用量…"
							: sessions.length === 0
								? multiPlace
									? "还没有可统计的会话。"
									: "所选位置没有可统计的会话。"
								: "当前范围内没有用量记录。"}
					</p>
				) : (
					<table>
						<thead>
							<tr>
								{period === "all" ? null : <th>时间</th>}
								<th>供应商</th>
								<th>模型</th>
								<th>调用</th>
								<th>输入</th>
								<th>输出</th>
								<th>缓存</th>
								<th>费用估算 USD</th>
							</tr>
						</thead>
						<tbody>
							{rows.map((r) => (
								<tr key={r.key}>
									{period === "all" ? null : <td>{r.bucket}</td>}
									<td>{r.provider || "—"}</td>
									<td>{r.model || "—"}</td>
									<td>{r.count ?? "—"}</td>
									<td>{r.input.toLocaleString()}</td>
									<td>{r.output.toLocaleString()}</td>
									<td>{r.cache.toLocaleString()}</td>
									<td>{r.cost > 0 ? r.cost.toFixed(4) : "未知"}</td>
								</tr>
							))}
						</tbody>
					</table>
				)}
			</section>
		</>
	);
}

/**
 * The one-year heatmap of tokens per day (the year ending today). Its own hover state lives here, so moving over a
 * cell repaints only the grid, not the tables.
 */
const Heatmap = memo(function Heatmap({
	lookup,
	max,
	from,
	to,
	pickDay,
}: {
	lookup: ReadonlyMap<string, number>;
	max: number;
	from: string;
	to: string;
	pickDay: (day: string) => void;
}) {
	const [endDay] = useState(() => localDay(Date.now()));
	const [tip] = useState(() => Tooltip.createHandle<string>());
	const heat = useMemo(() => {
		const end = new Date(`${endDay}T12:00:00`);
		const startDate = new Date(end);
		startDate.setFullYear(end.getFullYear() - 1);
		startDate.setDate(startDate.getDate() + 1);
		const startDay = localDay(+startDate);
		const dayCount = Math.round((+end - +startDate) / 86400000) + 1; // 365, or 366 across a leap day
		const offset = startDate.getDay();
		const firstSunday = new Date(startDate);
		firstSunday.setDate(startDate.getDate() - offset);
		const cols = Math.ceil((offset + dayCount) / 7);
		const cells: { day?: string; col: number; row: number }[] = [];
		for (let col = 0; col < cols; col++) {
			for (let row = 0; row < 7; row++) {
				const d = new Date(firstSunday);
				d.setDate(firstSunday.getDate() + col * 7 + row);
				const day = localDay(+d);
				cells.push(day >= startDay && day <= endDay ? { day, col, row } : { col, row });
			}
		}
		const months: { col: number; label: string }[] = [{ col: 0, label: `${startDate.getMonth() + 1}月` }];
		let last = startDate.getMonth();
		for (const cell of cells) {
			if (!cell.day) continue;
			const d = new Date(`${cell.day}T12:00:00`);
			if (d.getDate() === 1 && d.getMonth() !== last) {
				if (cell.col - months[months.length - 1].col < 2) months.pop();
				months.push({ col: cell.col, label: `${d.getMonth() + 1}月` });
				last = d.getMonth();
			}
		}
		return { cells, months, cols, dayCount };
	}, [endDay]);
	return (
		<>
			<section className={css.heatWrap} aria-label="用量热力图">
				<div className={css.heatWeekdays} aria-hidden="true">
					<span className={css.heatWeekdaySpacer} />
					{WEEKDAYS.map((w) => (
						<span key={w} className={css.heatWeekday}>
							{w}
						</span>
					))}
				</div>
				<div className={css.heatScroll}>
					<div className={css.heatMonths} style={{ inlineSize: heat.cols * HEAT_COL - HEAT_GAP }}>
						{heat.months.map((m) => (
							<span
								key={`${m.col}-${m.label}`}
								className={css.heatMonth}
								style={{ insetInlineStart: m.col * HEAT_COL }}
							>
								{m.label}
							</span>
						))}
					</div>
					<div className={css.heatGrid}>
						{heat.cells.map(({ day, col, row }) => {
							if (!day) return <span key={`pad-${col}-${row}`} className={css.heatPad} />;
							const n = lookup.get(day);
							const selected = from === day && to === day;
							const level = n === undefined ? 0 : Math.min(4, Math.max(1, Math.ceil(Math.sqrt(n / max) * 4)));
							const text = `${day} · ${n === undefined ? "无记录" : `${n.toLocaleString()} tokens`}`;
							return (
								<Tooltip.Trigger
									handle={tip}
									payload={text}
									data-forge-custom=""
									aria-pressed={selected}
									key={day}
									type="button"
									className={css.heatCell}
									data-level={level || undefined}
									data-active={selected || undefined}
									aria-label={text}
									onClick={() => pickDay(day)}
								/>
							);
						})}
					</div>
				</div>
			</section>
			<small className={css.note}>
				共 {heat.dayCount} 天（近一年）· 灰格表示无记录 · 点格子按当天筛选（再点取消）
			</small>
			<Tooltip.Root handle={tip}>
				{({ payload }) => (
					<Tooltip.Portal>
						<Tooltip.Positioner>
							<Tooltip.Popup data-forge-tooltip="">{payload}</Tooltip.Popup>
						</Tooltip.Positioner>
					</Tooltip.Portal>
				)}
			</Tooltip.Root>
		</>
	);
});
