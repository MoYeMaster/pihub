import type { ProviderTypeId, SignInMethod } from "@earendil-works/pi-roam/v1/providers";
import { parseQuota, type Quota } from "./usage.ts";

/** The JSON answer of a live quota lookup (`UsageQuota.check`). */
export type QuotaAnswer = { at?: number; list?: Quota[]; error?: string; account?: string; plan?: string };

const CHATGPT_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const ANTHROPIC_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const JWT_CLAIM = "https://api.openai.com/auth";
const supported = new Set(["openai", "openai-codex", "anthropic", "deepseek", "openrouter"]);

/** DeepSeek balance (CNY/USD) or OpenRouter credits, with the key from Pi Roam's provider credential. */
export async function online(vendor: string, key: string, request: typeof fetch = fetch): Promise<QuotaAnswer> {
	const url =
		vendor === "deepseek"
			? "https://api.deepseek.com/user/balance"
			: vendor === "openrouter"
				? "https://openrouter.ai/api/v1/credits"
				: "";
	if (!url) return { error: "不支持此供应商" };
	if (!key) return { error: "未在 Pi Roam 中找到该供应商的凭据" };
	try {
		const res = await request(url, {
			redirect: "error",
			signal: AbortSignal.timeout(10000),
			headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
		});
		if (!res.ok) return { error: `查询失败 · HTTP ${res.status}` };
		const data = await res.json();
		const list = parseQuota(vendor === "deepseek" ? { balance_infos: data.balance_infos } : { data: data.data });
		return { at: Date.now(), list };
	} catch {
		return { error: "无法连接或供应商响应格式有误" };
	}
}

function accountIdOf(access: string): string {
	try {
		const payload = JSON.parse(Buffer.from(access.split(".")[1] ?? "", "base64url").toString("utf8")) as
			| Record<string, unknown>
			| undefined;
		const auth = payload?.[JWT_CLAIM] as { chatgpt_account_id?: unknown } | undefined;
		return typeof auth?.chatgpt_account_id === "string" ? auth.chatgpt_account_id : "";
	} catch {
		return "";
	}
}

async function usageWithToken(access: string, accountId: string, request: typeof fetch): Promise<QuotaAnswer> {
	let data: unknown;
	try {
		const res = await request(CHATGPT_USAGE_URL, {
			redirect: "error",
			signal: AbortSignal.timeout(10000),
			headers: {
				Authorization: `Bearer ${access}`,
				...(accountId ? { "ChatGPT-Account-Id": accountId } : {}),
				"User-Agent": "codex-cli",
				Accept: "application/json",
			},
		});
		if (!res.ok) return { error: `查询失败 · HTTP ${res.status}` };
		data = await res.json();
	} catch {
		return { error: "无法连接或供应商响应格式有误" };
	}
	try {
		const list = parseQuota(data);
		const info = data as { email?: unknown; plan_type?: unknown };
		return {
			at: Date.now(),
			list,
			...(typeof info.email === "string" ? { account: info.email } : {}),
			...(typeof info.plan_type === "string" ? { plan: info.plan_type } : {}),
		};
	} catch (error) {
		return { error: error instanceof Error ? error.message : "未识别额度" };
	}
}

/** Claude subscription windows (5h and weekly) with Pi Roam's resolved access token. */
async function anthropicUsage(access: string, request: typeof fetch): Promise<QuotaAnswer> {
	let data: unknown;
	try {
		const res = await request(ANTHROPIC_USAGE_URL, {
			redirect: "error",
			signal: AbortSignal.timeout(10000),
			headers: {
				Authorization: `Bearer ${access}`,
				"anthropic-beta": "oauth-2025-04-20",
				Accept: "application/json",
			},
		});
		if (!res.ok) return { error: `查询失败 · HTTP ${res.status}` };
		data = await res.json();
	} catch {
		return { error: "无法连接或供应商响应格式有误" };
	}
	const windows = data as Record<string, unknown>;
	const list: Quota[] = [];
	for (const [key, label] of [
		["five_hour", "5h"],
		["seven_day", "周额度"],
		["seven_day_opus", "周额度 Opus"],
		["seven_day_sonnet", "周额度 Sonnet"],
	] as const) {
		const window = windows?.[key] as { utilization?: unknown; resets_at?: unknown } | null | undefined;
		if (!window || typeof window.utilization !== "number" || !Number.isFinite(window.utilization)) continue;
		list.push({
			label,
			remaining: Math.max(0, 100 - window.utilization),
			limit: 100,
			unit: "%",
			...(typeof window.resets_at === "string" ? { reset: window.resets_at } : {}),
		});
	}
	if (!list.length) return { error: "未识别额度窗口" };
	return { at: Date.now(), list };
}

/** Live quota for one exact provider. Its host resolves and, if necessary, refreshes the credential. */
export async function vendorQuota(
	providerType: ProviderTypeId,
	resolve: () => Promise<{ method: SignInMethod; key: string } | null>,
	request: typeof fetch = fetch,
): Promise<QuotaAnswer> {
	if (!supported.has(providerType)) return { error: "该供应商暂不支持自动查询额度" };
	let credential: Awaited<ReturnType<typeof resolve>>;
	try {
		credential = await resolve();
	} catch {
		return { error: "Pi Roam 无法获取有效凭据，请重试或检查供应商登录" };
	}
	if (!credential) return { error: "未在 Pi Roam 中找到该供应商的登录" };
	const { method, key } = credential;
	switch (providerType) {
		case "openai":
		case "openai-codex":
			return method === "oauth" ? usageWithToken(key, accountIdOf(key), request) : { error: "Pi Roam 中此供应商不是 OAuth 登录" };
		case "anthropic":
			return method === "oauth" ? anthropicUsage(key, request) : { error: "Pi Roam 中此供应商不是 OAuth 登录" };
		case "deepseek":
			return online("deepseek", method === "api_key" ? key : "", request);
		case "openrouter":
			return online("openrouter", key, request);
		default:
			return { error: "该供应商暂不支持自动查询额度" };
	}
}
