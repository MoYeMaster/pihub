import type { Context } from "@earendil-works/pi-roam/v1";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { pid } from "node:process";
import type { Input } from "./contract.ts";

type Meta = { title: string; task: string; kind: "终端" | "后台任务" };
type RuntimeHost = Pick<MachineHost, "platform" | "terminals"> & { env: Pick<MachineHost["env"], "exec"> };
export type Proc = { pid: number; name: string; cpu: number | null; memory: number | null; kind: string };
function plain(s: string) {
	return s
		.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, "")
		.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "")
		.replace(/[\x00-\x08\x0b-\x1f]/g, "");
}
async function processes(
	host: RuntimeHost,
	root: string,
	ctx: Context,
	workers: readonly number[],
	local: boolean,
) {
	const win = host.platform === "windows";
	const args = win
		? [
				"powershell.exe",
				"-NoProfile",
				"-NonInteractive",
				"-Command",
				"Get-Process | ForEach-Object { [string]$_.Id + ' ' + [string]$_.CPU + ' ' + [string]$_.WorkingSet64 + ' ' + $_.ProcessName }",
			]
		: ["ps", "-axo", "pid=,time=,rss=,comm="];
	let text = "";
	const r = await host.env.exec(
		args,
		{
			cwd: root,
			timeout: 12000,
			onOutput: (s, _, i) => {
				if (i.stream === "stdout" && text.length < 1500000) text += s;
			},
		},
		ctx,
	);
	if (!r.ok || r.value.exitCode !== 0) throw Error("系统进程采样不可用");
	const rows: Proc[] = [];
	for (const line of text.trim().split(/\r?\n/)) {
		const m = /^\s*(\d+) (\S*) +(\d+) +(.+)$/.exec(win ? line : line.trim().replace(/\s+/g, " "));
		if (!m) continue;
		const id = Number(m[1]);
		const seconds = win
			? Number(m[2])
			: m[2]
					.split("-")
					.at(-1)!
					.split(":")
					.reduce((a, v) => a * 60 + Number(v), 0) + (m[2].includes("-") ? Number(m[2].split("-")[0]) * 86400 : 0);
		rows.push({
			pid: id,
			name: m[4],
			cpu: m[2] && Number.isFinite(seconds) ? seconds : null,
			memory: Number(m[3]) * (win ? 1 : 1024),
			kind: local && id === pid ? "Roam Server" : local && workers.includes(id) ? "Agent Worker" : "普通 / 未归类",
		});
	}
	return rows.sort(
		(a, b) =>
			Number(a.kind.startsWith("普通")) - Number(b.kind.startsWith("普通")) || (b.memory || 0) - (a.memory || 0),
	);
}
export async function execute(
	host: RuntimeHost,
	root: string,
	{ op, path, text, version }: Input,
	write: boolean,
	ctx: Context,
	scope: string,
	local: boolean,
	owner: boolean,
	workers: readonly number[],
) {
	const t = host.terminals;
	if (!write && op === "processes") {
		if (!owner) throw Error("仅限实例所有者采样系统进程");
		return processes(host, root, ctx, workers, local);
	}
	if (!write && op === "status") {
		const list = t ? await t.list(scope) : [];
		return {
			root,
			platform: host.platform,
			owner,
			local,
			available: !!t,
			jobs: list.map((r) => ({
				id: r.id,
				pid: r.pid,
				tag: r.tag as Meta,
				started: r.startedAt,
				exit: r.exitCode,
				bytes: r.end,
			})),
		};
	}
	if (!t) throw Error("此 Machine 没有可用的 pi-env 终端服务");
	if (write && (op === "open" || op === "run")) {
		if (text.length > 8192 || text.includes("\0") || path.length > 120 || version.length > 180)
			throw Error("内容过长或无效");
		if (op === "run" && !text.trim()) throw Error("请输入任务命令");
		const argv =
			op === "open"
				? undefined
				: host.platform === "windows"
					? ["powershell.exe", "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", text]
					: ["/bin/sh", "-c", text];
		const tag: Meta = {
			title: path.trim() || (argv ? "后台任务" : "终端"),
			task: version,
			kind: argv ? "后台任务" : "终端",
		};
		const term = await t.open({
			cwd: root,
			cols: 120,
			rows: 32,
			env: { TERM: "dumb", NO_COLOR: "1" },
			...(argv ? { argv } : {}),
			keep: { scope, tag },
			onData: () => {},
		});
		term.exited.catch(() => {});
		const id = term.kept;
		term.detach();
		return { id };
	}
	const item = (await t.list(scope)).find((r) => r.id === path);
	if (!item) throw Error("终端已关闭");
	if (write && op === "close") {
		await t.close(scope, item.id);
		return { closed: true };
	}
	if ((!write && op === "output") || (write && op === "send")) {
		if (write && (item.exitCode !== null || (item.tag as Meta).kind !== "终端" || text.length > 8192))
			throw Error("终端不接受输入");
		const decoder = new TextDecoder();
		let output = "",
			received = 0;
		const from = Math.max(0, item.end - 65536);
		const term = await t.attach({
			id: item.id,
			scope,
			from,
			onData: (bytes, start) => {
				output = (output + decoder.decode(bytes, { stream: true })).slice(-65536);
				received = start + bytes.length;
			},
		});
		term.exited.catch(() => {});
		try {
			if (write) {
				term.write(text + "\r");
				await new Promise((resolve) => setTimeout(resolve, 250));
			}
			for (let i = 0; i < 30 && received < item.end; i++) await new Promise((resolve) => setTimeout(resolve, 20));
			return { text: plain(output), truncated: from > 0 || !!term.attached?.skipped };
		} finally {
			term.detach();
		}
	}
	throw Error("不允许操作此进程");
}
