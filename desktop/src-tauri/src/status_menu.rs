use std::{ffi::CString, sync::OnceLock};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;

static APP: OnceLock<AppHandle> = OnceLock::new();

extern "C" {
    fn ol_mini_frame(handle: *mut std::ffi::c_void, mini: i32);
    fn ol_anchor_mini(handle: *mut std::ffi::c_void);
    fn ol_menu_install(icon: *const u8, size: usize, action: extern "C" fn(i32) -> i32);
    fn ol_menu_update(state: i32, status: *const std::ffi::c_char, title: *const std::ffi::c_char);
    fn ol_panel_update(data: *const u8, size: usize);
}

pub fn panel(window: &WebviewWindow, data: String) -> tauri::Result<()> {
    window.run_on_main_thread(move || unsafe { ol_panel_update(data.as_ptr(), data.len()) })
}

fn with_window(
    window: &WebviewWindow,
    action: impl FnOnce(*mut std::ffi::c_void) + Send + 'static,
) -> tauri::Result<()> {
    let view = window.clone();
    window.run_on_main_thread(move || {
        if let Ok(handle) = view.ns_window() {
            action(handle)
        }
    })
}

pub fn mini_frame(window: &WebviewWindow, mini: bool) -> tauri::Result<()> {
    with_window(window, move |handle| unsafe {
        ol_mini_frame(handle, i32::from(mini))
    })
}

pub fn anchor_mini(window: &WebviewWindow) -> tauri::Result<()> {
    with_window(window, |handle| unsafe { ol_anchor_mini(handle) })
}

pub fn install(app: &AppHandle) {
    let icon = include_bytes!("../icons/tray.png");
    let _ = APP.set(app.clone());
    // Tauri setup runs on the main thread. AppKit copies the image data.
    unsafe { ol_menu_install(icon.as_ptr(), icon.len(), action) }
}

extern "C" fn action(tag: i32) -> i32 {
    let Some(app) = APP.get() else { return -1 };
    match tag {
        1 => super::show(app, "mini"),
        2 => super::show(app, "main"),
        3 => super::show(app, "record"),
        4 => super::show(app, "settings"),
        5 => super::show(app, "stop"),
        6 | 7 => {
            if let Some(window) = app.get_webview_window("main") {
                let name = if tag == 6 { "toggle" } else { "mark" };
                let _ = window.eval(format!(
                    "window.dispatchEvent(new CustomEvent('openlife:desktop',{{detail:'{name}'}}))"
                ));
            }
        }
        8 => app.exit(0),
        12 | 13 => {
            if let Some(window) = app.get_webview_window("main") {
                let recent = tag == 13;
                let _ = window.eval(format!(
                    "window.dispatchEvent(new CustomEvent('openlife:panel',{{detail:{recent}}}))"
                ));
            }
        }
        14 => super::show(app, "conversations"),
        15 => super::show(app, "favorites"),
        16 => super::show(app, "day"),
        17 => super::show(app, "tasks"),
        18 => super::show(app, "ask"),
        20..=22 => super::show(app, &format!("recent{}", tag - 20)),
        9..=11 => {
            let launch = app.autolaunch();
            let result = match tag {
                10 => launch.enable(),
                11 => launch.disable(),
                _ => Ok(()),
            };
            if result.is_err() {
                return -1;
            }
            if tag != 9 {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.eval("window.dispatchEvent(new Event('openlife:autostart'))");
                }
            }
            return launch.is_enabled().map(i32::from).unwrap_or(-1);
        }
        _ => return -1,
    }
    0
}

pub fn update(window: &WebviewWindow, state: &str, label: &str, clock: &str) -> tauri::Result<()> {
    let (mode, title) = match state {
        "recording" => (1, format!("● {clock}")),
        "paused" => (2, format!("Ⅱ {clock}")),
        "review" | "uploading" => (3, String::new()),
        _ => (0, String::new()),
    };
    let status = CString::new(label).unwrap();
    let title = CString::new(title).unwrap();
    // Both strings are generated here, kept alive through the synchronous AppKit call.
    window.run_on_main_thread(move || unsafe {
        ol_menu_update(mode, status.as_ptr(), title.as_ptr());
    })
}
