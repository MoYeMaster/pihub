#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod environment;
mod instances;
mod tray;
mod windows;

use tauri::{async_runtime::Mutex, Manager, Webview};
use tauri_plugin_autostart::ManagerExt;

#[tauri::command]
fn autostart(webview: Webview, enabled: Option<bool>) -> Result<bool, String> {
    windows::manager(&webview)?;
    let auto = webview.app_handle().autolaunch();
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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            windows::show(app)
        }))
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg("--background")
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(windows::Frames::default())
        .manage(Mutex::new(instances::Catalog::default()))
        .invoke_handler(tauri::generate_handler![
            instances::instances,
            instances::cached_instances,
            environment::environment,
            environment::maintenance,
            instances::manage,
            instances::pick_folder,
            windows::control,
            windows::initial,
            autostart
        ])
        .setup(|app| {
            tray::install(app.handle())?;
            windows::create(
                app.handle(),
                !std::env::args_os().any(|arg| arg == "--background"),
            )?;
            Ok(())
        })
        .on_window_event(windows::event)
        .run(tauri::generate_context!())
        .expect("Pi Roam Desktop failed to start");
}
