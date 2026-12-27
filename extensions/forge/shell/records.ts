import type { EntriesPage, EntriesQuery } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
export type Meter = {
	at: number;
	provider: string;
	model: string;
	input: number;
	output: number;
	cache: number;
	usd: number | null;
	id: string;
};
export type Row = {
	id: number;
	kind: string;
	text: string;
	tools: string[];
	files: string[];
	size: number;
	usage: Meter[];
};
export async function readRows(entries: (query: EntriesQuery) => Promise<EntriesPage>, active: () => boolean) {
	const rows: Row[] = [];
	let maxEntry: EntriesQuery["maxEntry"];
	while (active()) {
		const page = await entries({ limit: 100, order: "descending", ...(maxEntry ? { maxEntry } : {}) });
		if (!active()) break;
		// The sessions contract describes items as Durable entries in display form, but exposes them as unknown[].
		const batch = page.items as EntryRecord[];
		for (const entry of batch) rows.push(summarize(entry));
		if (!page.more) return rows;
		// Roam returns each page oldest first even for a descending scan. The bound is inclusive.
		const oldest = batch[0]?.id;
		if (!oldest || oldest <= 1 || (maxEntry && oldest > maxEntry)) throw Error("会话分页异常");
		maxEntry = (oldest - 1) as EntryRecord["id"];
	}
	return [];
}

export function summarize(entry: EntryRecord): Row {
	const texts: string[] = [],
		tools: string[] = [],
		files = new Set<string>(),
		usage: Meter[] = [];
	const collect = (value: unknown, depth = 0) => {
		if (!value || typeof value !== "object" || depth > 6) return;
		for (const [k, v] of Object.entries(value)) {
			if (
				typeof v === "string" &&
				["path", "file", "filePath", "file_path", "outputPath"].includes(k) &&
				v.length < 2048
			)
				files.add(v);
			else if (typeof v === "object") collect(v, depth + 1);
		}
	};
	collect(entry.data);
	for (const m of entry.model || []) {
		if (m.role === "assistant" && m.usage) {
			const u = m.usage;
			usage.push({
				at: m.timestamp,
				model: m.model,
				provider: m.provider,
				input: u.input,
				output: u.output,
				cache: u.cacheRead + u.cacheWrite,
				usd: u.cost?.total > 0 ? u.cost.total : null,
				id: m.responseId || "",
			});
		}
		if (m.role === "toolResult") tools.push(m.toolName);
		if (typeof m.content === "string") texts.push(m.content);
		else if (Array.isArray(m.content))
			for (const part of m.content) {
				if (part.type === "text") texts.push(part.text);
				if (part.type === "toolCall") {
					tools.push(part.name);
					collect(part.arguments);
					texts.push(JSON.stringify(part.arguments));
				}
			}
	}
	return {
		id: entry.id,
		kind: entry.kind,
		text: texts.join("\n"),
		tools,
		files: [...files],
		usage,
		size: new TextEncoder().encode(JSON.stringify(entry)).length,
	};
}
export function totals(rows: Meter[]) {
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
export function localDay(at: number) {
	const d = new Date(at);
	return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join(
		"-",
	);
}
