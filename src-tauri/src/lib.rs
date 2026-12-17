//! File access for Tachypad. The folder on disk is the only store: no database,
//! no index files, nothing written into the folder except the notes themselves.
//! Paths crossing the bridge are relative to the open folder, with `/` separators.

mod desktop;
mod git;
mod update;
mod web;

use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Serialize)]
struct Note {
    path: String,
    content: String,
    /// Last modified, milliseconds since the Unix epoch.
    mtime: u64,
}

#[derive(Serialize)]
struct Folder {
    notes: Vec<Note>,
    /// Every subfolder, including empty ones, so they can be shown and dropped onto.
    folders: Vec<String>,
    /// Markdown files that are not UTF-8. They are left on disk and named here.
    unreadable: Vec<String>,
}

#[derive(Default)]
struct WatchState(Mutex<Option<notify::RecommendedWatcher>>);

/// Joins a relative path onto the root, refusing anything that could leave it.
fn resolve(root: &str, rel: &str) -> Result<PathBuf, String> {
    let rel_path = Path::new(rel);
    if rel.is_empty() || rel_path.is_absolute() || rel_path.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err(format!("not a path inside the folder: {rel}"));
    }
    Ok(Path::new(root).join(rel_path))
}

fn to_rel(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    Some(rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"))
}

/// Pasted images go in this folder at the top of the notes folder. It holds no notes,
/// so the sidebar leaves it out.
const ATTACHMENTS: &str = "attachments";

/// Folders the scan skips: hidden ones (.git, .obsidian, …) and dependency folders.
fn skip_dir(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules"
}

fn scan(root: &Path, dir: &Path, out: &mut Folder) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_dir() {
            if skip_dir(&name) || (dir == root && name.eq_ignore_ascii_case(ATTACHMENTS)) {
                continue;
            }
            if let Some(rel) = to_rel(root, &path) {
                out.folders.push(rel);
            }
            scan(root, &path, out);
        } else if kind.is_file() && name.to_lowercase().ends_with(".md") {
            let Ok(bytes) = fs::read(&path) else { continue };
            let Ok(content) = String::from_utf8(bytes) else {
                if let Some(rel) = to_rel(root, &path) {
                    out.unreadable.push(rel);
                }
                continue;
            };
            let mtime = entry
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            if let Some(rel) = to_rel(root, &path) {
                out.notes.push(Note { path: rel, content, mtime });
            }
        }
    }
}

#[tauri::command]
fn list_folder(root: String) -> Result<Folder, String> {
    let root_path = Path::new(&root);
    if !root_path.is_dir() {
        return Err(format!("folder not found: {root}"));
    }
    let mut out = Folder { notes: Vec::new(), folders: Vec::new(), unreadable: Vec::new() };
    scan(root_path, root_path, &mut out);
    out.folders.sort();
    Ok(out)
}

/// Writes through a temporary file and a rename, so a crash never leaves half a note.
#[tauri::command]
fn write_note(root: String, path: String, content: String) -> Result<u64, String> {
    let target = resolve(&root, &path)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = target.with_extension("md.tachypad-tmp");
    fs::write(&tmp, content.as_bytes()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })?;
    Ok(fs::metadata(&target)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0))
}

#[tauri::command]
fn move_note(root: String, from: String, to: String) -> Result<(), String> {
    let src = resolve(&root, &from)?;
    let dst = resolve(&root, &to)?;
    // A rename that only changes letter case is the same file on Windows.
    let case_only = from.to_lowercase() == to.to_lowercase();
    if dst.exists() && !case_only {
        return Err(format!("{to} already exists"));
    }
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::rename(src, dst).map_err(|e| e.to_string())
}

/// Sends a note to the Recycle Bin, so a delete can be undone from Windows.
#[tauri::command]
fn trash_note(root: String, path: String) -> Result<(), String> {
    let target = resolve(&root, &path)?;
    if !target.is_file() {
        return Err(format!("{path} not found"));
    }
    trash::delete(&target).map_err(|e| e.to_string())
}

/// http, https, and mailto only. Anything else would be handed to the shell.
fn external_target(url: &str) -> Result<&str, String> {
    let url = url.trim();
    let lower = url.to_ascii_lowercase();
    let scheme_ok = lower.starts_with("https://")
        || lower.starts_with("http://")
        || lower.starts_with("mailto:");
    let clean = url.len() <= 8000 && !url.chars().any(|c| c.is_control());
    if !scheme_ok || !clean {
        return Err("Only http, https, and mailto links can be opened.".into());
    }
    Ok(url)
}

/// Opens a web or mail link in the user's default app.
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let url = external_target(&url)?.to_string();
    open::that(url).map_err(|e| e.to_string())
}

/// Opens File Explorer with the note selected.
#[tauri::command]
fn reveal_note(root: String, path: String) -> Result<(), String> {
    let target = resolve(&root, &path)?;
    let target = target.to_string_lossy().replace('/', "\\");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{target}\""))
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    let _ = target;
    Ok(())
}

/// Reverses the percent-encoding the window applies to header values (encodeURIComponent).
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Saves a pasted or dropped image into the attachments folder under a name that is
/// not taken yet, and returns its path. The image bytes are the raw request body; the
/// folder and the wanted name come as headers, so nothing is base64-encoded on the way.
#[tauri::command]
fn save_image(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    // Raw bytes over the IPC protocol; when WebView2 falls back to postMessage they
    // arrive as a JSON array of numbers instead.
    let json_bytes;
    let bytes: &[u8] = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b,
        tauri::ipc::InvokeBody::Json(v) => {
            json_bytes = serde_json::from_value::<Vec<u8>>(v.clone()).map_err(|_| "expected image bytes".to_string())?;
            &json_bytes
        }
    };
    let header = |k: &str| {
        request
            .headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .map(percent_decode)
            .ok_or_else(|| format!("missing {k}"))
    };
    let root = header("x-root")?;
    let stem = header("x-name")?;
    let ext = header("x-ext")?.to_lowercase();
    if !["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"].contains(&ext.as_str()) {
        return Err(format!("not an image type: {ext}"));
    }
    if bytes.len() > 50 * 1024 * 1024 {
        return Err("Image is larger than 50 MB".into());
    }
    let dir = resolve(&root, ATTACHMENTS)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    for n in 1..10_000 {
        let name = if n == 1 { format!("{stem}.{ext}") } else { format!("{stem}-{n}.{ext}") };
        let rel = format!("{ATTACHMENTS}/{name}");
        let target = resolve(&root, &rel)?;
        // create_new fails if the file exists, so two pastes never share a name.
        match fs::OpenOptions::new().write(true).create_new(true).open(&target) {
            Ok(mut f) => {
                use std::io::Write;
                f.write_all(bytes).map_err(|e| e.to_string())?;
                return Ok(rel);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("no free file name for the image".into())
}

/// Reads a VS Code theme file the user picked (or one it includes). Only .json, at most 2 MB.
#[tauri::command]
fn read_theme_file(path: String) -> Result<String, String> {
    let p = Path::new(&path);
    if !p.extension().is_some_and(|e| e.eq_ignore_ascii_case("json")) {
        return Err("A theme must be a .json file".into());
    }
    let len = fs::metadata(p).map_err(|e| e.to_string())?.len();
    if len > 2 * 1024 * 1024 {
        return Err("Theme file is too large".into());
    }
    fs::read_to_string(p).map_err(|e| e.to_string())
}

#[tauri::command]
fn create_folder(root: String, path: String) -> Result<(), String> {
    fs::create_dir_all(resolve(&root, &path)?).map_err(|e| e.to_string())
}

/// Watches the open folder and tells the window which notes changed on disk
/// (another editor, git pull, a sync tool). Replaces any earlier watch.
#[tauri::command]
fn watch_folder(app: AppHandle, state: State<WatchState>, root: String) -> Result<(), String> {
    let root_path = PathBuf::from(&root);
    // Lets the window show images from this folder through the asset protocol.
    app.asset_protocol_scope().allow_directory(&root_path, true).map_err(|e| e.to_string())?;
    let emit_root = root_path.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        if matches!(event.kind, notify::EventKind::Access(_)) {
            return;
        }
        let changed: Vec<String> = event
            .paths
            .iter()
            .filter_map(|p| to_rel(&emit_root, p))
            .filter(|rel| !rel.ends_with(".tachypad-tmp") && !rel.split('/').any(skip_dir))
            .collect();
        if !changed.is_empty() {
            let _ = app.emit("folder-changed", changed);
        }
    })
    .map_err(|e| e.to_string())?;
    watcher.watch(&root_path, RecursiveMode::Recursive).map_err(|e| e.to_string())?;
    *state.0.lock().map_err(|e| e.to_string())? = Some(watcher);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must come first: a second launch just brings the running window forward.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| desktop::second_launch(app, args)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![desktop::AUTOSTART_ARG]),
        ))
        .plugin(desktop::global_shortcut_plugin())
        .manage(WatchState::default())
        .manage(git::SyncLock::default())
        .manage(desktop::HotkeyError::default())
        .manage(desktop::LaunchPath::default())
        .setup(|app| Ok(desktop::setup(app)?))
        .invoke_handler(tauri::generate_handler![
            list_folder, write_note, move_note, trash_note, reveal_note, create_folder, watch_folder, open_external,
            read_theme_file, save_image, web::fetch_page_head,
            git::git_status, git::git_sync,
            desktop::hotkey_error, desktop::quit_app, desktop::launch_path, desktop::fit_window,
            update::check_update, update::open_release
        ])
        .run(tauri::generate_context!())
        .expect("error while running Tachypad");
}

#[cfg(test)]
mod tests {
    use super::{external_target, list_folder};

    #[test]
    fn a_note_that_is_not_utf8_is_reported() {
        let dir = std::env::temp_dir().join(format!("tachypad-utf-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("ok.md"), "# Ok\n").unwrap();
        std::fs::write(dir.join("bad.md"), [0xff, 0xfe, 0x00, b'x']).unwrap();
        let folder = list_folder(dir.to_string_lossy().to_string()).unwrap();
        assert!(folder.notes.iter().any(|n| n.path == "ok.md"));
        assert!(folder.unreadable.iter().any(|p| p == "bad.md"));
        assert!(!folder.notes.iter().any(|n| n.path == "bad.md"));
        let _ = std::fs::remove_dir_all(&dir);
    }


    #[test]
    fn web_and_mail_links_can_be_opened() {
        assert_eq!(external_target("  https://example.com/a ").unwrap(), "https://example.com/a");
        assert!(external_target("http://example.com").is_ok());
        assert!(external_target("mailto:qa@example.com?subject=Hi").is_ok());
    }

    #[test]
    fn other_links_stay_closed() {
        assert!(external_target("javascript:alert(1)").is_err());
        assert!(external_target("file:///C:/Windows/notepad.exe").is_err());
        assert!(external_target("notes/other.md").is_err());
        assert!(external_target("https://example.com/\ncalc").is_err());
        assert!(external_target("").is_err());
    }
}
