import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

interface Instance {
	name: string;
	state: string;
	port: number | null;
	dataDir: string;
}
interface Profile {
	port: number | null;
	auto: boolean;
}
type Action = "open" | "start" | "stop" | "restart";
const states: Record<string, string> = {
	running: "运行中",
	stopped: "已停止",
	starting: "启动中",
	notAnswering: "未响应",
	supervisorNotAnswering: "管理进程未响应",
	unproven: "身份未验证",
	supervisorUnproven: "管理进程未验证",
};
const labels = { open: "打开", start: "启动", stop: "停止", restart: "重启" };
function profile(name: string): Profile {
	const raw = localStorage.getItem(`profile:${name}`);
	if (raw) {
		let value: unknown;
		try {
			value = JSON.parse(raw);
		} catch {
			return { port: null, auto: false };
		}
		if (
			value &&
			typeof value === "object" &&
			"auto" in value &&
			typeof value.auto === "boolean" &&
			"port" in value &&
			(value.port === null || typeof value.port === "number")
		)
			return { auto: value.auto, port: value.port };
	}
	return { port: null, auto: false };
}

function App() {
	const [pis, setPis] = useState<Instance[]>([]);
	const [busy, setBusy] = useState("正在读取实例…");
	const [error, setError] = useState("");
	const [auto, setAuto] = useState<boolean>();
	const [editing, setEditing] = useState<Instance>();
	const dialog = useRef<HTMLDialogElement>(null);
	const locked = useRef(false);
	const task = useCallback(async (message: string, work: () => Promise<void>) => {
		if (locked.current) return;
		locked.current = true;
		setBusy(message);
		setError("");
		try {
			await work();
		} catch (err) {
			setError(String(err));
		} finally {
			locked.current = false;
			setBusy("");
		}
	}, []);
	const refresh = useCallback(async () => {
		const list = await invoke<Instance[]>("instances");
		setPis(list);
		return list;
	}, []);
	useEffect(() => {
		void invoke<boolean>("autostart")
			.then(setAuto)
			.catch((err) => setError(String(err)));
		void task("正在读取实例…", async () => {
			const list = await refresh();
			const failures: string[] = [];
			for (const pi of list) {
				const config = profile(pi.name);
				if (config.auto && pi.state === "stopped") {
					setBusy(`正在启动 ${pi.name}…`);
					try {
						await invoke("manage", { action: "start", name: pi.name, port: config.port });
					} catch (err) {
						failures.push(`${pi.name}: ${err}`);
					}
				}
			}
			if (list.some((pi) => pi.state === "stopped" && profile(pi.name).auto)) await refresh();
			if (failures.length) setError(failures.join("；"));
		});
		const update = () => {
			if (!locked.current && !document.hidden && !dialog.current?.open) {
				locked.current = true;
				setBusy("同步中…");
				void refresh()
					.catch((err) => setError(String(err)))
					.finally(() => {
						locked.current = false;
						setBusy("");
					});
			}
		};
		window.addEventListener("focus", update);
		return () => window.removeEventListener("focus", update);
	}, [task, refresh]);
	async function refreshOnly() {
		await refresh();
	}
	function manage(action: Action, name: string, config = profile(name)) {
		void task(`正在${labels[action]} ${name}…`, async () => {
			await invoke("manage", { action, name, port: config.port });
			if (action === "start" || action === "restart") localStorage.setItem(`profile:${name}`, JSON.stringify(config));
			await refresh();
		});
	}
	function edit(pi?: Instance) {
		dialog.current?.querySelector("form")?.reset();
		setEditing(pi);
		dialog.current?.showModal();
	}
	const selected = editing && profile(editing.name);
	return (
		<main>
			<header>
				<div>
					<small>PI ROAM / DESKTOP</small>
					<h1>本机实例</h1>
				</div>
				<button type="button" disabled={!!busy} onClick={() => task("正在刷新…", refreshOnly)}>
					刷新
				</button>
				<button type="button" className="primary" disabled={!!busy} onClick={() => edit()}>
					＋ 新建实例
				</button>
			</header>
			<aside aria-live="polite">
				{busy || `共 ${pis.length} 个实例 · ${pis.filter((pi) => pi.state === "running").length} 个运行中`}
			</aside>
			{error && <p role="alert">{error}</p>}
			<section>
				{!pis.length && !busy && !error && <article>还没有本机实例。新建一个实例即可开始。</article>}
				{pis.map((pi) => {
					const running = pi.state === "running";
					return (
						<article key={pi.name}>
							<div className="info">
								<strong>{pi.name}</strong>
								<span className={running ? "online" : ""}>{states[pi.state] ?? "未知"}</span>
								{pi.port && <code>:{pi.port}</code>}
								{profile(pi.name).auto && <small>随桌面端启动</small>}
								<div className="path" title={pi.dataDir}>
									{pi.dataDir}
								</div>
							</div>
							<fieldset disabled={!!busy}>
								<button type="button" onClick={() => edit(pi)}>
									配置
								</button>
								{running && (
									<>
										<button type="button" onClick={() => manage("restart", pi.name)}>
											重启
										</button>
										<button type="button" onClick={() => manage("stop", pi.name)}>
											停止
										</button>
									</>
								)}
								{(running || pi.state === "stopped") && (
									<button type="button" className="primary" onClick={() => manage(running ? "open" : "start", pi.name)}>
										{running ? "打开" : "启动"}
									</button>
								)}
							</fieldset>
						</article>
					);
				})}
			</section>
			<footer>
				<label>
					<input
						type="checkbox"
						disabled={!!busy || auto === undefined}
						checked={auto ?? false}
						onChange={(e) => {
							const enabled = e.target.checked;
							void task("正在设置自启动…", async () => setAuto(await invoke<boolean>("autostart", { enabled })));
						}}
					/>
					登录系统后在后台启动
				</label>
				<small>关闭管理窗口后，仍可从系统托盘打开。</small>
			</footer>
			<dialog ref={dialog}>
				<form
					key={editing?.name ?? ""}
					onSubmit={(event) => {
						event.preventDefault();
						const form = new FormData(event.currentTarget);
						const name = String(form.get("name"));
						if (!editing && pis.some((pi) => pi.name === name)) {
							setError("实例已存在");
							dialog.current?.close();
							return;
						}
						const config = { port: Number(form.get("port")) || null, auto: form.has("auto") };
						dialog.current?.close();
						if (editing) {
							localStorage.setItem(`profile:${name}`, JSON.stringify(config));
							setPis([...pis]);
						} else manage("start", name, config);
					}}
				>
					<h2>{editing ? "实例配置" : "新建实例"}</h2>
					<label>
						实例名
						<input
							name="name"
							required
							readOnly={!!editing}
							defaultValue={editing?.name}
							pattern="[a-z0-9_][a-z0-9_\-]*"
							placeholder="如 work 或 default"
						/>
					</label>
					<label>
						端口
						<input
							name="port"
							type="number"
							min="1"
							max="65535"
							defaultValue={selected?.port ?? ""}
							placeholder="使用实例默认设置"
						/>
					</label>
					<small>下次从桌面端启动或重启时生效。恢复默认端口请先停止再启动。</small>
					<label>
						<input type="checkbox" name="auto" defaultChecked={selected?.auto} />
						随桌面端启动该实例
					</label>
					<div>
						<button type="button" onClick={() => dialog.current?.close()}>
							取消
						</button>{" "}
						<button type="submit" className="primary">
							{editing ? "保存" : "创建并启动"}
						</button>
					</div>
				</form>
			</dialog>
		</main>
	);
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
