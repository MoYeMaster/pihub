import { Tooltip } from "@earendil-works/elanor-react";
import type { ThingId } from "@earendil-works/pi-roam/v1";
import { plugin, useAction, useHeld, useMe, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { type MouseEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import { UsageQuota } from "./contract.ts";
import { app } from "./plugin.ts";
import css from "./quota.module.css";
import { scheduleQuotaRefresh } from "./quota-refresh.ts";
import { quotaResetText } from "./quota-reset.ts";
import type { Quota } from "./usage.ts";

/** One provider's live quota, as `UsageQuota.check` answered it (kept in a page slot for a few minutes). */
export type QuotaEntry = { at: number; list?: Quota[]; error?: string; account?: string; plan?: string };
type Cache = Record<string, QuotaEntry>;
const FRESH_MS = 5 * 60 * 1000;
const COUNTDOWN_TICK_MS = 15_000;
const pending = new Map<string, Promise<void>>();

const QuotaCache = plugin(app.name).pageSlot("quota-cache", {
	initial: {} as Cache,
	stored: {
		version: 1,
		parse(value: unknown): Cache {
			if (!value || typeof value !== "object") return {};
			const cache: Cache = {};
			for (const [thing, raw] of Object.entries(value as Record<string, unknown>)) {
				if (!raw || typeof raw !== "object") continue;
				const entry = raw as Partial<QuotaEntry>;
				if (typeof entry.at !== "number" || !Number.isFinite(entry.at)) continue;
				const list = Array.isArray(entry.list) ? entry.list.filter(isQuota) : undefined;
				cache[thing] = {
					at: entry.at,
					...(list ? { list } : {}),
					...(typeof entry.error === "string" ? { error: entry.error.slice(0, 300) } : {}),
					...(typeof entry.account === "string" ? { account: entry.account.slice(0, 200) } : {}),
					...(typeof entry.plan === "string" ? { plan: entry.plan.slice(0, 40) } : {}),
				};
			}
			return cache;
		},
	},
});

function isQuota(value: unknown): value is Quota {
	if (!value || typeof value !== "object") return false;
	const q = value as Partial<Quota>;
	return (
		typeof q.label === "string" &&
		typeof q.unit === "string" &&
		typeof q.remaining === "number" &&
		Number.isFinite(q.remaining) &&
		(q.limit === undefined || typeof q.limit === "number") &&
		(q.reset === undefined || typeof q.reset === "string")
	);
}

function parseAnswer(text: string): QuotaEntry {
	try {
		const answer = JSON.parse(text) as {
			at?: number;
			list?: Quota[];
			error?: string;
			account?: string;
			plan?: string;
		};
		return {
			at: typeof answer.at === "number" ? answer.at : Date.now(),
			...(Array.isArray(answer.list) ? { list: answer.list.filter(isQuota) } : {}),
			...(typeof answer.error === "string" ? { error: answer.error } : {}),
			...(typeof answer.account === "string" ? { account: answer.account } : {}),
			...(typeof answer.plan === "string" ? { plan: answer.plan } : {}),
		};
	} catch {
		return { at: Date.now(), error: "额度数据无法解析" };
	}
}

/** Shares exact-provider checks between the quota marks and active runs. */
function useProviderQuota(thing: ThingId, name: string, mode: "on-open" | "while-active") {
	const [cache, setCache] = usePageSlot(QuotaCache);
	const held = useHeld(UsageQuota, {}, [] as const);
	const remote = held.kind === "ready" ? held.held : undefined;
	const { overlap, pending: acting } = useAction(remote);
	const entry = cache[thing];
	const refresh = useCallback(async () => {
		if (!remote) return;
		const running = pending.get(thing);
		if (running) {
			await running;
			return;
		}
		// Only checks for different providers may overlap (e.g. the model changes while a check is out).
		const job = overlap((ctx) => remote.plain.checkProvider({ provider: thing, name }, ctx)).then((result) => {
			const next: QuotaEntry =
				result.kind === "done" ? parseAnswer(result.value) : { at: Date.now(), error: result.error };
			// Cleared before the cache update renders, so the finished answer doesn't show as still loading.
			pending.delete(thing);
			setCache((previous) => {
				const before = previous[thing];
				// A failed refresh keeps the last quota and its reset deadline so the countdown continues.
				const kept = !next.list?.length && before?.list?.length ? { ...before, ...next, list: before.list } : next;
				return { ...previous, [thing]: kept };
			});
		});
		pending.set(thing, job);
		await job;
	}, [overlap, name, remote, setCache, thing]);
	useEffect(() => {
		if (!remote) return;
		if (mode === "while-active") return scheduleQuotaRefresh(entry?.at, refresh);
		if (entry && Date.now() - entry.at < FRESH_MS) return;
		void refresh();
	}, [remote, entry, mode, refresh]);
	return { entry, loading: acting || pending.has(thing), refresh, available: !!remote, heldKind: held.kind };
}

/** Refreshes a busy conversation's provider without drawing another badge; unmounting cancels the next check. */
export function ActiveQuotaRefresh({ provider, name }: Pick<BadgeProps, "provider" | "name">): null {
	useProviderQuota(provider, name, "while-active");
	return null;
}

/** A clock that ticks while a quota's hover card is open, independent of quota refreshes. */
function useQuotaClock(active: boolean): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!active) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), COUNTDOWN_TICK_MS);
		return () => clearInterval(timer);
	}, [active]);
	return active ? Math.max(now, Date.now()) : Date.now();
}

/** One row of the hover card, in three aligned columns: label, value, reset. */
function cardRow(q: Quota, now: number): { label: string; value: string; reset: string } {
	if (q.unit !== "%") return { label: q.label, value: formatMoney(q), reset: "" };
	const label = q.label === "周额度" ? "每周" : q.label.replace(/^周额度\s*/, "每周 ");
	return {
		label,
		value: `${Math.round(q.remaining)}%`,
		reset: quotaResetText(q.label, q.reset, now),
	};
}

function formatMoney(q: Quota): string {
	const amount = Number.isInteger(q.remaining) ? String(q.remaining) : String(+q.remaining.toFixed(2));
	return `${amount} ${q.unit}`;
}

const RING_RADIUS = 7;
const RING_STROKE = 2.4;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function polar(radius: number, deg: number): readonly [number, number] {
	const a = ((deg - 90) * Math.PI) / 180;
	return [10 + radius * Math.cos(a), 10 + radius * Math.sin(a)];
}

function arcPath(radius: number, start: number, end: number, sweep: 0 | 1): string {
	const [sx, sy] = polar(radius, start);
	const [ex, ey] = polar(radius, end);
	const large = Math.abs(end - start) > 180 ? 1 : 0;
	return `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${radius} ${radius} 0 ${large} ${sweep} ${ex.toFixed(2)} ${ey.toFixed(2)}`;
}

function fractionOf(q: Quota): number {
	const limit = q.limit !== undefined && q.limit > 0 ? q.limit : 100;
	return Math.max(0, Math.min(1, q.remaining / limit));
}

function colorOf(fraction: number): string {
	return fraction > 0.5 ? "#23a470" : fraction > 0.2 ? "#d9a441" : "#d9534f";
}

/** Window quotas as rings: one window is a full ring, two are two half rings with a 2px gap. */
function QuotaRings({ items }: { items: readonly Quota[] }) {
	const n = items.length;
	if (n === 1) {
		const fraction = fractionOf(items[0]);
		return (
			<svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true">
				<circle
					cx="10"
					cy="10"
					r={RING_RADIUS}
					fill="none"
					stroke="currentColor"
					strokeOpacity="0.22"
					strokeWidth={RING_STROKE}
				/>
				{fraction > 0 ? (
					<circle
						cx="10"
						cy="10"
						r={RING_RADIUS}
						fill="none"
						stroke={colorOf(fraction)}
						strokeWidth={RING_STROKE}
						strokeLinecap="butt"
						strokeDasharray={`${RING_CIRCUMFERENCE * fraction} ${RING_CIRCUMFERENCE}`}
						transform="rotate(-90 10 10)"
					/>
				) : null}
			</svg>
		);
	}
	const gapDeg = (2 / RING_RADIUS) * (180 / Math.PI);
	if (n === 2) {
		// Both half rings are filled from the bottom gap upward, so quota is deducted from the top down on both sides.
		const span = 180 - gapDeg;
		const halves = [
			{ start: 180 - gapDeg / 2, end: gapDeg / 2, sweep: 0 as const, direction: -1 },
			{ start: 180 + gapDeg / 2, end: 360 - gapDeg / 2, sweep: 1 as const, direction: 1 },
		];
		return (
			<svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true">
				{items.map((q, i) => {
					const half = halves[i];
					const fraction = fractionOf(q);
					return (
						<g key={q.label}>
							<path
								d={arcPath(RING_RADIUS, half.start, half.end, half.sweep)}
								fill="none"
								stroke="currentColor"
								strokeOpacity="0.22"
								strokeWidth={RING_STROKE}
							/>
							{fraction > 0 ? (
								<path
									d={arcPath(
										RING_RADIUS,
										half.start,
										half.start + half.direction * span * fraction,
										half.sweep,
									)}
									fill="none"
									stroke={colorOf(fraction)}
									strokeWidth={RING_STROKE}
								/>
							) : null}
						</g>
					);
				})}
			</svg>
		);
	}
	const step = 360 / n;
	const span = step - gapDeg;
	return (
		<svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true">
			{items.map((q, i) => {
				const start = i * step + gapDeg / 2;
				const end = start + span;
				const fraction = fractionOf(q);
				return (
					<g key={q.label}>
						<path
							d={arcPath(RING_RADIUS, start, end, 1)}
							fill="none"
							stroke="currentColor"
							strokeOpacity="0.22"
							strokeWidth={RING_STROKE}
						/>
						{fraction > 0 ? (
							<path
								d={arcPath(RING_RADIUS, start, start + span * fraction, 1)}
								fill="none"
								stroke={colorOf(fraction)}
								strokeWidth={RING_STROKE}
							/>
						) : null}
					</g>
				);
			})}
		</svg>
	);
}

/** A quota mark's state: its cached answer, whether a check is out, to check now, and whether it can be checked. */
type QuotaMarkState = {
	readonly entry: QuotaEntry | undefined;
	readonly loading: boolean;
	readonly refresh: () => Promise<void>;
	readonly blocked: boolean;
};

/**
 * The quota mark itself: numbers for balances, rings for windows, a hover card with the rows; a press refreshes it.
 * `fallback` draws the circle "!" when there is nothing to show (the model provider list's); without it a quota that
 * can't be checked draws nothing at all.
 */
function QuotaMark({
	entry,
	loading,
	refresh,
	blocked,
	fallback,
	inline,
}: QuotaMarkState & { readonly fallback: boolean; readonly inline?: boolean }) {
	const list = entry?.list ?? [];
	const [tipOpen, setTipOpen] = useState(false);
	const now = useQuotaClock(tipOpen);
	const refreshOnClick = (event: MouseEvent<HTMLButtonElement>) => {
		event.preventDefault();
		event.stopPropagation();
		void refresh();
	};
	const trigger = (content: ReactNode) => (
		<Tooltip.Root onOpenChange={setTipOpen}>
			<Tooltip.Trigger
				render={
					<button
						type="button"
						aria-label="刷新供应商额度"
						className={css.badge}
						data-loading={loading || undefined}
						data-inline={inline || undefined}
						data-forge-quota=""
						onClick={refreshOnClick}
						onMouseDown={(event) => event.preventDefault()}
					/>
				}
			>
				{content}
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner side="top" align="end">
					<Tooltip.Popup data-forge-tooltip="" className={css.tip}>
						{list.length > 0 ? (
							<>
								<div className={css.tipGrid}>
									{list.flatMap((q) => {
										const row = cardRow(q, now);
										return [
											<span key={`label:${q.label}:${q.unit}`} className={css.tipLabel}>
												{row.label}
											</span>,
											<span key={`value:${q.label}:${q.unit}`} className={css.tipValue}>
												{row.value}
											</span>,
											<span key={`reset:${q.label}:${q.unit}`} className={css.tipReset}>
												{row.reset}
											</span>,
										];
									})}
								</div>
								{entry?.error ? <span className={css.tipLine}>{entry.error}</span> : null}
							</>
						) : (
							<span className={css.tipLine}>
								{entry?.error ?? (blocked ? "仅实例所有者可查询额度" : "暂无额度数据")}
							</span>
						)}
					</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
	if (!list.length) {
		if (!fallback) return null;
		if (!entry && !blocked) return null;
		return trigger(
			<svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true">
				<circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.4" />
				<path d="M10 5.8 V10.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
				<circle cx="10" cy="13.8" r="0.95" fill="currentColor" />
			</svg>,
		);
	}
	const money = list.filter((q) => q.unit !== "%");
	const windows = list.filter((q) => q.unit === "%");
	return trigger(
		<>
			{money.map((q) => (
				<span key={`${q.label}:${q.unit}`} className={css.money}>
					{formatMoney(q)}
				</span>
			))}
			{windows.length > 0 ? <QuotaRings items={windows} /> : null}
		</>,
	);
}

/** A row's end for a model provider kind (`CodingRailRows.line`): numbers for balances, rings for windows. */
export function QuotaLine({ row }: { row: RailRow }) {
	return row.kind === "thing" ? <ProviderQuotaBadge provider={row.thing} name={row.name} placement="rail" /> : null;
}

/**
 * The chosen model provider's quota for the chat composer's footer: the same mark as the provider list (balances as
 * numbers, window quotas as rings, the same hover card and press to refresh); nothing when it can't be checked.
 */
type BadgeProps = { provider: ThingId; name: string; placement: "rail" | "composer" };

export function ProviderQuotaBadge(props: BadgeProps) {
	const me = useMe();
	return me?.kind === "person" && me.owner ? <QuotaBadge {...props} /> : null;
}

function QuotaBadge({ provider, name, placement }: BadgeProps) {
	const { entry, loading, refresh, available, heldKind } = useProviderQuota(provider, name, "on-open");
	return (
		<QuotaMark
			blocked={heldKind !== "loading" && !available}
			entry={entry}
			fallback={placement === "rail"}
			inline={placement === "composer"}
			loading={loading}
			refresh={refresh}
		/>
	);
}
