import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import logo from "../src-tauri/icons/32x32.png?no-inline";
import { Environment } from "./environment";
import "./style.css";
const overlay = getCurrentWebview().label.startsWith("shell-overlay-");
if (overlay) document.documentElement.classList.add("overlay");

interface Instance {
	name: string;
	state: string;
	port: number | null;
	dataDir: string;
	custom?: boolean;
}
interface Profile {
	port: number | null;
	auto: boolean;
	note: string;
	source: string;
}
interface Desktop {
	active: string | null;
	panel: boolean;
}
type Control = "new" | "minimize" | "maximize" | "fullscreen" | "close" | "drag" | "panel" | "resume" | "reload";
const actions = {
	open: "打开",
	browser: "在浏览器打开",
	separate: "在独立窗口打开",
	start: "启动",
	stop: "停止",
	restart: "重启",
};
type Action = keyof typeof actions;
const states: Record<string, string> = {
	running: "运行中",
	stopped: "已停止",
	starting: "启动中",
	notAnswering: "未响应",
	supervisorNotAnswering: "管理进程未响应",
	unproven: "身份未验证",
	supervisorUnproven: "管理进程未验证",
};

function profile(name: string): Profile {
	const empty = { port: null, auto: false, note: "", source: "" };
	const raw = localStorage.getItem(`profile:${name}`);
	if (!raw) return empty;
	try {
		const value: unknown = JSON.parse(raw);
		if (
			value &&
			typeof value === "object" &&
			"auto" in value &&
			typeof value.auto === "boolean" &&
			"port" in value &&
			(value.port === null || typeof value.port === "number")
		) {
			return {
				auto: value.auto,
				port: value.port,
				source: "source" in value && typeof value.source === "string" ? value.source : "",
				note: "note" in value && typeof value.note === "string" ? value.note : "",
			};
		}
	} catch {
		return empty;
	}
	return empty;
}

const symbols = {
	panel: "M3 4h18v16H3zM9 4v16",
	new: "M12 5v14M5 12h14",
	minimize: "M5 12h14",
	fullscreen: "M9 4H4v5M15 4h5v5M4 15v5h5M20 15v5h-5",
	down: "M6 9l6 6 6-6",
	close: "M5 5l14 14M19 5 5 19",
	resume: "M9 5l7 7-7 7",
	reload: "M20 10a8 8 0 1 0-.8 6M20 4v6h-6",
	browser: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18",
	separate: "M14 4h6v6m0-6-9 9M10 5H4v15h15v-6",
	folder: "M2 6h8l2 2h10v12H2z",
	server: "M3 4h18v6H3zM3 14h18v6H3zM7 7h1M7 17h1",
};
function Icon({ name }: { name: keyof typeof symbols }) {
	return (
		<svg
			aria-hidden="true"
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.65"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d={symbols[name]} />
		</svg>
	);
}

function TitleBar({
	refresh,
	desktop,
	control,
	error,
}: {
	desktop: Desktop;
	refresh: () => void;
	control: (action: Control) => void;
	error: string;
}) {
	const { active, panel } = desktop;
	return (
		<header className="bar">
			<img alt="PiHub" width="22" height="22" src={logo} />
			<nav aria-label="应用菜单">
				<button type="button" title="新建窗口" onClick={() => control("new")}>
					新建
				</button>
			</nav>
			<button
				type="button"
				aria-label="拖动窗口，双击最大化或还原"
				className="drag"
				onMouseDown={(event) => {
					if (event.button === 0) control(event.detail === 2 ? "maximize" : "drag");
				}}
				onClick={(event) => {
					if (event.detail === 0) control("maximize");
				}}
			>
				<span title={error || (active ? `${active} — PiHub` : "PiHub")}>
					{error || (active ? `${active} — PiHub` : "PiHub")}
				</span>
			</button>
			{active && panel && (
				<button type="button" className="active" title={`返回 ${active}`} onClick={() => control("resume")}>
					<span>返回 {active}</span>
					<Icon name="resume" />
				</button>
			)}
			<button
				type="button"
				title="管理实例"
				aria-pressed={panel}
				onClick={() => control(active && panel ? "resume" : "panel")}
			>
				<Icon name="panel" />
				管理
			</button>
			<button
				type="button"
				title={panel ? "刷新实例" : "重新加载页面"}
				aria-label="刷新"
				onClick={() => (panel ? refresh() : control("reload"))}
			>
				<Icon name="reload" />
			</button>
			<div className="caption">
				{(
					[
						["minimize", "最小化"],
						["fullscreen", "全屏 / 退出全屏"],
						["close", "关闭窗口"],
					] as const
				).map(([id, title]) => (
					<button type="button" key={id} className={id} title={title} aria-label={title} onClick={() => control(id)}>
						<Icon name={id} />
					</button>
				))}
			</div>
		</header>
	);
}

function App() {
	const [desktop, setDesktop] = useState<Desktop>({ panel: true, active: null });
	const [pis, setPis] = useState<Instance[]>([]);
	const [busy, setBusy] = useState("正在读取实例…");
	const [error, setError] = useState("");
	const [auto, setAuto] = useState<boolean>();
	const [editing, setEditing] = useState<Instance | null>();
	const [source, setSource] = useState("");
	const [tools, setTools] = useState(false);
	const [dir, setDir] = useState("");
	const dialog = useRef<HTMLDialogElement>(null);
	const locked = useRef(false);
	const version = useRef(0);
	const [, changed] = useState(0);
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
		const revision = version.current;
		const fallback = Object.keys(localStorage)
			.filter((key) => key.startsWith("profile:"))
			.map((key) => profile(key.slice(8)).source)
			.find(Boolean);
		const list = await invoke<Instance[]>("instances", { source: fallback });
		if (revision === version.current) setPis(list);
		return list;
	}, []);
	useEffect(() => {
		let nativeChange = false;
		const shell = getCurrentWebview();
		const events = [
			shell.listen<Desktop>("desktop-state", ({ payload }) => {
				nativeChange = true;
				setDesktop(payload);
				if (!payload.panel) dialog.current?.close();
			}),
			shell.listen<Instance[]>("instances-changed", ({ payload }) => {
				version.current++;
				setPis(payload);
			}),
		];
		void task("正在读取实例…", async () => {
			await Promise.all(events);
			const initial = await invoke<Desktop & { boot: boolean }>("initial");
			if (!nativeChange) setDesktop(initial);
			void invoke<boolean>("autostart")
				.then(setAuto)
				.catch((err) => setError(String(err)));
			if (overlay) {
				const revision = version.current;
				const list = await invoke<Instance[]>("cached_instances");
				if (version.current === revision) setPis(list);
				return;
			}
			const list = await refresh();
			if (!initial.boot) return;
			const failures: string[] = [];
			for (const pi of list) {
				const config = profile(pi.name);
				if (!config.auto || pi.state !== "stopped") continue;
				setBusy(`正在启动 ${pi.name}…`);
				try {
					await invoke("manage", { action: "start", name: pi.name, source: config.source, port: config.port });
				} catch (err) {
					failures.push(`${pi.name}: ${err}`);
				}
			}
			if (failures.length) setError(failures.join("；"));
		});
		const sync = (event: StorageEvent) => {
			if (event.key?.startsWith("profile:")) changed((n) => n + 1);
			if (event.key === "desktop-autostart") setAuto(event.newValue === "true");
		};
		window.addEventListener("storage", sync);
		return () => {
			window.removeEventListener("storage", sync);
			for (const event of events)
				void event.then(
					(off) => off(),
					() => {},
				);
		};
	}, [task, refresh]);
	function control(action: Control) {
		void invoke("control", { action }).catch((err) => setError(String(err)));
	}
	function manage(action: Action, name: string) {
		if (action === "open" && name === desktop.active) {
			control("resume");
			return;
		}
		void task(`${actions[action]} ${name}…`, async () => {
			await invoke("manage", { action, name, source: profile(name).source, port: profile(name).port });
			if (action === "open") setDesktop({ active: name, panel: false });
		});
	}
	function edit(pi: Instance | null) {
		setError("");
		setDir("");
		setTools(false);
		setSource(pi ? profile(pi.name).source : "");
		setEditing(pi);
		dialog.current?.showModal();
	}
	const selected = editing && profile(editing.name);
	return (
		<>
			{!overlay && (
				<TitleBar
					refresh={() =>
						task("正在刷新…", async () => {
							await refresh();
						})
					}
					desktop={desktop}
					control={control}
					error={desktop.panel ? "" : error}
				/>
			)}
			{desktop.panel && (overlay || !desktop.active) && (
				<main>
					<div className="toolbar">
						<h1>本机实例</h1>
						<small aria-live="polite">
							{busy || `${pis.filter((pi) => pi.state === "running").length} / ${pis.length} 运行中`}
						</small>
						<button
							type="button"
							disabled={!!busy}
							onClick={() => {
								setError("");
								setSource("");
								setTools(true);
								dialog.current?.showModal();
							}}
						>
							运行环境
						</button>
						<button type="button" className="primary" disabled={!!busy} onClick={() => edit(null)}>
							<Icon name="new" />
							新建实例
						</button>
						{overlay && (
							<button type="button" title="关闭面板" onClick={() => control("resume")}>
								<Icon name="close" />
							</button>
						)}
					</div>
					{error && !tools && editing === undefined && <p role="alert">{error}</p>}
					<section>
						{!pis.length && !busy && !error && (
							<div className="empty">
								<Icon name="server" />
								还没有本机实例。点击「新建实例」开始。
							</div>
						)}
						{pis.map((pi) => {
							const config = profile(pi.name);
							const running = pi.state === "running";
							return (
								<article key={pi.name} data-active={pi.name === desktop.active}>
									<div className="info">
										<div className="summary">
											<Icon name={pi.custom ? "folder" : "server"} />
											<strong title={pi.name}>{pi.name}</strong>
											<span className={running ? "online" : ""}>{states[pi.state] ?? "未知"}</span>
											{pi.port && <code>:{pi.port}</code>}
											{config.auto && <small>自启</small>}
										</div>
										{config.note && <div className="note">{config.note}</div>}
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
												<div className="open-group">
													<button type="button" className="primary" onClick={() => manage("open", pi.name)}>
														{desktop.active === pi.name ? "返回" : "打开"}
													</button>
													<button
														type="button"
														className="primary"
														aria-label="更多打开方式"
														title="更多打开方式"
														popoverTarget={`open-${pi.name}`}
														onClick={(e) => {
															const rect = e.currentTarget.getBoundingClientRect();
															const menu = document.getElementById(`open-${pi.name}`);
															if (menu) {
																menu.style.right = `${window.innerWidth - rect.right}px`;
																menu.style.top = `${rect.bottom + 94 > window.innerHeight ? rect.top - 86 : rect.bottom + 4}px`;
															}
														}}
													>
														<Icon name="down" />
													</button>
													<div className="open-menu" popover="auto" id={`open-${pi.name}`}>
														{(["browser", "separate"] as const).map((action) => (
															<button
																key={action}
																type="button"
																popoverTarget={`open-${pi.name}`}
																popoverTargetAction="hide"
																onClick={() => manage(action, pi.name)}
															>
																<Icon name={action} />
																{actions[action]}
															</button>
														))}
													</div>
												</div>
											</>
										)}
										{pi.state === "stopped" && (
											<button type="button" className="primary" onClick={() => manage("start", pi.name)}>
												启动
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
									void task("正在设置自启动…", async () => {
										const value = await invoke<boolean>("autostart", { enabled });
										setAuto(value);
										localStorage.setItem("desktop-autostart", String(value));
									});
								}}
							/>
							登录系统后在后台启动
						</label>
						<small>可从系统托盘管理后台实例</small>
					</footer>
				</main>
			)}
			<dialog
				ref={dialog}
				onClose={() => {
					setEditing(undefined);
					setTools(false);
					setError("");
				}}
				onCancel={(event) => {
					if (busy) event.preventDefault();
				}}
			>
				{tools && (
					<div className="tools-panel">
						<h2>系统运行环境</h2>
						<Environment source={source} setSource={setSource} busy={busy} task={task} />
						{error && <p role="alert">{error}</p>}
						<button type="button" disabled={!!busy} onClick={() => dialog.current?.close()}>
							{busy || "关闭"}
						</button>
					</div>
				)}
				{editing !== undefined && (
					<form
						onSubmit={(event) => {
							event.preventDefault();
							const form = new FormData(event.currentTarget);
							const name = String(form.get("name"));
							if (!editing && pis.some((pi) => pi.name === name)) {
								setError("实例名已存在");
								return;
							}
							const config: Profile = {
								port: Number(form.get("port")) || null,
								auto: form.has("auto"),
								source: source.trim(),
								note: String(form.get("note")).trim(),
							};
							void task(editing ? "正在保存…" : "正在启动…", async () => {
								if (!editing)
									await invoke("manage", {
										action: "start",
										name,
										source: config.source,
										port: config.port,
										...(dir.trim() ? { dir: dir.trim() } : {}),
									});
								localStorage.setItem(`profile:${name}`, JSON.stringify(config));
								dialog.current?.close();
							});
						}}
					>
						<h2>{editing ? "实例配置" : "新建实例"}</h2>
						<fieldset disabled={!!busy}>
							<label>
								实例名
								<input
									name="name"
									required
									readOnly={!!editing}
									defaultValue={editing?.name}
									pattern="[a-z0-9_][a-z0-9_\-]*"
									title="小写字母、数字、下划线和连字符，不能以连字符开头"
									placeholder="如 work 或 default"
								/>
							</label>
							<label>
								备注
								<input name="note" defaultValue={selected?.note} placeholder="可选，说明实例用途" />
							</label>
							<div>
								<Environment source={source} setSource={setSource} busy={busy} task={task} />
								<label htmlFor="dir">数据目录</label>
								<div className="directory">
									<input
										id="dir"
										readOnly={!!editing}
										value={editing?.dataDir ?? dir}
										onChange={(event) => setDir(event.target.value)}
										placeholder="留空使用默认目录，或选择空目录"
									/>
									{!editing && (
										<button
											type="button"
											onClick={() =>
												task("正在选择目录…", async () => {
													const path = await invoke<string | null>("pick_folder");
													if (path) setDir(path);
												})
											}
										>
											<Icon name="folder" />
											选择目录
										</button>
									)}
								</div>
							</div>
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
							<small>下次启动或重启时生效。恢复默认端口请先停止再启动。</small>
							<label>
								<input type="checkbox" name="auto" defaultChecked={selected?.auto} />
								随桌面端启动该实例
							</label>
							{error && <p role="alert">{error}</p>}
							<div className="submit">
								<button type="button" onClick={() => dialog.current?.close()}>
									取消
								</button>
								<button type="submit" className="primary">
									{busy || (editing ? "保存" : "创建并启动")}
								</button>
							</div>
						</fieldset>
					</form>
				)}
			</dialog>
		</>
	);
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
