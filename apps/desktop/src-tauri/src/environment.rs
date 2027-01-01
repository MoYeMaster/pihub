// Inspect system tools and run fixed maintenance commands in an explicitly chosen checkout.
use crate::{instances, windows};
use std::{fs, path::Path, process::Command};
use tauri::{async_runtime, Webview};

const ENTRY: &str = "apps/roam/src/bin.ts";
const NPM: &str = if cfg!(windows) { "npm.cmd" } else { "npm" };

fn checkout(source: &str) -> Result<(&Path, String), String> {
    let mut version = String::from("未知版本");
    let path = Path::new(source);
    if !path.is_absolute() || !path.join(ENTRY).is_file() {
        return Err("请选择包含 apps/roam/src/bin.ts 的源码根目录".into());
    }
    for (file, name) in [
        ("package.json", "pi-monorepo"),
        ("apps/roam/package.json", "@earendil-works/pi-roam"),
    ] {
        let data = fs::read(path.join(file)).map_err(|e| format!("无法读取 {file}：{e}"))?;
        let manifest: serde_json::Value =
            serde_json::from_slice(&data).map_err(|e| format!("{file} 无效：{e}"))?;
        if manifest["name"] != name {
            return Err(format!("不是 Pi Roam 源码目录：{file} 包名不匹配"));
        }
        if let Some(value) = manifest["version"].as_str() {
            version = value.to_string();
        }
    }
    Ok((path, version))
}

pub fn root(source: &str) -> Result<&Path, String> {
    checkout(source).map(|(path, _)| path)
}

pub fn cli(source: &str) -> Result<Command, String> {
    let mut node = Command::new("node");
    node.current_dir(root(source)?)
        .args(["--conditions=source", ENTRY]);
    Ok(node)
}

#[derive(serde::Serialize)]
pub struct Report {
    node: String,
    npm: String,
    git: String,
    roam: String,
    dependencies: String,
}

fn output(mut cmd: Command) -> Result<String, String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let result = cmd
        .output()
        .map_err(|e| format!("无法运行 {}：{e}", cmd.get_program().to_string_lossy()))?;
    let stdout = String::from_utf8_lossy(&result.stdout);
    let stderr = String::from_utf8_lossy(&result.stderr);
    if !result.status.success() {
        return Err(format!("执行失败（{}）\n{stdout}\n{stderr}", result.status));
    }
    Ok(if cmd.get_args().any(|a| a == "--version") {
        stdout.trim().into()
    } else {
        format!("执行完成\n{stdout}\n{stderr}")
    })
}

fn version(mut cmd: Command) -> String {
    cmd.arg("--version");
    output(cmd).unwrap_or_else(|e| format!("不可用：{}", e.chars().take(300).collect::<String>()))
}

#[tauri::command]
pub async fn environment(webview: Webview, source: String) -> Result<Report, String> {
    windows::manager(&webview)?;
    async_runtime::spawn_blocking(move || {
        let (roam, dependencies) = if source.is_empty() {
            (
                instances::cli().map(version).unwrap_or_else(|e| e),
                "使用默认 CLI，未指定源码目录".into(),
            )
        } else {
            // Inspection must not execute scripts from the selected folder.
            match checkout(&source) {
                Err(e) => (e, "无法检测".into()),
                Ok((path, version)) => {
                    let status = if !path.join("node_modules").is_dir() {
                        "未安装依赖"
                    } else if !path.join("packages/chord/dist/index.js").is_file() {
                        "已找到 node_modules，尚未构建 Chord"
                    } else {
                        "已找到 node_modules 和 Chord 构建产物"
                    };
                    (format!("源码版本 {version}"), status.into())
                }
            }
        };
        Report {
            node: version(Command::new("node")),
            npm: version(Command::new(NPM)),
            git: version(Command::new("git")),
            roam,
            dependencies,
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Install,
    Build,
    Update,
}

fn maintenance_command(source: &str, action: Action) -> Result<Command, String> {
    let path = root(source)?;
    let (tool, args) = match action {
        Action::Install => (NPM, ["install", "--ignore-scripts"]),
        Action::Build => (NPM, ["run", "build"]),
        Action::Update => {
            if !path.join(".git").exists() {
                return Err("源码目录不是 Git 工作区根目录".into());
            }
            ("git", ["pull", "--ff-only"])
        }
    };
    let mut cmd = Command::new(tool);
    cmd.current_dir(path)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0");
    Ok(cmd)
}

#[tauri::command]
pub async fn maintenance(
    webview: Webview,
    source: String,
    action: Action,
) -> Result<String, String> {
    windows::manager(&webview)?;
    static BUSY: async_runtime::Mutex<()> = async_runtime::Mutex::const_new(());
    let _guard = BUSY.try_lock().map_err(|_| "已有维护任务正在运行")?;
    async_runtime::spawn_blocking(move || output(maintenance_command(&source, action)?))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_explicit_checkouts_can_run_maintenance() {
        for path in ["", ".", env!("CARGO_MANIFEST_DIR")] {
            assert!(maintenance_command(path, Action::Build).is_err())
        }
        let repo = Path::new(env!("CARGO_MANIFEST_DIR"))
            .ancestors()
            .nth(3)
            .unwrap()
            .to_str()
            .unwrap();
        let install = maintenance_command(repo, Action::Install).unwrap();
        assert_eq!(
            install.get_args().collect::<Vec<_>>(),
            ["install", "--ignore-scripts"]
        );
        let node = cli(repo).unwrap();
        assert_eq!(node.get_current_dir(), Some(Path::new(repo)));
        assert_eq!(
            node.get_args().collect::<Vec<_>>(),
            ["--conditions=source", ENTRY]
        );
    }
}
