// A frame holds the trusted shell and at most one origin-restricted Pi page.
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Mutex,
    },
};
use tauri::{
    AppHandle, Emitter, EventTarget, Manager, PhysicalPosition, PhysicalSize, Rect, Url, Webview,
    WebviewBuilder, WebviewUrl, Window, WindowBuilder, WindowEvent,
};

const BAR_HEIGHT: f64 = 38.;
static NEXT: AtomicUsize = AtomicUsize::new(1);

#[derive(Clone, Serialize)]
pub struct Frame {
    active: Option<String>,
    panel: bool,
    boot: bool,
    #[serde(skip)]
    page: Option<String>,
}

#[derive(Default)]
pub struct Frames {
    windows: Mutex<HashMap<String, Frame>>,
    booted: AtomicBool,
}

pub fn manager(webview: &Webview) -> Result<(), String> {
    let id = webview.window().label().to_owned();
    if webview.label() != format!("shell-{id}") && webview.label() != format!("shell-overlay-{id}")
    {
        return Err("仅管理面板可操作实例".into());
    }
    Ok(())
}

fn frame(window: &Window) -> Result<Frame, String> {
    window
        .state::<Frames>()
        .windows
        .lock()
        .unwrap()
        .get(window.label())
        .cloned()
        .ok_or_else(|| "窗口已关闭".into())
}

#[tauri::command]
pub fn initial(webview: Webview) -> Result<Frame, String> {
    manager(&webview)?;
    let mut current = frame(&webview.window())?;
    current.boot = !webview
        .state::<Frames>()
        .booted
        .swap(true, Ordering::Relaxed);
    Ok(current)
}

fn shell_view(app: &AppHandle, label: String) -> WebviewBuilder<tauri::Wry> {
    let dev_origin = app.config().build.dev_url.as_ref().map(Url::origin);
    WebviewBuilder::new(label, WebviewUrl::App("index.html".into())).on_navigation(move |url| {
        matches!(
            (url.scheme(), url.host_str(), url.port()),
            ("tauri", Some("localhost"), None) | ("http" | "https", Some("tauri.localhost"), None)
        ) || (tauri::is_dev() && dev_origin.as_ref() == Some(&url.origin()))
    })
}

pub fn create(app: &AppHandle, visible: bool) -> tauri::Result<Window> {
    let id = NEXT.fetch_add(1, Ordering::Relaxed).to_string();
    let window = WindowBuilder::new(app, &id)
        .title("PiHub")
        .inner_size(1360., 880.)
        .min_inner_size(760., 500.)
        .center()
        .decorations(false)
        .visible(false)
        .build()?;
    app.state::<Frames>().windows.lock().unwrap().insert(
        id.clone(),
        Frame {
            active: None,
            panel: true,
            boot: false,
            page: None,
        },
    );
    let shell = shell_view(app, format!("shell-{id}"));
    if let Err(error) = window.add_child(shell, PhysicalPosition::new(0, 0), window.inner_size()?) {
        let _ = window.destroy();
        return Err(error);
    }
    if visible {
        reveal(&window)?;
    }
    Ok(window)
}

fn reveal(window: &Window) -> tauri::Result<()> {
    window.show()?;
    window.unminimize()?;
    window.set_focus()
}

fn layout(window: &Window, current: &Frame, size: PhysicalSize<u32>) -> tauri::Result<()> {
    if size.width == 0 || size.height == 0 {
        return Ok(());
    }
    let bar = (BAR_HEIGHT * window.scale_factor()?).round() as u32;
    if let Some(shell) = window.get_webview(&format!("shell-{}", window.label())) {
        shell.set_size(PhysicalSize::new(
            size.width,
            if current.active.is_none() {
                size.height
            } else {
                bar
            },
        ))?;
    }
    if let Some(view) = current
        .page
        .as_ref()
        .and_then(|label| window.get_webview(label))
    {
        view.set_bounds(Rect {
            position: PhysicalPosition::new(0, bar as i32).into(),
            size: PhysicalSize::new(size.width, size.height.saturating_sub(bar)).into(),
        })?;
    }
    if let Some(panel) = window.get_webview(&format!("shell-overlay-{}", window.label())) {
        let scale = window.scale_factor()?;
        let width = ((920. * scale) as u32).min(size.width.saturating_sub((32. * scale) as u32));
        let height =
            ((580. * scale) as u32).min(size.height.saturating_sub(bar + (32. * scale) as u32));
        panel.set_bounds(Rect {
            position: PhysicalPosition::new(
                ((size.width - width) / 2) as i32,
                ((size.height - height + bar) / 2) as i32,
            )
            .into(),
            size: PhysicalSize::new(width, height).into(),
        })?;
    }
    Ok(())
}

// Keep the remote page live. Only a local WebView ever renders privileged controls.
const DIM: &str = r#"(()=>{
 if(window.__piRestoreBackdrop)return;
 const root=document.documentElement;
 const animation=root.animate([{filter:'blur(5px) brightness(.68)'},{filter:'blur(5px) brightness(.68)'}],{duration:1,fill:'both'});
 const inert=root.inert;
 root.inert=true;
 window.__piRestoreBackdrop=()=>{animation.cancel();root.inert=inert;delete window.__piRestoreBackdrop};
})()"#;

fn update(window: &Window, current: Frame) -> tauri::Result<()> {
    let shell = format!("shell-{}", window.label());
    let overlay = format!("shell-overlay-{}", window.label());
    if let Some(view) = current
        .page
        .as_ref()
        .and_then(|label| window.get_webview(label))
    {
        if current.panel {
            view.eval(DIM)?;
            if let Some(panel) = window.get_webview(&overlay) {
                panel.show()?;
                panel.set_focus()?;
            }
        } else {
            if let Some(panel) = window.get_webview(&overlay) {
                panel.hide()?;
            }
            view.eval("window.__piRestoreBackdrop?.()")?;
            view.set_focus()?;
        }
    }
    if current.active.is_none() {
        if let Some(view) = window.get_webview(&shell) {
            view.set_focus()?;
        }
    }
    window
        .state::<Frames>()
        .windows
        .lock()
        .unwrap()
        .insert(window.label().into(), current.clone());
    layout(window, &current, window.inner_size()?)?;
    window.emit_to(EventTarget::webview(overlay), "desktop-state", &current)?;
    window.emit_to(EventTarget::webview(shell), "desktop-state", current)
}

pub fn open(window: &Window, name: String, url: Url) -> Result<(), String> {
    let mut current = frame(window)?;
    let label = format!("page-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let origin = url.origin();
    let builder = WebviewBuilder::new(&label, WebviewUrl::External(url))
        .on_navigation(move |next| next.origin() == origin)
        .on_page_load(|view, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
                && frame(&view.window())
                    .is_ok_and(|state| state.panel && state.page.as_deref() == Some(view.label()))
            {
                let _ = view.eval(DIM);
            }
        })
        .disable_drag_drop_handler();
    // Only swap out the previous page after the new WebView was created successfully.
    window
        .add_child(
            builder,
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(1, 1),
        )
        .map_err(|_| "无法载入实例页面".to_string())?;
    let overlay = format!("shell-overlay-{}", window.label());
    if let Some(old) = window.get_webview(&overlay) {
        old.close().map_err(|e| e.to_string())?;
    }
    let panel = window
        .add_child(
            shell_view(window.app_handle(), overlay),
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(1, 1),
        )
        .map_err(|e| {
            if let Some(page) = window.get_webview(&label) {
                let _ = page.close();
            }
            e.to_string()
        })?;
    panel.hide().map_err(|e| e.to_string())?;
    if let Some(old) = current.page.as_ref().and_then(|id| window.get_webview(id)) {
        old.close().map_err(|e| e.to_string())?;
    }
    current.page = Some(label);
    current.active = Some(name);
    current.panel = false;
    update(window, current)
        .and_then(|_| reveal(window))
        .map_err(|e| e.to_string())
}

pub fn detach(app: &AppHandle, name: &str) {
    for window in app.windows().values() {
        let Ok(mut current) = frame(window) else {
            continue;
        };
        if current.active.as_deref() != Some(name) {
            continue;
        }
        if let Some(view) = current
            .page
            .take()
            .and_then(|label| window.get_webview(&label))
        {
            let _ = view.close();
        }
        if let Some(panel) = window.get_webview(&format!("shell-overlay-{}", window.label())) {
            let _ = panel.close();
        }
        current.active = None;
        current.panel = true;
        let _ = update(window, current);
    }
}

pub fn show(app: &AppHandle) {
    let windows = app.windows();
    if let Some(window) = windows
        .values()
        .find(|w| w.is_focused().unwrap_or(false))
        .or_else(|| windows.values().next())
    {
        if let Ok(mut current) = frame(window) {
            current.panel = true;
            let _ = update(window, current);
        }
        let _ = reveal(window);
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Control {
    New,
    Minimize,
    Maximize,
    Fullscreen,
    Close,
    Drag,
    Panel,
    Resume,
    Reload,
}

#[tauri::command]
pub async fn control(webview: Webview, action: Control) -> Result<(), String> {
    manager(&webview)?;
    let window = webview.window();
    let mut current = frame(&window)?;
    match action {
        Control::New => create(window.app_handle(), true).map(|_| ()),
        Control::Minimize => window.minimize(),
        Control::Maximize => {
            if window.is_maximized().map_err(|e| e.to_string())? {
                window.unmaximize()
            } else {
                window.maximize()
            }
        }
        Control::Fullscreen => {
            window.set_fullscreen(!window.is_fullscreen().map_err(|e| e.to_string())?)
        }
        Control::Close => window.close(),
        Control::Drag => window.start_dragging(),
        Control::Panel | Control::Resume => {
            current.panel = matches!(action, Control::Panel) || current.active.is_none();
            update(&window, current)
        }
        Control::Reload => {
            if let Some(view) = current.page.and_then(|id| window.get_webview(&id)) {
                view.reload()
            } else {
                Ok(())
            }
        }
    }
    .map_err(|e| e.to_string())
}

pub fn event(window: &Window, event: &WindowEvent) {
    match event {
        WindowEvent::Resized(size)
        | WindowEvent::ScaleFactorChanged {
            new_inner_size: size,
            ..
        } => {
            if let Ok(current) = frame(window) {
                let _ = layout(window, &current, *size);
            }
        }
        WindowEvent::CloseRequested { api, .. } if window.windows().len() == 1 => {
            if window.hide().is_ok() {
                api.prevent_close();
            }
        }
        WindowEvent::Destroyed => {
            window
                .state::<Frames>()
                .windows
                .lock()
                .unwrap()
                .remove(window.label());
        }
        _ => {}
    }
}
