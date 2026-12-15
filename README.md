# Tachypad

A small, fast Markdown notes app for Windows. Point it at any folder and it lists the `.md` notes inside; nothing else is added to the folder.

- **Live preview while you type.** `### ` + space becomes a heading, `- [ ]` a checkbox, links are clickable. Ctrl+E switches to the plain Markdown view.
- **The title is the file name.** Every note opens with its title in a field at the top, saved as the `# Title` line; leaving the field renames the file to match. F2 jumps to it.
- **Paste or drop images.** Ctrl+V a screenshot, or drag an image file into a note: it is saved in the `attachments` folder and linked as plain Markdown (`![](attachments/…)`), so it shows on GitHub too. Images display in the note; click one to see its link.
- **Tags are plain text**: the last line of a note, like `#idea #todo`, shown as chips you can add and remove.
- **Group notes** by folder, date or tag; drag a note onto a folder to move the file (links to it are rewritten).
- **Ctrl+P** jumps to any note by name or text. Ctrl+N new note, Alt+Left back.
- **Search** in the sidebar: **Ctrl+F** searches the open note and **Ctrl+Shift+F** every note. Each word has to appear in a note, "quotes" match a phrase, and you can turn on match case and whole word. Enter / Shift+Enter (or F3) step through matches; clicking one opens the note there.
- **Lives in the tray**: closing the window keeps Tachypad running in the system tray. **Ctrl+Alt+J** from any app opens it on a new note (press it again to hide it). Quit from the tray icon's menu.
- **Git sync**: when the notes folder is in a git repo, a status-bar item shows whether it's synced. Ctrl+S (or Sync now) commits the notes folder, pulls and pushes using your installed git and its sign-in. Auto-sync can be turned on per folder. If a note changed on two machines, both versions are kept: the other machine's text stays in the note and yours is saved as `note (conflict YYYY-MM-DD).md`.
- **Tips and shortcuts**: the welcome page covers the basics; **F1** or the **?** button in the sidebar corner brings it back at any time.
- **Themes**: Light and Dark built in, and any VS Code color theme (`.json`) can be added from the theme menu, including its Markdown syntax colors.

Built with [Tauri 2](https://tauri.app) and [CodeMirror 6](https://codemirror.net), plain TypeScript and no UI framework.

## Develop

Requires Node with pnpm, and Rust.

```powershell
pnpm install
pnpm tauri dev          # run the app with hot reload
pnpm typecheck
cargo test --manifest-path src-tauri/Cargo.toml   # git sync tests (needs git)
pnpm tauri build --no-bundle   # release build: src-tauri/target/release/tachypad.exe
```

The app icon is generated from `src-tauri/app-icon.svg` with `pnpm tauri icon src-tauri/app-icon.svg` (then delete the `icons/android` and `icons/ios` folders it also makes).

On Windows, a long project path can push the Rust build past the 260-character path limit; set `CARGO_TARGET_DIR` to a short folder if linking fails with LNK1104. `.npmrc` uses `node-linker=hoisted` for the same reason.
