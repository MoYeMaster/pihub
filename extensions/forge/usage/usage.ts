import type { Sample } from "./types.ts";

export function unique(rows: Sample[]) {
	const seen = new Set<string>();
	return rows.filter((r) => {
		if (!r.id) return true;
		const key = JSON.stringify([r.provider, r.model, r.id]);
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

export function localDay(at: number) {
	const d = new Date(at);
	return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}

export function totals(rows: Sample[]) {
	return rows.reduce(
		(a, u) => ({
			tokens: a.tokens + u.input + u.output + u.cache,
			cache: a.cache + u.cache,
			cost: a.cost + (u.usd ?? 0),
			priced: a.priced + Number(u.usd !== null),
		}),
		{ tokens: 0, cache: 0, cost: 0, priced: 0 },
	);
}

export function byDay(rows: Sample[]) {
	const map = new Map<string, Sample[]>();
	for (const row of rows) {
		const day = localDay(row.at);
		if (!map.has(day)) map.set(day, []);
		map.get(day)!.push(row);
	}
	return [...map]
		.sort(([a], [b]) => b.localeCompare(a))
		.map(([day, list]) => ({ day, ...totals(list), count: list.length }));
}

export type Quota = { label: string; remaining: number; limit?: number; unit: string; reset?: string };
function amount(x: unknown) {
	if ((typeof x !== "string" && typeof x !== "number") || String(x).trim() === "" || !Number.isFinite(Number(x)))
		throw Error("额度数值无效");
	return Number(x);
}
export function parseQuota(input: unknown): Quota[] {
	if (!input || typeof input !== "object") throw Error("需要 JSON 对象");
	// The provider JSON has several independent response shapes. Validate the consumed values below.
	const data = input as {
		balance_infos?: unknown;
		data?: { total_credits?: unknown; total_usage?: unknown };
		rate_limit?: Record<string, { used_percent?: unknown; limit_window_seconds?: unknown; reset_at?: unknown }>;
		credits?: { has_credits?: unknown; balance?: unknown };
		windows?: unknown;
	};
	let list: Quota[] = [];
	if (Array.isArray(data.balance_infos))
		list = data.balance_infos.map((r: { total_balance?: unknown; currency?: unknown }) => ({
			label: "余额",
			remaining: amount(r.total_balance),
			unit: String(r.currency),
		}));
	else if (data.data?.total_credits != null && data.data?.total_usage != null)
		list = [
			{
				label: "积分",
				remaining: amount(data.data.total_credits) - amount(data.data.total_usage),
				limit: amount(data.data.total_credits),
				unit: "USD",
			},
		];
	else if (data.rate_limit) {
		for (const key of ["primary_window", "secondary_window"]) {
			const r = data.rate_limit[key];
			if (!r) continue;
			if (amount(r.used_percent) < 0 || amount(r.used_percent) > 100) throw Error("使用比例无效");
			list.push({
				label: r.limit_window_seconds === 18000 ? "5h" : r.limit_window_seconds === 604800 ? "周额度" : key,
				remaining: 100 - amount(r.used_percent),
				limit: 100,
				unit: "%",
				reset: r.reset_at ? new Date(amount(r.reset_at) * 1000).toISOString() : undefined,
			});
		}
		const credits = data.credits;
		if (credits && credits.has_credits === true && credits.balance != null)
			list.push({ label: "积分", remaining: amount(credits.balance), unit: "USD" });
	} else if (data.credits && data.credits.has_credits === true && data.credits.balance != null) {
		list = [{ label: "积分", remaining: amount(data.credits.balance), unit: "USD" }];
	} else if (Array.isArray(data.windows)) {
		list = data.windows.map(
			(r: { label?: unknown; unit?: unknown; remaining?: unknown; limit?: unknown; reset?: string | number }) => ({
				label: String(r.label),
				unit: String(r.unit),
				remaining: amount(r.remaining),
				limit: r.limit === undefined ? undefined : amount(r.limit),
				reset: r.reset ? new Date(r.reset).toISOString() : undefined,
			}),
		);
	}
	if (
		!list.length ||
		list.length > 20 ||
		list.some(
			(r) =>
				!Number.isFinite(r.remaining) ||
				!r.unit.trim() ||
				!r.label.trim() ||
				r.label === "undefined" ||
				r.unit === "undefined" ||
				r.label.length > 60 ||
				r.unit.length > 16 ||
				(r.limit !== undefined && r.limit < 0),
		)
	)
		throw Error("未识别余额或额度窗口");
	return list;
}
