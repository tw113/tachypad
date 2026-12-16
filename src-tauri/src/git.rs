//! Git sync for a notes folder, by running the git the user already has installed.
//! Using their git means sign-in works exactly as it does in VS Code or a terminal
//! (Git Credential Manager, SSH keys); Tachypad never sees a password or token.
//!
//! Sync = commit notes (`.md`) and the images in `attachments/`, pull --rebase, push.
//! Other files in the folder are left alone, so a notes folder that sits inside a
//! code repository cannot commit source by accident.
//! When the same note was edited on two machines, both versions are kept: the
//! note gets the other machine's text and this machine's text is saved next to
//! it as "name (conflict YYYY-MM-DD).md". Nothing is ever lost or left half-merged.

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::atomic::{AtomicBool, Ordering};

/// Set while a sync runs, so two never overlap.
#[derive(Default)]
pub struct SyncLock(AtomicBool);

struct Running<'a>(&'a AtomicBool);
impl Drop for Running<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    /// The folder is inside a git repository.
    repo: bool,
    /// git could not be run at all.
    git_missing: bool,
    branch: String,
    /// The branch tracks a remote branch.
    upstream: bool,
    has_remote: bool,
    /// Notes and attachments changed since the last commit.
    changed: u32,
    /// Commits not yet pushed / not yet pulled (as of the last fetch).
    ahead: u32,
    behind: u32,
    /// Synced files the next sync will bring in, and synced files it will send.
    to_pull: u32,
    to_push: u32,
    /// A merge or rebase started outside Tachypad is unfinished.
    busy: bool,
    /// What to call the repository: "owner/name" from the remote, else the repo folder's name.
    repo_name: String,
    /// Where the remote lives, e.g. "GitHub" or "dev.azure.com"; empty without a remote.
    remote_host: String,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    committed: u32,
    pushed: bool,
    /// Conflict copies written by this sync, relative to the notes folder.
    conflicts: Vec<String>,
}

fn git(root: &str, args: &[&str]) -> std::io::Result<Output> {
    let mut cmd = Command::new("git");
    cmd.arg("-C").arg(root).args(args);
    // Never wait for a password typed into a console nobody can see.
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    cmd.env("GIT_EDITOR", "true");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flashing up
    }
    cmd.output()
}

fn text(out: &Output) -> String {
    String::from_utf8_lossy(&out.stdout).trim_end().to_string()
}

/// Runs git and returns stdout, or a short, readable error.
fn run(root: &str, args: &[&str]) -> Result<String, String> {
    let out = git(root, args).map_err(|_| "Git isn't installed or isn't on PATH.".to_string())?;
    if out.status.success() {
        Ok(text(&out))
    } else {
        Err(friendly(&String::from_utf8_lossy(&out.stderr)))
    }
}

fn friendly(stderr: &str) -> String {
    let s = stderr.to_lowercase();
    if s.contains("could not read username") || s.contains("authentication failed") || s.contains("permission denied (publickey)") || s.contains("terminal prompts disabled") {
        "Git needs you to sign in. Run `git push` once in a terminal in this folder, then sync again.".into()
    } else if s.contains("could not resolve host") || s.contains("unable to access") || s.contains("network is unreachable") {
        "Can't reach the remote. Check your connection and try again.".into()
    } else {
        stderr
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty() && !l.starts_with("hint:"))
            .last()
            .unwrap_or("Git failed.")
            .trim_start_matches("fatal: ")
            .trim_start_matches("error: ")
            .to_string()
    }
}

fn git_dir(root: &str) -> Option<PathBuf> {
    run(root, &["rev-parse", "--absolute-git-dir"]).ok().map(PathBuf::from)
}

fn in_progress(root: &str) -> bool {
    git_dir(root).is_some_and(|d| {
        ["rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD"].iter().any(|f| d.join(f).exists())
    })
}

/// Notes and the images they embed. Everything else in the folder is ignored by sync.
fn is_synced(path: &str) -> bool {
    let p = path.replace('\\', "/");
    if p.split('/').any(|part| part.starts_with('.') || part == "node_modules") {
        return false;
    }
    let lower = p.to_lowercase();
    lower.ends_with(".md") || lower == "attachments" || lower.starts_with("attachments/")
}

/// A git path as a name inside the notes folder, when that file is one sync touches.
fn synced_name(prefix: &str, path: &str) -> Option<String> {
    let path = path.replace('\\', "/");
    let rel = path.strip_prefix(prefix).unwrap_or(&path);
    is_synced(rel).then(|| rel.to_string())
}

fn folder_prefix(root: &str) -> String {
    run(root, &["rev-parse", "--show-prefix"]).unwrap_or_default()
}

/// Notes and attachments with uncommitted changes.
fn uncommitted_synced(root: &str, prefix: &str) -> std::collections::BTreeSet<String> {
    let mut names = std::collections::BTreeSet::new();
    let Ok(out) = git(root, &["status", "--porcelain", "-z", "--untracked-files=all", "--", "."]) else { return names };
    if !out.status.success() {
        return names;
    }
    let mut skip_old = false;
    for entry in String::from_utf8_lossy(&out.stdout).split('\0').filter(|e| !e.is_empty()) {
        if skip_old {
            skip_old = false;
            continue;
        }
        // Rename/copy entries are "XY PATH" and the old path follows as its own field.
        let code = entry.get(..2).unwrap_or("");
        if code.starts_with('R') || code.starts_with('C') {
            skip_old = true;
        }
        if let Some(name) = synced_name(prefix, entry.get(3..).unwrap_or("")) {
            names.insert(name);
        }
    }
    names
}

/// How many notes or attachments have uncommitted changes.
fn changed_synced(root: &str) -> u32 {
    uncommitted_synced(root, &folder_prefix(root)).len() as u32
}

/// Synced files that differ between two commits. `range` is a git revision range.
fn diff_synced(root: &str, prefix: &str, range: &str) -> std::collections::BTreeSet<String> {
    let mut names = std::collections::BTreeSet::new();
    let Ok(out) = git(root, &["diff", "--name-only", "-z", range, "--", "."]) else { return names };
    if !out.status.success() {
        return names;
    }
    for path in String::from_utf8_lossy(&out.stdout).split('\0').filter(|p| !p.is_empty()) {
        if let Some(name) = synced_name(prefix, path) {
            names.insert(name);
        }
    }
    names
}

/// The remote branch to compare with: the upstream, or origin's branch of the same name.
fn compare_base(root: &str, upstream: bool, has_remote: bool, branch: &str) -> Option<String> {
    if upstream {
        return Some("@{upstream}".into());
    }
    if !has_remote || branch.is_empty() || branch == "HEAD" || branch.starts_with('(') {
        return None;
    }
    let remote = format!("origin/{branch}");
    run(root, &["rev-parse", "--verify", "--quiet", &remote]).ok().map(|_| remote)
}

/// Files a sync would pull, and files it would push: uncommitted notes, plus notes
/// already committed on only one side. A file edited on both machines counts in both.
fn pending_synced(root: &str, upstream: bool, has_remote: bool, branch: &str) -> (u32, u32) {
    let prefix = folder_prefix(root);
    let mut push = uncommitted_synced(root, &prefix);
    let mut pull = std::collections::BTreeSet::new();
    if let Some(base) = compare_base(root, upstream, has_remote, branch) {
        pull = diff_synced(root, &prefix, &format!("HEAD...{base}"));
        push.extend(diff_synced(root, &prefix, &format!("{base}...HEAD")));
    } else if has_remote {
        // Nothing on the remote to compare with yet: every synced file in HEAD will be pushed.
        if let Ok(out) = git(root, &["ls-tree", "-r", "--name-only", "-z", "HEAD", "--", "."]) {
            if out.status.success() {
                for path in String::from_utf8_lossy(&out.stdout).split('\0').filter(|p| !p.is_empty()) {
                    if let Some(name) = synced_name(&prefix, path) {
                        push.insert(name);
                    }
                }
            }
        }
    }
    (pull.len() as u32, push.len() as u32)
}

/// Stages notes and attachments, then unstages anything else `add -A` picked up.
fn stage_synced(root: &str) -> Result<Vec<String>, String> {
    run(root, &["add", "-A", "--", "."])?;
    let staged = run(root, &["diff", "--cached", "--name-only", "-z", "--", "."])?;
    let mut keep = Vec::new();
    for f in staged.split('\0').filter(|f| !f.is_empty()) {
        if is_synced(f) {
            keep.push(f.to_string());
        } else {
            run(root, &["restore", "--staged", "--", f])?;
        }
    }
    Ok(keep)
}

fn status(root: &str) -> GitStatus {
    let out = match git(root, &["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all", "--", "."]) {
        Ok(o) => o,
        Err(_) => return GitStatus { git_missing: true, ..Default::default() },
    };
    if !out.status.success() {
        return GitStatus::default(); // not a repository
    }
    let mut st = GitStatus { repo: true, ..Default::default() };
    for entry in String::from_utf8_lossy(&out.stdout).split('\0').filter(|e| !e.is_empty()) {
        if let Some(head) = entry.strip_prefix("# branch.head ") {
            st.branch = head.to_string();
        } else if let Some(ab) = entry.strip_prefix("# branch.ab ") {
            // Only present when the tracked remote branch exists (an empty remote has none yet).
            st.upstream = true;
            let mut parts = ab.split(' ');
            st.ahead = parts.next().and_then(|a| a.trim_start_matches('+').parse().ok()).unwrap_or(0);
            st.behind = parts.next().and_then(|b| b.trim_start_matches('-').parse().ok()).unwrap_or(0);
        }
    }
    st.changed = changed_synced(root);
    st.has_remote = run(root, &["remote"]).map(|r| !r.is_empty()).unwrap_or(false);
    (st.to_pull, st.to_push) = pending_synced(root, st.upstream, st.has_remote, &st.branch);
    let url = run(root, &["remote", "get-url", "origin"]).ok().or_else(|| {
        let first = run(root, &["remote"]).ok()?.lines().next()?.to_string();
        run(root, &["remote", "get-url", &first]).ok()
    });
    match url.as_deref().and_then(describe_remote) {
        Some((host, name)) => {
            st.remote_host = host;
            st.repo_name = name;
        }
        None => {
            st.repo_name = run(root, &["rev-parse", "--show-toplevel"])
                .ok()
                .and_then(|t| Path::new(&t).file_name().map(|n| n.to_string_lossy().to_string()))
                .unwrap_or_default();
        }
    }
    st.busy = in_progress(root);
    st
}

/// Turns a remote URL into a host and an "owner/name" label. Handles https and ssh forms
/// (https://github.com/o/r.git, git@github.com:o/r.git, ssh://git@host/o/r) and never
/// returns any user name or token that the URL carries.
fn describe_remote(url: &str) -> Option<(String, String)> {
    let url = url.trim();
    let (host, path) = if let Some(rest) = url.split_once("://").map(|(_, r)| r) {
        let rest = rest.rsplit_once('@').map_or(rest, |(_, r)| r); // drop user:token@
        let (host, path) = rest.split_once('/')?;
        (host.split(':').next().unwrap_or(host), path)
    } else if let Some((left, path)) = url.split_once(':') {
        if left.len() == 1 || left.contains('\\') || left.contains('/') {
            return None; // a local path such as C:\repos\notes.git
        }
        (left.rsplit_once('@').map_or(left, |(_, h)| h), path)
    } else {
        return None; // a local path
    };
    let path = path.trim_end_matches('/').trim_end_matches(".git");
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
    let name = match host {
        // Azure DevOps: org/project/_git/repo
        h if h.ends_with("dev.azure.com") || h.ends_with("visualstudio.com") => {
            let i = parts.iter().position(|p| *p == "_git")?;
            format!("{}/{}", parts.get(i.wrapping_sub(1)).unwrap_or(&""), parts.get(i + 1)?).trim_start_matches('/').to_string()
        }
        _ if parts.len() >= 2 => parts[parts.len() - 2..].join("/"),
        _ => parts.last()?.to_string(),
    };
    let host = match host {
        "github.com" => "GitHub",
        "gitlab.com" => "GitLab",
        "bitbucket.org" => "Bitbucket",
        h if h.ends_with("dev.azure.com") || h.ends_with("visualstudio.com") => "Azure DevOps",
        h => h,
    };
    Some((host.to_string(), name))
}

/// Local status; with `fetch`, asks the remote first so "behind" is current.
#[tauri::command]
pub async fn git_status(root: String, fetch: bool) -> GitStatus {
    tauri::async_runtime::spawn_blocking(move || {
        if fetch {
            let _ = git(&root, &["fetch", "--quiet"]);
        }
        status(&root)
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn git_sync(lock: tauri::State<'_, SyncLock>, root: String) -> Result<SyncResult, String> {
    if lock.0.swap(true, Ordering::SeqCst) {
        return Err("A sync is already running.".into());
    }
    let _running = Running(&lock.0);
    tauri::async_runtime::spawn_blocking(move || sync(&root)).await.map_err(|e| e.to_string())?
}

fn sync(root: &str) -> Result<SyncResult, String> {
    let st = status(root);
    if st.git_missing {
        return Err("Git isn't installed or isn't on PATH.".into());
    }
    if !st.repo {
        return Err("This folder isn't a git repository.".into());
    }
    if st.busy {
        return Err("A merge or rebase is unfinished in this repository. Finish it in a terminal first.".into());
    }
    let mut result = SyncResult::default();

    // 1. Commit notes and attachments in this folder, and nothing else.
    let files = stage_synced(root)?;
    if !files.is_empty() {
        let names: Vec<&str> = files.iter().map(|f| f.rsplit('/').next().unwrap_or(f)).collect();
        let msg = if names.len() <= 3 {
            format!("Tachypad: update {}", names.join(", "))
        } else {
            format!("Tachypad: update {} notes", names.len())
        };
        run(root, &["commit", "--quiet", "--no-verify", "-m", &msg, "--", "."])?;
        result.committed = files.len() as u32;
    }

    if !st.has_remote {
        return Ok(result); // committed locally; nothing to push to
    }
    if !st.upstream {
        // Not tracking a remote branch yet. If the remote already has this branch, start
        // tracking it and sync normally; otherwise this is the first push.
        let branch = run(root, &["symbolic-ref", "--quiet", "--short", "HEAD"])?;
        let on_remote = run(root, &["ls-remote", "--heads", "origin", &branch])?;
        if on_remote.is_empty() {
            run(root, &["push", "--quiet", "-u", "origin", "HEAD"])?;
            result.pushed = true;
            return Ok(result);
        }
        run(root, &["fetch", "--quiet", "origin", &branch])?;
        run(root, &["branch", "--quiet", "--set-upstream-to", &format!("origin/{branch}")])?;
    }

    // 2. Pull, then 3. push. If someone pushed in between, pull once more.
    for attempt in 0..2 {
        pull(root, &mut result.conflicts)?;
        match run(root, &["push", "--quiet"]) {
            Ok(_) => {
                result.pushed = true;
                break;
            }
            Err(e) if attempt == 0 && (e.contains("rejected") || e.contains("fetch first") || e.contains("non-fast-forward")) => continue,
            Err(e) => return Err(e),
        }
    }
    Ok(result)
}

fn pull(root: &str, conflicts: &mut Vec<String>) -> Result<(), String> {
    let out = git(root, &["pull", "--rebase", "--autostash", "--quiet"]).map_err(|e| e.to_string())?;
    if out.status.success() {
        return Ok(());
    }
    if !in_progress(root) {
        return Err(friendly(&String::from_utf8_lossy(&out.stderr)));
    }
    // Each replayed local commit can stop on conflicts; resolve and continue until done.
    for _ in 0..50 {
        if let Err(e) = keep_both(root, conflicts) {
            let _ = git(root, &["rebase", "--abort"]);
            return Err(e);
        }
        let out = git(root, &["-c", "core.editor=true", "rebase", "--continue"]).map_err(|e| e.to_string())?;
        if out.status.success() && !in_progress(root) {
            return Ok(());
        }
        if !in_progress(root) {
            return Err(friendly(&String::from_utf8_lossy(&out.stderr)));
        }
    }
    let _ = git(root, &["rebase", "--abort"]);
    Err("Couldn't finish pulling; nothing was changed.".into())
}

/// Resolves the conflicted files of a paused rebase by keeping both versions.
/// During a rebase, stage 2 is the remote's version and stage 3 is this machine's.
fn keep_both(root: &str, conflicts: &mut Vec<String>) -> Result<(), String> {
    let top = run(root, &["rev-parse", "--show-toplevel"])?;
    let prefix = run(root, &["rev-parse", "--show-prefix"])?; // notes folder inside the repo, "" or "notes/"
    let list = run(root, &["diff", "--name-only", "--diff-filter=U", "-z"])?;
    for file in list.split('\0').filter(|f| !f.is_empty()) {
        let Some(rel) = file.strip_prefix(&prefix) else {
            return Err(format!("{file} changed on both machines and is outside the notes folder. Resolve it in a terminal."));
        };
        if !rel.to_lowercase().ends_with(".md") {
            return Err(format!("{rel} changed on both machines. Only notes can be merged automatically; resolve it in a terminal."));
        }
        let remote = show(root, &format!(":2:{file}"));
        let mine = show(root, &format!(":3:{file}"));
        let path = Path::new(&top).join(file);
        match (remote, mine) {
            (Some(remote), Some(mine)) => {
                std::fs::write(&path, &remote).map_err(|e| e.to_string())?;
                let copy = conflict_copy(&path);
                std::fs::write(&copy, &mine).map_err(|e| e.to_string())?;
                let copy_rel = copy.strip_prefix(&top).unwrap_or(&copy).to_string_lossy().replace('\\', "/");
                run(&top, &["add", "--", file, &copy_rel])?;
                conflicts.push(copy_rel.strip_prefix(&prefix).unwrap_or(&copy_rel).to_string());
            }
            // Deleted on one side, edited on the other: keep the edited text.
            (Some(text), None) | (None, Some(text)) => {
                std::fs::write(&path, &text).map_err(|e| e.to_string())?;
                run(&top, &["add", "--", file])?;
            }
            (None, None) => {
                run(&top, &["rm", "--quiet", "--cached", "--ignore-unmatch", "--", file])?;
            }
        }
    }
    Ok(())
}

fn show(root: &str, spec: &str) -> Option<Vec<u8>> {
    let out = git(root, &["show", spec]).ok()?;
    out.status.success().then_some(out.stdout)
}

fn conflict_copy(path: &Path) -> PathBuf {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy().to_string();
    let dir = path.parent().unwrap_or(Path::new("."));
    let day = today();
    for n in 1.. {
        let name = if n == 1 { format!("{stem} (conflict {day}).md") } else { format!("{stem} (conflict {day} {n}).md") };
        let p = dir.join(name);
        if !p.exists() {
            return p;
        }
    }
    unreachable!()
}

/// Today's date as YYYY-MM-DD (UTC), without pulling in a date library.
fn today() -> String {
    let days = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() / 86_400).unwrap_or(0) as i64;
    // Civil-from-days (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// A bare "remote" plus two clones (two machines), in a fresh temp folder.
    struct Setup {
        dir: PathBuf,
        a: String,
        b: String,
    }
    impl Drop for Setup {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }
    fn sh(dir: &Path, args: &[&str]) {
        let out = Command::new("git").current_dir(dir).args(args).output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }
    fn setup(name: &str, sub: &str) -> Setup {
        let dir = std::env::temp_dir().join(format!("tachypad-git-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        sh(&dir, &["init", "--quiet", "--bare", "-b", "main", "remote.git"]);
        for m in ["a", "b"] {
            sh(&dir, &["clone", "--quiet", "remote.git", m]);
            let c = dir.join(m);
            sh(&c, &["config", "user.name", "Test"]);
            sh(&c, &["config", "user.email", "test@example.invalid"]);
            sh(&c, &["config", "commit.gpgsign", "false"]);
        }
        let notes = |m: &str| dir.join(m).join(sub);
        fs::create_dir_all(notes("a")).unwrap();
        fs::write(notes("a").join("todo.md"), "one\n").unwrap();
        sync(notes("a").to_str().unwrap()).unwrap();
        sync(notes("b").to_str().unwrap()).unwrap_or_default(); // b's notes folder may not exist yet
        sh(&dir.join("b"), &["pull", "--quiet"]);
        Setup { a: notes("a").to_string_lossy().into(), b: notes("b").to_string_lossy().into(), dir }
    }
    fn read(root: &str, f: &str) -> String {
        fs::read_to_string(Path::new(root).join(f)).unwrap().replace("\r\n", "\n") // core.autocrlf may add \r
    }

    #[test]
    fn edits_travel_between_machines() {
        let s = setup("travel", "");
        fs::write(Path::new(&s.a).join("todo.md"), "one\ntwo\n").unwrap();
        fs::write(Path::new(&s.a).join("new note.md"), "hi\n").unwrap();
        let r = sync(&s.a).unwrap();
        assert_eq!((r.committed, r.pushed), (2, true));
        assert_eq!(status(&s.a).changed, 0);
        let r = sync(&s.b).unwrap();
        assert!(r.conflicts.is_empty());
        assert_eq!(read(&s.b, "todo.md"), "one\ntwo\n");
        assert_eq!(read(&s.b, "new note.md"), "hi\n");
    }

    #[test]
    fn same_note_on_two_machines_keeps_both() {
        let s = setup("conflict", "");
        fs::write(Path::new(&s.a).join("todo.md"), "from a\n").unwrap();
        sync(&s.a).unwrap();
        fs::write(Path::new(&s.b).join("todo.md"), "from b\n").unwrap();
        let r = sync(&s.b).unwrap();
        assert_eq!(r.conflicts.len(), 1, "{:?}", r.conflicts);
        assert!(r.pushed);
        assert_eq!(read(&s.b, "todo.md"), "from a\n");
        assert_eq!(read(&s.b, &r.conflicts[0]), "from b\n");
        assert!(!in_progress(&s.b));
        sync(&s.a).unwrap();
        assert_eq!(read(&s.a, &r.conflicts[0]), "from b\n");
    }

    #[test]
    fn deleted_here_edited_there_keeps_the_edit() {
        let s = setup("delete", "");
        fs::write(Path::new(&s.a).join("todo.md"), "edited\n").unwrap();
        sync(&s.a).unwrap();
        fs::remove_file(Path::new(&s.b).join("todo.md")).unwrap();
        sync(&s.b).unwrap();
        assert_eq!(read(&s.b, "todo.md"), "edited\n");
    }

    #[test]
    fn only_the_notes_folder_is_committed() {
        let s = setup("subfolder", "notes");
        let repo_a = Path::new(&s.a).parent().unwrap().to_path_buf();
        fs::write(repo_a.join("code.txt"), "not a note\n").unwrap();
        fs::write(Path::new(&s.a).join("todo.md"), "changed\n").unwrap();
        let r = sync(&s.a).unwrap();
        assert_eq!(r.committed, 1);
        let out = git(repo_a.to_str().unwrap(), &["status", "--porcelain"]).unwrap();
        assert!(text(&out).contains("code.txt"), "code.txt should stay uncommitted");
    }

    #[test]
    fn sync_leaves_files_that_are_not_notes() {
        let s = setup("nontes", "");
        fs::write(Path::new(&s.a).join("todo.md"), "changed\n").unwrap();
        fs::write(Path::new(&s.a).join("livepreview.ts"), "export {}\n").unwrap();
        fs::create_dir_all(Path::new(&s.a).join("attachments")).unwrap();
        fs::write(Path::new(&s.a).join("attachments").join("pic.png"), [1u8, 2, 3]).unwrap();
        assert_eq!(status(&s.a).changed, 2, "the script should not count as a waiting change");
        let r = sync(&s.a).unwrap();
        assert_eq!(r.committed, 2);
        let out = git(&s.a, &["status", "--porcelain"]).unwrap();
        let left = text(&out);
        assert!(left.contains("livepreview.ts"), "source files should stay uncommitted: {left}");
        assert!(!left.contains("todo.md") && !left.contains("pic.png"), "{left}");
        let names = git(&s.a, &["show", "--name-only", "--pretty=format:", "HEAD"]).unwrap();
        let committed = text(&names);
        assert!(committed.contains("todo.md") && committed.contains("attachments/pic.png"), "{committed}");
        assert!(!committed.contains("livepreview.ts"), "{committed}");
    }

    #[test]
    fn not_a_repo_is_reported() {
        let dir = std::env::temp_dir().join(format!("tachypad-git-test-norepo-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        assert!(!status(dir.to_str().unwrap()).repo);
        assert!(sync(dir.to_str().unwrap()).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn remote_names() {
        let d = |u: &str| describe_remote(u).map(|(h, n)| format!("{h} {n}"));
        assert_eq!(d("https://github.com/tw113/notes.git").as_deref(), Some("GitHub tw113/notes"));
        assert_eq!(d("git@github.com:tw113/notes.git").as_deref(), Some("GitHub tw113/notes"));
        assert_eq!(d("https://user:secret@github.com/tw113/notes").as_deref(), Some("GitHub tw113/notes"));
        assert_eq!(d("ssh://git@gitlab.com:22/group/sub/notes.git").as_deref(), Some("GitLab sub/notes"));
        assert_eq!(d("https://lifeassist.visualstudio.com/Proj/_git/Notes").as_deref(), Some("Azure DevOps Proj/Notes"));
        assert_eq!(d("https://dev.azure.com/org/Proj/_git/Notes").as_deref(), Some("Azure DevOps Proj/Notes"));
        assert_eq!(d("C:\\repos\\notes.git"), None);
        assert_eq!(d("/srv/git/notes.git"), None);
    }

    #[test]
    fn pull_and_push_are_counted_apart() {
        let s = setup("counts", "");
        fs::write(Path::new(&s.a).join("todo.md"), "one\ntwo\n").unwrap();
        fs::write(Path::new(&s.a).join("from-a.md"), "a\n").unwrap();
        sync(&s.a).unwrap();
        sh(Path::new(&s.b), &["fetch", "--quiet"]);
        fs::write(Path::new(&s.b).join("todo.md"), "one\nfrom b\n").unwrap();
        fs::write(Path::new(&s.b).join("from-b.md"), "b\n").unwrap();
        let st = status(&s.b);
        // todo.md and from-a.md come in; todo.md and from-b.md go out.
        assert_eq!((st.to_pull, st.to_push), (2, 2), "pull {} push {}", st.to_pull, st.to_push);
        assert_eq!(status(&s.a).to_push, 0);
        assert_eq!(status(&s.a).to_pull, 0);
    }

    #[test]
    fn an_unpushed_commit_counts_as_a_push() {
        let s = setup("unpushed", "");
        fs::write(Path::new(&s.a).join("todo.md"), "committed locally\n").unwrap();
        sh(Path::new(&s.a), &["add", "todo.md"]);
        sh(Path::new(&s.a), &["commit", "--quiet", "-m", "local"]);
        let st = status(&s.a);
        assert_eq!((st.changed, st.to_pull, st.to_push), (0, 0, 1));
    }

    #[test]
    fn counts_stay_inside_the_notes_folder() {
        let s = setup("count-sub", "notes");
        let repo_a = Path::new(&s.a).parent().unwrap().to_path_buf();
        fs::write(repo_a.join("code.txt"), "not a note\n").unwrap();
        fs::write(Path::new(&s.a).join("todo.md"), "changed\n").unwrap();
        fs::create_dir_all(Path::new(&s.a).join("attachments")).unwrap();
        fs::write(Path::new(&s.a).join("attachments").join("pic.png"), [1u8, 2, 3]).unwrap();
        let st = status(&s.a);
        assert_eq!((st.to_pull, st.to_push), (0, 2));
    }

    #[test]
    fn date_is_iso() {
        let d = today();
        assert_eq!(d.len(), 10);
        assert!(d.starts_with("20"));
    }
}
