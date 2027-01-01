// Drive Roam's named Pis and desktop-registered --dir instances through the CLI.
use crate::{environment, tray, windows};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    process::Command,
};
use tauri::{async_runtime::Mutex, AppHandle, Emitter, EventTarget, Manager, Url, Webview};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

pub fn cli() -> Result<Command, String> {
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

async fn run(mut cmd: Command, status: bool) -> Result<String, String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let out = tauri::async_runtime::spawn_blocking(move || cmd.output())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("无法运行 Pi Roam：{e}"))?;
    if !out.status.success() && !(status && out.status.code() == Some(1)) {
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

#[derive(Clone, serde::Deserialize, serde::Serialize)]
pub struct Instance {
    pub name: String,
    pub state: String,
    pub port: Option<u16>,
    #[serde(default)]
    custom: bool,
    #[serde(rename = "dataDir")]
    data_dir: String,
}

#[derive(serde::Deserialize)]
struct Listing {
    pis: Vec<Instance>,
}

#[derive(serde::Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Start,
    Open,
    Separate,
    Browser,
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

#[derive(Default)]
pub struct Catalog {
    list: Option<Vec<Instance>>,
    fallback: Option<String>,
    using_fallback: bool,
    paths: BTreeMap<String, String>,
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('-')
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_'))
}

fn valid_path(dir: &str) -> bool {
    Path::new(dir).is_absolute()
        && !dir.chars().any(char::is_control)
        && (!cfg!(windows) || !dir.contains(['"', '%', '!', '^', '&', '|', '<', '>']))
}

fn command(
    mut cmd: Command,
    action: &str,
    name: &str,
    dir: Option<&str>,
) -> Result<Command, String> {
    // A .cmd launcher passes the arguments through the Windows command interpreter.
    if !valid_name(name) {
        return Err("实例名仅支持小写字母、数字、下划线和连字符，不能以连字符开头".into());
    }
    cmd.arg(action);
    match dir {
        Some(path) if valid_path(path) => cmd.args(["--dir", path]),
        Some(_) => return Err("请选择绝对路径，Windows 路径不能包含命令行特殊字符".into()),
        None => cmd.args(["--pi", name]),
    };
    Ok(cmd)
}

fn registry(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join("directories.json"))
        .map_err(|e| e.to_string())
}

fn load(app: &AppHandle) -> Result<BTreeMap<String, String>, String> {
    match fs::read(registry(app)?) {
        Ok(data) => serde_json::from_slice(&data).map_err(|e| format!("实例目录配置无效：{e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(e) => Err(e.to_string()),
    }
}

fn save(app: &AppHandle, paths: &BTreeMap<String, String>) -> Result<(), String> {
    let file = registry(app)?;
    let temp = file.with_extension("tmp");
    let data = serde_json::to_vec_pretty(paths).map_err(|e| e.to_string())?;
    fs::create_dir_all(file.parent().unwrap())
        .and_then(|_| fs::write(&temp, data))
        .and_then(|_| fs::rename(temp, file))
        .map_err(|e| e.to_string())
}

fn status_fields(text: &str) -> (&'static str, Option<u16>) {
    match text.lines().next() {
        Some("running") => (
            "running",
            text.lines()
                .find_map(|line| line.trim_start().strip_prefix("port ")?.trim().parse().ok()),
        ),
        Some("not running") => ("stopped", None),
        Some("starting") => ("starting", None),
        _ => ("unknown", None),
    }
}

async fn named(cmd: Result<Command, String>) -> Result<Vec<Instance>, String> {
    let mut cmd = cmd?;
    cmd.args(["list", "--json"]);
    Ok(serde_json::from_str::<Listing>(&run(cmd, false).await?)
        .map_err(|e| e.to_string())?
        .pis)
}

async fn refresh(app: &AppHandle, catalog: &mut Catalog) -> Result<Vec<Instance>, String> {
    let (mut list, source) = match named(cli()).await {
        Ok(list) => (list, None),
        Err(e) => match catalog.fallback.as_deref() {
            Some(path) => (named(environment::cli(path)).await?, Some(path)),
            None => return Err(e),
        },
    };
    let paths = load(app)?;
    for (name, dir) in &paths {
        if list.iter().any(|pi| pi.name == *name) {
            return Err(format!(
                "自定义实例 {name} 与命名实例重名，请检查 directories.json"
            ));
        }
        let (state, port) = if Path::new(dir).is_dir() {
            let text = run(
                command(
                    source.map_or_else(cli, environment::cli)?,
                    "status",
                    name,
                    Some(dir),
                )?,
                true,
            )
            .await?;
            status_fields(&text)
        } else {
            ("unknown", None)
        };
        list.push(Instance {
            name: name.clone(),
            state: state.into(),
            port,
            custom: true,
            data_dir: dir.clone(),
        });
    }
    catalog.using_fallback = source.is_some();
    catalog.paths = paths;
    catalog.list = Some(list.clone());
    tray::sync(app, &list).map_err(|e| e.to_string())?;
    for label in app.windows().keys() {
        for prefix in ["shell", "shell-overlay"] {
            let _ = app.emit_to(
                EventTarget::webview(format!("{prefix}-{label}")),
                "instances-changed",
                &list,
            );
        }
    }
    Ok(list)
}

#[tauri::command]
pub async fn cached_instances(webview: Webview) -> Result<Vec<Instance>, String> {
    windows::manager(&webview)?;
    let state = webview.state::<Mutex<Catalog>>();
    let catalog = state.lock().await;
    Ok(catalog.list.clone().unwrap_or_default())
}

#[tauri::command]
pub async fn instances(webview: Webview, source: Option<String>) -> Result<Vec<Instance>, String> {
    windows::manager(&webview)?;
    let state = webview.state::<Mutex<Catalog>>();
    let mut catalog = state.lock().await;
    if let Some(source) = source.filter(|s| !s.is_empty()) {
        catalog.fallback = Some(source);
    }
    refresh(webview.app_handle(), &mut catalog).await
}

pub async fn sync(app: &AppHandle) -> Result<Vec<Instance>, String> {
    let state = app.state::<Mutex<Catalog>>();
    let mut catalog = state.lock().await;
    refresh(app, &mut catalog).await
}

#[tauri::command]
pub async fn pick_folder(webview: Webview) -> Result<Option<PathBuf>, String> {
    windows::manager(&webview)?;
    let dialog = webview.dialog().file().set_parent(&webview.window());
    tauri::async_runtime::spawn_blocking(move || dialog.blocking_pick_folder())
        .await
        .map_err(|e| e.to_string())?
        .map(|path| path.into_path().map_err(|e| e.to_string()))
        .transpose()
}

#[tauri::command]
pub async fn manage(
    webview: Webview,
    action: Action,
    name: String,
    port: Option<u16>,
    dir: Option<String>,
    source: Option<String>,
) -> Result<(), String> {
    windows::manager(&webview)?;
    execute_with_source(
        webview.app_handle(),
        Some(webview.window()),
        action,
        name,
        port,
        dir,
        source,
    )
    .await
}

pub async fn execute(
    app: &AppHandle,
    window: Option<tauri::Window>,
    action: Action,
    name: String,
    port: Option<u16>,
    dir: Option<String>,
) -> Result<(), String> {
    execute_with_source(app, window, action, name, port, dir, None).await
}

async fn execute_with_source(
    app: &AppHandle,
    window: Option<tauri::Window>,
    action: Action,
    name: String,
    port: Option<u16>,
    dir: Option<String>,
    source: Option<String>,
) -> Result<(), String> {
    let state = app.state::<Mutex<Catalog>>();
    let mut catalog = state.lock().await;
    let source = source.filter(|s| !s.is_empty());
    if let Some(path) = source.as_ref() {
        if environment::root(path).is_ok() {
            catalog.fallback = source.clone();
        }
    }
    if catalog.list.is_none() {
        refresh(app, &mut catalog).await?;
    }
    let list = catalog.list.as_ref().unwrap();
    let custom = dir.filter(|d| !d.is_empty());
    if let Some(path) = custom.as_deref() {
        if !matches!(action, Action::Start) || list.iter().any(|pi| pi.name == name) {
            return Err("实例已存在".into());
        }
        if !valid_path(path) {
            return Err("请选择有效的绝对路径，避免 Windows 命令行特殊字符".into());
        }
        if Path::new(path).exists()
            && fs::read_dir(path)
                .map_err(|e| e.to_string())?
                .next()
                .is_some()
        {
            return Err("请选择空目录，避免覆盖已有数据".into());
        }
        if catalog.paths.values().any(|p| p == path) {
            return Err("目录已被其他实例使用".into());
        }
    }
    let target = custom
        .as_ref()
        .or_else(|| catalog.paths.get(&name))
        .map(String::as_str);
    let runtime = if matches!(action, Action::Stop) {
        catalog
            .fallback
            .as_deref()
            .filter(|_| catalog.using_fallback)
    } else {
        source.as_deref()
    };
    let mut cmd = command(
        runtime.map_or_else(cli, environment::cli)?,
        match action {
            Action::Stop => "stop",
            Action::Restart => "restart",
            _ => "start",
        },
        &name,
        target,
    )?;
    if matches!(action, Action::Start | Action::Restart) {
        if let Some(port) = port {
            cmd.arg("--port").arg(port.to_string());
        }
    }
    let output = run(cmd, false).await?;
    if let Some(path) = custom {
        catalog.paths.insert(name.clone(), path);
        save(app, &catalog.paths)?;
    }
    match action {
        Action::Open | Action::Separate | Action::Browser => {
            let url = owner_url(&output)?;
            if matches!(action, Action::Browser) {
                return app
                    .opener()
                    .open_url(url.as_str(), None::<String>)
                    .map_err(|_| "无法打开系统浏览器".into());
            }
            let separate = matches!(action, Action::Separate);
            let window = if separate {
                windows::create(app, false).map_err(|e| e.to_string())?
            } else {
                window.ok_or("找不到窗口")?
            };
            if let Err(e) = windows::open(&window, name, url) {
                if separate {
                    let _ = window.destroy();
                }
                return Err(e);
            }
        }
        Action::Stop | Action::Restart | Action::Start => {
            if !matches!(action, Action::Start) {
                windows::detach(app, &name);
            }
            refresh(app, &mut catalog).await?;
        }
    }
    Ok(())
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
    fn reads_directory_status_without_treating_a_failure_as_stopped() {
        assert_eq!(
            status_fields("running\r\n  data directory  /a\r\n  port            8799\r\n"),
            ("running", Some(8799))
        );
        assert_eq!(
            status_fields("not running\n  data directory  /a"),
            ("stopped", None)
        );
        assert_eq!(status_fields("not answering"), ("unknown", None));
        assert_eq!(status_fields(""), ("unknown", None));
    }

    #[test]
    fn checks_cli_identifiers_and_custom_paths() {
        assert!(valid_name("work_2-dev"));
        assert!(!valid_name("--port"));
        assert!(!valid_name("pi & echo"));
        assert!(!valid_path("../projects"));
        assert!(valid_path(if cfg!(windows) {
            r"D:\工作 目录"
        } else {
            "/home/工作 目录"
        }));
        #[cfg(windows)]
        assert!(!valid_path(r"D:\%TEMP%"));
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
