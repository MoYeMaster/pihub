import type { Context, Reference } from "@earendil-works/pi-roam/v1";
import type { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { parseQuota, type Quota } from "./usage.ts";
import { readCredential, type StoredCredential, saveCredential } from "./vault.ts";

/** The JSON answer of a live quota lookup (`UsageQuota.check`). */
export type QuotaAnswer = { at?: number; list?: Quota[]; error?: string; account?: string; plan?: string };

/** What a vendor lookup needs of the server: Pi Roam's data directory, its `Secrets` facet and the caller's context. */
export type QuotaContext = {
	readonly dataDir?: string;
	readonly secrets?: Reference<typeof Secrets>;
	readonly ctx: Context;
};

const CODEX_TOKEN_URL = "https://auth.openai.com/oauth/token";
const CHATGPT_TOKEN_URL = "https://auth.openai.com/api/accounts/oauth/token";
const ANTHROPIC_TOKEN_URL = "https://platform.claude.com/v1/oauth/token";
const ANTHROPIC_CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const CODEX_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
const CHATGPT_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const ANTHROPIC_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const JWT_CLAIM = "https://api.openai.com/auth";
const DIRECT_SCOPE = "chatgpt.tokens.use.direct";
const EXPIRY_MARGIN = 3 * 60 * 1000;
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

function isDirectChatGPT(credential: Record<string, unknown>, providerType: string): boolean {
	const scopes = credential.scopes;
	return (
		(Array.isArray(scopes) && scopes.includes(DIRECT_SCOPE)) ||
		(providerType === "openai" && typeof credential.clientId === "string")
	);
}

/** Refreshes an OAuth credential the way Pi Roam's own provider flow does, answering the new credential. */
async function refreshOAuth(
	credential: Record<string, unknown>,
	providerType: string,
	request: typeof fetch,
): Promise<Record<string, unknown> | undefined> {
	const refresh = typeof credential.refresh === "string" ? credential.refresh : "";
	if (!refresh) return undefined;
	if (providerType === "anthropic") {
		try {
			const res = await request(ANTHROPIC_TOKEN_URL, {
				method: "POST",
				redirect: "error",
				headers: { "Content-Type": "application/json", Accept: "application/json" },
				body: JSON.stringify({
					grant_type: "refresh_token",
					client_id: ANTHROPIC_CLIENT_ID,
					refresh_token: refresh,
				}),
				signal: AbortSignal.timeout(15000),
			});
			if (!res.ok) return undefined;
			const data = (await res.json()) as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown };
			if (
				typeof data.access_token !== "string" ||
				typeof data.refresh_token !== "string" ||
				typeof data.expires_in !== "number"
			)
				return undefined;
			return {
				...credential,
				access: data.access_token,
				refresh: data.refresh_token,
				expires: Date.now() + data.expires_in * 1000 - 5 * 60 * 1000,
			};
		} catch {
			return undefined;
		}
	}
	const direct = isDirectChatGPT(credential, providerType);
	const clientId =
		typeof credential.clientId === "string" && credential.clientId
			? credential.clientId
			: direct
				? ""
				: CODEX_CLIENT_ID;
	if (!clientId) return undefined;
	const body: Record<string, string> = { grant_type: "refresh_token", refresh_token: refresh, client_id: clientId };
	if (direct) body.resource = "https://api.openai.com/v1";
	try {
		const res = await request(direct ? CHATGPT_TOKEN_URL : CODEX_TOKEN_URL, {
			method: "POST",
			redirect: "error",
			headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
			body: new URLSearchParams(body),
			signal: AbortSignal.timeout(15000),
		});
		if (!res.ok) return undefined;
		const data = (await res.json()) as {
			access_token?: unknown;
			refresh_token?: unknown;
			expires_in?: unknown;
			scope?: unknown;
		};
		if (
			typeof data.access_token !== "string" ||
			typeof data.refresh_token !== "string" ||
			typeof data.expires_in !== "number"
		)
			return undefined;
		const scopes = typeof data.scope === "string" ? data.scope.split(/\s+/).filter(Boolean) : credential.scopes;
		if (direct && (!Array.isArray(scopes) || !scopes.includes(DIRECT_SCOPE))) return undefined;
		return {
			...credential,
			access: data.access_token,
			refresh: data.refresh_token,
			expires: Date.now() + data.expires_in * 1000 - EXPIRY_MARGIN,
			...(scopes === undefined ? {} : { scopes }),
		};
	} catch {
		return undefined;
	}
}

/** Refreshes `stored`'s OAuth credential when it is expired, saving the new one back to Pi Roam's vault. */
async function freshOAuth(
	stored: StoredCredential,
	context: QuotaContext,
	request: typeof fetch,
): Promise<{ access: string } | { error: string }> {
	const credential = stored.credential;
	if (credential.type !== "oauth" || typeof credential.access !== "string")
		return { error: "Pi Roam 中此供应商不是 OAuth 登录" };
	const expires = typeof credential.expires === "number" ? credential.expires : 0;
	if (expires <= 0 || expires > Date.now() + EXPIRY_MARGIN) return { access: credential.access };
	if (stored.holder) return { error: "Pi Roam 正在刷新此登录，请稍后再试" };
	const next = await refreshOAuth(credential, stored.providerType, request);
	if (!next) return { error: "Pi Roam 中的登录已过期且刷新失败，请重新登录" };
	if (context.secrets) {
		const saved = await saveCredential(context.dataDir, context.secrets, stored, next, context.ctx);
		if (!saved) return { error: "凭据已刷新但未能写回 Pi Roam，请重新登录" };
	}
	return { access: next.access as string };
}

/** ChatGPT / Codex subscription quota with Pi Roam's own stored OAuth credential. */
async function chatgptStored(
	stored: StoredCredential,
	context: QuotaContext,
	request: typeof fetch,
): Promise<QuotaAnswer> {
	const fresh = await freshOAuth(stored, context, request);
	if ("error" in fresh) return fresh;
	const accountId =
		typeof stored.credential.accountId === "string" && stored.credential.accountId
			? stored.credential.accountId
			: accountIdOf(fresh.access);
	return usageWithToken(fresh.access, accountId, request);
}

/** Claude subscription windows (5h and weekly) with Pi Roam's own Anthropic OAuth credential. */
async function anthropicStored(
	stored: StoredCredential,
	context: QuotaContext,
	request: typeof fetch,
): Promise<QuotaAnswer> {
	const fresh = await freshOAuth(stored, context, request);
	if ("error" in fresh) return fresh;
	let data: unknown;
	try {
		const res = await request(ANTHROPIC_USAGE_URL, {
			redirect: "error",
			signal: AbortSignal.timeout(10000),
			headers: {
				Authorization: `Bearer ${fresh.access}`,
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

/** Live quota for one exact model provider row, using only its stored sign-in. */
export async function vendorQuota(
	row: Parameters<typeof readCredential>[1],
	context: QuotaContext,
	request: typeof fetch = fetch,
): Promise<QuotaAnswer> {
	const { providerType } = row;
	if (!supported.has(providerType)) return { error: "该供应商暂不支持自动查询额度" };
	if (!context.secrets) return { error: "无法读取 Pi Roam 凭据" };
	const stored = await readCredential(context.secrets, row, context.ctx);
	if (!stored) return { error: "未在 Pi Roam 中找到该供应商的登录" };
	const credential = stored.credential;
	switch (providerType) {
		case "openai":
		case "openai-codex":
			return chatgptStored(stored, context, request);
		case "anthropic":
			return anthropicStored(stored, context, request);
		case "deepseek":
			return online(
				"deepseek",
				credential.type === "api_key" && typeof credential.key === "string" ? credential.key : "",
				request,
			);
		case "openrouter": {
			const key =
				credential.type === "api_key" && typeof credential.key === "string"
					? credential.key
					: credential.type === "oauth" && typeof credential.access === "string"
						? credential.access
						: "";
			return online("openrouter", key, request);
		}
		default:
			return { error: "该供应商暂不支持自动查询额度" };
	}
}
