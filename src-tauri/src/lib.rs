//! File access for Tachdown. The folder on disk is the only store: no database,
//! no index files, nothing written into the folder except the notes themselves.
//! Paths crossing the bridge are relative to the open folder, with `/` separators.

mod git;

use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Emitter, State};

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
            if skip_dir(&name) {
                continue;
            }
            if let Some(rel) = to_rel(root, &path) {
                out.folders.push(rel);
            }
            scan(root, &path, out);
        } else if kind.is_file() && name.to_lowercase().ends_with(".md") {
            let Ok(content) = fs::read_to_string(&path) else { continue };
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
    let mut out = Folder { notes: Vec::new(), folders: Vec::new() };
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
    let tmp = target.with_extension("md.tachdown-tmp");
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
            .filter(|rel| !rel.ends_with(".tachdown-tmp") && !rel.split('/').any(skip_dir))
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
        .plugin(tauri_plugin_dialog::init())
        .manage(WatchState::default())
        .manage(git::SyncLock::default())
        .invoke_handler(tauri::generate_handler![
            list_folder, write_note, move_note, trash_note, reveal_note, create_folder, watch_folder,
            read_theme_file,
            git::git_status, git::git_sync
        ])
        .run(tauri::generate_context!())
        .expect("error while running Tachdown");
}
