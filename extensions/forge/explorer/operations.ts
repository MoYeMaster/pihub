import { type Context, pathBelow } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import type { Input } from "./contract.ts";

function must<T>(r: { ok: true; value: T } | { ok: false; error: Error }) {
	if (!r.ok) throw r.error;
	return r.value;
}
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
function validPart(name: string) {
	return name.length > 0 && !/[\\:\x00-\x1f]/.test(name) && !/[. ]$/.test(name) && !/^\.git$/i.test(name);
}

export function parts(path: string) {
	const items = path ? path.split("/") : [];
	if (items.some((part) => !validPart(part))) throw Error("路径无效");
	return items;
}
type ExplorerEnv = Pick<ExecutionEnv,
	"joinPath" | "fileInfo" | "canonicalPath" | "exists" | "createDir" | "writeFile" |
	"listDir" | "readTextFile" | "readBinaryFile"
>;

export async function execute(
	env: ExplorerEnv,
	root: string,
	{ op, path, text, version }: Input,
	write: boolean,
	ctx: Context,
) {
	const join = async (base: string, name: string) => must(await env.joinPath([base, name], ctx));
	async function resolve(items: string[]) {
		let file = root;
		for (const name of items) {
			const next = await join(file, name);
			if (must(await env.fileInfo(next, ctx)).kind === "symlink") throw Error("链接不允许作编辑目标");
			file = must(await env.canonicalPath(next, ctx));
			if (pathBelow(root, file) === undefined) throw Error("超出项目范围");
		}
		return file;
	}
	const items = parts(path);
	if (write && (op === "new" || op === "mkdir")) {
		const name = items.pop();
		if (!name) throw Error("请输入名称");
		const file = await join(await resolve(items), name);
		if (must(await env.exists(file, ctx))) throw Error("目标已存在");
		if (op === "mkdir") must(await env.createDir(file, { recursive: false }, ctx));
		else must(await env.writeFile(file, "", ctx));
		return { ok: true };
	}
	const file = await resolve(items);
	const list = async (dir: string) =>
		must(await env.listDir(dir, ctx)).filter(
			(f) => (f.kind === "file" || f.kind === "directory") && validPart(f.name) && !/^node_modules$/i.test(f.name),
		);
	if (!write && op === "list")
		return {
			root,
			rows: (await list(file))
				.map(({ name, kind }) => ({ name, kind }))
				.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)),
		};
	if (!write && op === "search") {
		if (!text.trim() || text.length > 160) throw Error("请输入 1–160 字的搜索内容");
		const rows = [];
		let count = 0;
		const needle = text.toLowerCase(),
			queue = [""];
		while (queue.length && rows.length < 150 && count < 1200) {
			const rel = queue.shift()!;
			const dir = await resolve(parts(rel));
			for (const entry of await list(dir)) {
				if (++count > 1200 || rows.length >= 150) break;
				const key = rel ? rel + "/" + entry.name : entry.name;
				if (entry.kind === "directory") {
					queue.push(key);
					continue;
				}
				if (key.toLowerCase().includes(needle)) {
					rows.push({ key, line: 0, fragment: "" });
					continue;
				}
				if (entry.size > 256000 || entry.kind !== "file") continue;
				try {
					const r = await env.readTextFile(await resolve(parts(key)), ctx);
					if (!r.ok || r.value.includes("\0")) continue;
					const lines = r.value.split("\n");
					const i = lines.findIndex((l) => l.toLowerCase().includes(needle));
					if (i >= 0) rows.push({ key, line: i + 1, fragment: lines[i].trim().slice(0, 120) });
				} catch {
					ctx.abortSignal?.throwIfAborted();
				}
			}
		}
		return { rows, limited: count >= 1200 || rows.length >= 150 };
	}
	const info = must(await env.fileInfo(file, ctx));
	if (info.kind !== "file" || info.size > 1048576) throw Error("仅支持 1 MiB 以内的普通文件");
	if (!write && op === "stat") return { stamp: info.mtimeMs + ":" + info.size };
	const bytes = must(await env.readBinaryFile(file, ctx));
	const digest = hash(bytes);
	if (!write && op === "read") {
		const ext = path.split(".").pop()!.toLowerCase();
		if (["png", "jpg", "jpeg", "gif", "webp"].includes(ext))
			return {
				image: "data:image/" + (ext === "jpg" ? "jpeg" : ext) + ";base64," + Buffer.from(bytes).toString("base64"),
			};
		if (bytes.includes(0)) throw Error("二进制文件请使用原生预览");
		const source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
		return { source, version: digest, stamp: info.mtimeMs + ":" + info.size };
	}
	if (write && op === "save") {
		if (version !== digest) throw Error("磁盘内容已改变，已拒绝覆盖。请保留草稿后重新加载");
		if (bytes.includes(0) || text.includes("\0") || Buffer.byteLength(text) > 1048576)
			throw Error("不支持的格式或大小");
		new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		must(await env.writeFile(file, text, ctx));
		const saved = must(await env.fileInfo(file, ctx));
		return { version: hash(Buffer.from(text)), stamp: saved.mtimeMs + ":" + saved.size };
	}
	throw Error("操作不允许");
}
