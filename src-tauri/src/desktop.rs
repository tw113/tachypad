//! Tachdown stays running in the system tray: closing the window hides it, the tray icon
//! and a global hotkey bring it back, and Quit in the tray menu is the only way to exit.

use std::sync::Mutex;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// Ctrl+Alt+J: shows Tachdown with a new note from anywhere, or hides it when it is in front.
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

/// Saves, then exits. The window calls this after it has written the open note.
#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// Brings the window to the front, restoring it if it was hidden or minimized.
pub fn show<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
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
    if let Err(e) = app.global_shortcut().register(hotkey()) {
        let msg = format!("{HOTKEY} is not available ({e}). Another app may be using it.");
        *app.state::<HotkeyError>().0.lock().unwrap() = Some(msg);
    }

    let open = MenuItem::with_id(app, "open", "Open Tachdown", true, None::<&str>)?;
    let new_note = MenuItem::with_id(app, "new", format!("New note\t{HOTKEY}"), true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit Tachdown", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &new_note, &PredefinedMenuItem::separator(app)?, &quit_item])?;

    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Tachdown")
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
