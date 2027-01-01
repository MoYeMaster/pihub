// Mutate the existing tray menu in place: Linux does not support replacing it.
use crate::{
    instances::{self, Action, Instance},
    windows,
};
use tauri::{
    menu::{MenuBuilder, MenuItem, Submenu, SubmenuBuilder},
    tray::TrayIconBuilder,
    AppHandle, Manager, Wry,
};
use tauri_plugin_dialog::DialogExt;

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let running = SubmenuBuilder::new(app, "运行中的实例").build()?;
    let menu = MenuBuilder::new(app)
        .text("show", "管理实例")
        .item(&running)
        .text("refresh", "刷新列表")
        .separator()
        .text("quit", "退出桌面端（保留实例）")
        .build()?;
    app.manage(running);
    sync(app, &[])?;
    TrayIconBuilder::new()
        .icon(app.default_window_icon().unwrap().clone())
        .tooltip("PiHub")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => windows::show(app),
            "quit" => app.exit(0),
            id if id == "refresh" || id.starts_with("stop:") => {
                let name = id.strip_prefix("stop:").map(String::from);
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    let result = match name {
                        Some(name) => {
                            instances::execute(&app, None, Action::Stop, name, None, None).await
                        }
                        None => instances::sync(&app).await.map(|_| ()),
                    };
                    if let Err(error) = result {
                        app.dialog().message(error).title("PiHub").show(|_| {});
                    }
                });
            }
            _ => {}
        })
        .build(app)?;
    Ok(())
}

pub fn sync(app: &AppHandle, list: &[Instance]) -> tauri::Result<()> {
    let running = app.state::<Submenu<Wry>>();
    for _ in running.items()? {
        running.remove_at(0)?;
    }
    let mut empty = true;
    for pi in list.iter().filter(|pi| pi.state == "running") {
        let port = pi.port.map(|port| format!(" :{port}")).unwrap_or_default();
        running.append(&MenuItem::with_id(
            app,
            format!("stop:{}", pi.name),
            format!("停止 {}{port}", pi.name),
            true,
            None::<&str>,
        )?)?;
        empty = false;
    }
    if empty {
        running.append(&MenuItem::new(
            app,
            "暂无运行中的实例",
            false,
            None::<&str>,
        )?)?;
    }
    Ok(())
}
