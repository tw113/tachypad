![](attachments/image-20261216-095401.png)
# Tachypad
A small, fast Markdown notes app for Windows. Open any folder and its `.md` files are your notes. They stay ordinary files, so the same folder works in another editor, in git, and on GitHub.

![](attachments/image-20261216-111758.png)

**Tachygraphy** (pronounced tuh-KIG-ruh-fee) is the art or practice of rapid writing. [Cool Old Book ↗](https://archive.org/details/bim_eighteenth-century_tachygraphy-the-most-ex_shelton-thomas_1710)

## Install

Download the `.exe` installer from [Releases](https://github.com/tw113/tachypad/releases/latest). It installs for the current user and adds a Start menu shortcut. When a newer release is published, Tachypad shows a small note above the status icons, with a link to download it.

Then open a folder. Press **Ctrl+N** for a new note. Notes save as you type.

Git sync is optional. Tachypad runs the git that is already installed and signed-in on your PC. [More ↓](#git-sync)

## The folder is the library

The folder you open is the whole library.

![](attachments/image-20261216-092807.png)

- A note is a `.md` file. The note’s name is the first heading in the file, of any level. Only the readable text counts, so a heading like `# **Plan**` is named Plan. If the file has no heading, the file name is the name.
- A new note takes its file name from that heading, once. After the file exists, editing the heading leaves the file name alone. `README.md` can keep that name with a heading like `# Tachypad`, and a banner or other lines can sit above the heading.
- Rename the file from the sidebar’s right-click menu, the Rename button on the open note, a click on the file name in the title bar, or **F2** while a sidebar note is focused. **F2** in the note jumps to the first heading. When the heading and the file name differ, the sidebar shows the file name under the title.
- Tags are the last line, written as `#idea #todo`. They show up as chips you can add and remove, and the sidebar can group by them.
- Pasted or dropped images go in `attachments/` and are linked as `![](attachments/…)`, so they render on GitHub too. Click an image in the note to see its link.
- Hidden folders (`.git`, `.obsidian`, and the rest) and `node_modules` are skipped. `attachments/` holds images, so it stays out of the note list.
- Deleting a note sends it to the Recycle Bin.
- A save is written to a temporary file and renamed into place, so an interrupted save leaves the previous note intact.
- Formatting and tags change only the lines they touch. The rest of the file stays as it was. Live preview draws headings, lists, and links on top of that text.

Drag a note onto a folder to move the file. Markdown links that point at it are updated, in that note and in the others, and each link keeps its own style (relative to the note, or to the folder root).

## Writing

- **Live preview.** `# ` becomes a heading, `- ` a list, `- [ ]` a checkbox you can tick, and links are clickable. **Ctrl+E** switches to the plain Markdown view. The line the cursor is on shows its marks.
- **Tables** draw as tables. The source shows while the cursor is inside one, and clicking a cell edits that cell.
- **Format bar.** Select text for bold, italic, underline, strikethrough, code, a link, lists, a quote, or a code block. Each button toggles, and the edit is the same Markdown you would type.
- **Smart paste.** A URL becomes a link titled with the page's name. Cells copied from Excel become a Markdown table. Rich text from a web page, Word, Outlook, or Google Docs becomes Markdown. **Ctrl+Shift+V** pastes the clipboard as plain text.
- **Text size.** **Ctrl** and **+** or **−**. The size is remembered.
- **Themes.** Light and Dark are built in. Any [VS Code color theme](https://code.visualstudio.com/docs/configure/themes) (`.json`) can be added from the theme menu, including its Markdown syntax colors.

<img src="docs/markdown-preview.png" alt="Markdown examples open in Preview: bold and italic text, lists, checkboxes, a quote, a code block, and a shortcuts table, with tags at the bottom." width="780">

## Finding a note

- **Ctrl+P** jumps to a note by name or by words in the text. A preview of the note sits beside the list.
- **Ctrl+F** searches the open note. **Ctrl+Shift+F** searches every note. Each word has to appear, `"quotes"` match a phrase, and you can turn on match case and whole word. Enter and Shift+Enter (or F3) step through matches.
- Group the sidebar by folder, date, or tag. Empty folders can be hidden, and that choice is remembered.
- The folder button lists recent folders. Each one remembers the last note you had open.
- **F1**, or the **?** button, opens the welcome page again: the same steps, tips, and shortcuts.

<img src="docs/jump-to-note.png" alt="The Jump to note switcher open after typing sync. Matching notes are listed on the left with a Markdown preview of Product sync on the right." width="780">

<img src="docs/search.png" alt="Sidebar search across all notes for paste, with highlighted matches under Smart paste and other notes." width="780">

## Always one key away

Closing the window leaves Tachypad running in the system tray. **Ctrl+Alt+J** from any app opens a new note; press it again to hide the window. Quit from the tray icon's menu.

The installer adds **Open in Tachypad** to a folder's right-click menu. In File Explorer's preview pane, `.md` files show as text with Windows' own previewer, unless some other app has already set one. Settings includes Start with Windows, which launches Tachypad in the tray.

## Git sync

When the notes folder sits inside a git repository, a status item in the sidebar shows whether it is in sync. A down arrow means changes are waiting to be pulled, an up arrow means changes are waiting to be pushed, and hovering shows how many.

![](attachments/image-20261216-112933.gif)

**Ctrl+S**, or Sync now, commits the `.md` notes and the images in `attachments/`, pulls with rebase, and pushes. Other files in the folder are left uncommitted. Auto-sync can be turned on for each folder.

![](attachments/image-20261216-091733.png)
![](attachments/image-20261216-091744.png)

If the same note was edited on two machines, both copies are kept. The other machine's text stays in the note, and yours is saved next to it as `note (conflict YYYY-MM-DD).md`.

## Shortcuts
| | |
| --- | --- |
| Ctrl+N | New note |
| Ctrl+P | Jump to a note |
| Ctrl+O | Open a folder |
| Ctrl+E | Preview or Markdown |
| Ctrl+F | Search this note |
| Ctrl+Shift+F | Search every note |
| F2 | Jump to the first heading |
| F2 on a note in the sidebar | Rename the file |
| Alt+Left | Previous note |
| Ctrl+S | Sync with git |
| Ctrl+Alt+J | New note from any app |
| Ctrl and + / − | Text size |
| F1 | Tips and shortcuts |

With text selected: **Ctrl+B** bold, **Ctrl+I** italic, **Ctrl+U** underline, **Ctrl+Shift+X** strikethrough, **Ctrl+`** inline code, **Ctrl+K** link.

Built with [Tauri 2](https://tauri.app) and [CodeMirror 6](https://codemirror.net). The interface is plain TypeScript, with no UI framework.
