#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{path::PathBuf, process::Command};
use tauri::{
    menu::MenuBuilder, tray::TrayIconBuilder, AppHandle, Manager, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt;

fn manager(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅管理窗口可操作实例".into());
    }
    Ok(())
}

fn cli() -> Result<Command, String> {
    if let Some(path) = std::env::var_os("PI_DESKTOP_CLI") {
        let path = PathBuf::from(path);
        if !path.is_absolute() || !path.is_file() {
            return Err("PI_DESKTOP_CLI 需要指向 pi-roam 的绝对路径".into());
        }
        return Ok(Command::new(path));
    }
    #[cfg(debug_assertions)]
    {
        let bin = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../roam/src/bin.ts");
        let mut node = Command::new("node");
        node.arg("--conditions=source").arg(bin);
        Ok(node)
    }
    #[cfg(not(debug_assertions))]
    {
        #[cfg(windows)]
        let (base, suffix) = ("LOCALAPPDATA", "Pi/install/bin/pi-roam.cmd");
        #[cfg(not(windows))]
        let (base, suffix) = ("HOME", ".local/bin/pi-roam");
        let path = std::env::var_os(base)
            .map(PathBuf::from)
            .map(|p| p.join(suffix));
        match path {
            Some(path) if path.is_file() => Ok(Command::new(path)),
            _ => Err("请安装 Pi Roam CLI 或指定 PI_DESKTOP_CLI".into()),
        }
    }
}

async fn run(mut cmd: Command) -> Result<String, String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let out = tauri::async_runtime::spawn_blocking(move || cmd.output())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("无法运行 Pi Roam：{e}"))?;
    if !out.status.success() {
        let error = String::from_utf8_lossy(&out.stderr);
        return Err(error
            .lines()
            .filter(|s| !s.contains("http://") && !s.contains("https://"))
            .next_back()
            .unwrap_or("Pi Roam 命令失败")
            .into());
    }
    String::from_utf8(out.stdout).map_err(|e| e.to_string())
}

#[derive(serde::Deserialize, serde::Serialize)]
struct Instance {
    name: String,
    state: String,
    port: Option<u16>,
    #[serde(rename = "dataDir")]
    data_dir: String,
}

#[derive(serde::Deserialize)]
struct Listing {
    pis: Vec<Instance>,
}

#[tauri::command]
async fn instances(window: WebviewWindow) -> Result<Vec<Instance>, String> {
    manager(&window)?;
    let mut cmd = cli()?;
    cmd.args(["list", "--json"]);
    let listing: Listing = serde_json::from_str(&run(cmd).await?).map_err(|e| e.to_string())?;
    Ok(listing.pis)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum Action {
    Start,
    Open,
    Stop,
    Restart,
}

fn owner_url(output: &str) -> Result<Url, String> {
    let link = output
        .lines()
        .find_map(|line| line.rsplit_once(". Open ").map(|(_, link)| link));
    link.and_then(|link| Url::parse(link).ok())
        .filter(|url| {
            url.scheme() == "http"
                && matches!(url.host_str(), Some("127.0.0.1" | "localhost"))
                && url.port().is_some()
                && url.username().is_empty()
                && url.password().is_none()
                && matches!(
                    url.path(),
                    "/_pi-roam/sign-in/owner/" | "/_p4/sign-in/owner/"
                )
                && url.fragment().is_some_and(|token| !token.is_empty())
        })
        .ok_or_else(|| "未获取到本机实例登录链接，请检查登录插件".into())
}

fn reveal(window: WebviewWindow) -> tauri::Result<()> {
    window.show()?;
    window.unminimize()?;
    window.set_focus()
}

#[tauri::command]
async fn manage(
    window: WebviewWindow,
    action: Action,
    name: String,
    port: Option<u16>,
) -> Result<(), String> {
    manager(&window)?;
    // The Windows launcher is a .cmd file. Only pass CLI identifiers and numeric ports.
    if name.is_empty()
        || name.starts_with('-')
        || !name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_'))
    {
        return Err("实例名仅支持小写字母、数字、下划线和连字符，不能以连字符开头".into());
    }
    let app = window.app_handle();
    let label = format!("pi-{name}");
    if matches!(action, Action::Open) {
        if let Some(view) = app.get_webview_window(&label) {
            return reveal(view).map_err(|e| e.to_string());
        }
    }
    let mut cmd = cli()?;
    cmd.arg(match action {
        Action::Start | Action::Open => "start",
        Action::Restart => "restart",
        Action::Stop => "stop",
    })
    .args(["--pi", &name]);
    if matches!(action, Action::Start | Action::Restart) {
        if let Some(port) = port {
            cmd.arg("--port").arg(port.to_string());
        }
    }
    let output = run(cmd).await?;
    match action {
        Action::Open => {
            // Keep the single-use secret out of the React manager and restrict navigation to this Pi.
            let url = owner_url(&output)?;
            let origin = url.origin();
            WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
                .title(format!("Pi Roam · {name}"))
                .inner_size(1200., 820.)
                .on_navigation(move |next| next.origin() == origin)
                .build()
                .map_err(|_| "无法创建实例窗口".to_string())?;
        }
        Action::Stop | Action::Restart => {
            if let Some(view) = app.get_webview_window(&label) {
                view.destroy().map_err(|e| e.to_string())?;
            }
        }
        Action::Start => {}
    }
    Ok(())
}

#[tauri::command]
fn autostart(window: WebviewWindow, enabled: Option<bool>) -> Result<bool, String> {
    manager(&window)?;
    let auto = window.app_handle().autolaunch();
    if let Some(enabled) = enabled {
        (if enabled {
            auto.enable()
        } else {
            auto.disable()
        })
        .map_err(|e| e.to_string())?;
    }
    auto.is_enabled().map_err(|e| e.to_string())
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = reveal(window);
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg("--background")
                .build(),
        )
        .invoke_handler(tauri::generate_handler![instances, manage, autostart])
        .setup(|app| {
            let menu = MenuBuilder::new(app)
                .text("show", "管理实例")
                .separator()
                .text("quit", "退出桌面端（保留实例）")
                .build()?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Pi Roam Desktop")
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            if !std::env::args_os().any(|arg| arg == "--background") {
                show(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    if window.hide().is_ok() {
                        api.prevent_close();
                    }
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("Pi Roam Desktop failed to start");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_running_and_stopped_instances() {
        let list: Listing = serde_json::from_str(r#"{"v":1,"pis":[{"name":"default","state":"running","dataDir":"/a","port":8799},{"name":"dev","state":"stopped","dataDir":"/b"}]}"#).unwrap();
        assert_eq!(list.pis[0].port, Some(8799));
        assert_eq!(list.pis[1].port, None);
    }

    #[test]
    fn opens_only_local_owner_links() {
        let line = "Pi Roam on /data, port 8799. Open http://127.0.0.1:8799/_pi-roam/sign-in/owner/#example\r\n";
        assert_eq!(owner_url(line).unwrap().fragment(), Some("example"));
        assert!(owner_url(&line.replace("127.0.0.1", "example.org")).is_err());
        assert!(owner_url(&line.replace("owner", "other")).is_err());
        assert!(owner_url(&line.replace("#example", "")).is_err());
    }
}
