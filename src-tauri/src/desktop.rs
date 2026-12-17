//! Tachypad stays running in the system tray: closing the window hides it, the tray icon
//! and a global hotkey bring it back, and Quit in the tray menu is the only way to exit.

use std::sync::Mutex;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// Ctrl+Alt+J: shows Tachypad with a new note from anywhere, or hides it when it is in front.
pub const HOTKEY: &str = "Ctrl+Alt+J";
fn hotkey() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyJ)
}

/// Why the hotkey could not be registered (usually another app already owns it), for the window to show.
#[derive(Default)]
pub struct HotkeyError(Mutex<Option<String>>);

#[tauri::command]
pub fn hotkey_error(state: tauri::State<HotkeyError>) -> Option<String> {
    state.0.lock().ok().and_then(|e| e.clone())
}

/// Started by Windows at sign-in ("Start with Windows"): stay in the tray until asked for.
pub const AUTOSTART_ARG: &str = "--autostart";

/// A folder or Markdown file given on the command line (Explorer's "Open in Tachypad",
/// or "Open with"), waiting for the window to ask for it.
#[derive(Default)]
pub struct LaunchPath(pub Mutex<Option<String>>);

/// The first argument that is an existing folder or .md file, as a plain Windows path.
pub fn path_arg(args: &[String]) -> Option<String> {
    args.iter().skip(1).filter(|a| !a.starts_with("--")).find_map(|a| {
        let p = std::path::Path::new(a.trim_matches('"'));
        let ok = p.is_dir() || (p.is_file() && p.extension().is_some_and(|e| e.eq_ignore_ascii_case("md")));
        if !ok {
            return None;
        }
        let full = std::fs::canonicalize(p).ok()?;
        let s = full.to_string_lossy();
        // canonicalize gives \\?\C:\...; the rest of the app uses plain paths.
        Some(s.strip_prefix(r"\\?\").unwrap_or(&s).trim_end_matches('\\').to_string())
    })
}

#[tauri::command]
pub fn launch_path(state: tauri::State<LaunchPath>) -> Option<String> {
    state.0.lock().ok().and_then(|mut p| p.take())
}

/// A second launch (Explorer's menu while Tachypad runs) hands its path to the open window.
pub fn second_launch<R: Runtime>(app: &AppHandle<R>, args: Vec<String>) {
    if let Some(p) = path_arg(&args) {
        let _ = app.emit("open-path", p);
    }
    show(app);
}

/// Saves, then exits. The window calls this after it has written the open note.
#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// Where a window sits, in physical pixels.
struct Frame {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
}

/// Shrinks and shifts `win` so it sits inside `work`. A window that already fits is unchanged.
fn fitted_frame(win: Frame, work: Frame) -> Frame {
    let w = win.w.min(work.w);
    let h = win.h.min(work.h);
    let x = win.x.max(work.x).min(work.x + work.w as i32 - w as i32);
    let y = win.y.max(work.y).min(work.y + work.h as i32 - h as i32);
    Frame { x, y, w, h }
}

/// Pulls the window inside the monitor's work area. The default size is larger than a 1024×768 screen.
fn fit_work_area<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    let Ok(Some(mon)) = window.current_monitor() else { return };
    let Ok(size) = window.outer_size() else { return };
    let Ok(pos) = window.outer_position() else { return };
    let area = mon.work_area();
    let next = fitted_frame(
        Frame { x: pos.x, y: pos.y, w: size.width, h: size.height },
        Frame { x: area.position.x, y: area.position.y, w: area.size.width, h: area.size.height },
    );
    if next.w != size.width || next.h != size.height {
        let _ = window.set_size(tauri::Size::Physical(tauri::PhysicalSize::new(next.w, next.h)));
    }
    if next.x != pos.x || next.y != pos.y {
        let _ = window.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(next.x, next.y)));
    }
}

/// Pulls the open window inside the work area. The page calls this after restoring a saved size.
#[tauri::command]
pub fn fit_window(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        fit_work_area(&w);
    }
}

/// Brings the window to the front, restoring it if it was hidden or minimized.
pub fn show<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
        fit_work_area(&w);
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn toggle_quick_note<R: Runtime>(app: &AppHandle<R>) {
    let Some(w) = app.get_webview_window("main") else { return };
    let in_front = w.is_visible().unwrap_or(false)
        && !w.is_minimized().unwrap_or(false)
        && w.is_focused().unwrap_or(false);
    if in_front {
        let _ = w.hide(); // the window saves the note when it loses focus
    } else {
        show(app);
        let _ = w.emit("quick-note", ());
    }
}

fn quit<R: Runtime>(app: &AppHandle<R>) {
    // Ask the window to save first; if it does not answer, exit anyway.
    let _ = app.emit("quit-requested", ());
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(3));
        app.exit(0);
    });
}

pub fn global_shortcut_plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, shortcut, event| {
            if shortcut == &hotkey() && event.state() == ShortcutState::Pressed {
                toggle_quick_note(app);
            }
        })
        .build()
}

pub fn setup(app: &mut App) -> tauri::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    *app.state::<LaunchPath>().0.lock().unwrap() = path_arg(&args);
    // The window starts hidden (tauri.conf.json) so a sign-in start doesn't flash it.
    if !args.iter().any(|a| a == AUTOSTART_ARG) {
        show(app.handle());
    }

    if let Err(e) = app.global_shortcut().register(hotkey()) {
        let msg = format!("{HOTKEY} is not available ({e}). Another app may be using it.");
        *app.state::<HotkeyError>().0.lock().unwrap() = Some(msg);
    }

    let open = MenuItem::with_id(app, "open", "Open Tachypad", true, None::<&str>)?;
    let new_note = MenuItem::with_id(app, "new", format!("New note\t{HOTKEY}"), true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit Tachypad", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &new_note, &PredefinedMenuItem::separator(app)?, &quit_item])?;

    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Tachypad")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show(app),
            "new" => {
                show(app);
                let _ = app.emit("quick-note", ());
            }
            "quit" => quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{Frame, fitted_frame};

    #[test]
    fn a_window_larger_than_the_work_area_shrinks_into_it() {
        let next = fitted_frame(Frame { x: 0, y: 0, w: 1280, h: 820 }, Frame { x: 0, y: 0, w: 1024, h: 728 });
        assert_eq!((next.x, next.y, next.w, next.h), (0, 0, 1024, 728));
    }

    #[test]
    fn a_window_that_fits_stays_where_it_is() {
        let next = fitted_frame(Frame { x: 40, y: 20, w: 800, h: 600 }, Frame { x: 0, y: 0, w: 1024, h: 728 });
        assert_eq!((next.x, next.y, next.w, next.h), (40, 20, 800, 600));
    }

    #[test]
    fn a_window_past_the_edge_is_pulled_back() {
        let next = fitted_frame(Frame { x: 900, y: 400, w: 800, h: 600 }, Frame { x: 0, y: 0, w: 1024, h: 728 });
        assert_eq!((next.x, next.y, next.w, next.h), (224, 128, 800, 600));
    }
}
