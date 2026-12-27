import { localDay, totals, type Meter } from "./records.ts";
export type Sample = Meter & { project: string; session: string };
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
	const data = input as Record<string, any>;
	let list: Quota[] = [];
	if (Array.isArray(data.balance_infos))
		list = data.balance_infos.map((r: any) => ({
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
	} else if (Array.isArray(data.windows)) {
		list = data.windows.map((r: any) => ({
			label: String(r.label),
			unit: String(r.unit),
			remaining: amount(r.remaining),
			limit: r.limit === undefined ? undefined : amount(r.limit),
			reset: r.reset ? new Date(r.reset).toISOString() : undefined,
		}));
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
