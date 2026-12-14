# Tachdown roadmap

Features lined up for Tachdown, roughly in the order we plan to build them. Tick one off when it ships.

## Up next

- [ ] **Split panes**: two notes side by side, or the formatted view and the Markdown of the same note.
- [ ] **Installer**: Start-menu entry and "Start with Windows" (NSIS is already set up in the Tauri config).
- [ ] **Remember the window's size and position** between launches.

## Ideas

- [ ] **Smart paste**: a URL becomes a link titled with the page's name, cells copied from Excel become a Markdown table, and rich text from a web page or Outlook becomes clean Markdown.
- [ ] **Tasks across the folder**: one view of every unchecked `- [ ]` in all notes; click to jump to it or tick it off there.
- [ ] **Explorer integration**: "Open folder in Tachdown" on the right-click menu, and a preview of `.md` files in File Explorer's preview pane.
- [ ] **Merge on outside edits**: when a note changes on disk while you are editing it, show a simple merge instead of keeping only one version.
- [ ] **Ctrl+P shows the matching line** under each result.
- [ ] **Escape hides the window** after Ctrl+Alt+J brings it up (Escape already closes menus, so this needs care).
- [ ] **Stale sync nudge**: turn the waiting-changes ring orange only when changes have gone unsynced for a long time.

## Design rules to keep

- Never rewrite Markdown you did not edit.
- Write nothing into the notes folder except your own notes and pasted images.

## Done

- [x] Paste or drop images into notes
- [x] Save and sync status icons in the sidebar corner, with a settings menu
- [x] Tray icon and the Ctrl+Alt+J quick-note hotkey
- [x] Search this note or every note from the sidebar

#tachdown #roadmap
