import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { PhysicalPosition, PhysicalSize } from '@tauri-apps/api/dpi';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { Compartment, EditorState, Extension } from '@codemirror/state';
import { EditorView, drawSelection, keymap, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxHighlighting } from '@codemirror/language';
import { livePreview } from './livepreview';
import { formatBar } from './formatbar';
import { smartPaste } from './smartpaste';
import { ZoomKind, createZoom, pct } from './zoom';
import { frontMatterBlock, markdownHighlighter, markdownSyntaxTags } from './syntax';
import { createSearch, searchHighlight } from './search';
import { createSync } from './sync';
import { ActionId, NOTE_ACTIONS, confirmDelete, noteLink, promptRename } from './noteactions';
import { Theme, applyTheme, builtInThemes, loadVsCodeTheme } from './themes';
import { watchForUpdate } from './update';
import {
  BAD_TITLE_CHARS, Note, GroupBy, badFileStem, baseName, dirOf, firstHeading, groupNotes, imagePath, imageStem, relPath,
  resolveLink, rewriteLinksAfterMove, stemFromTitle, stemOf, tagsOf, titleOf, uniquePath, whenLabel,
} from './notes';

// ---------- State (the folder on disk is the source of truth) ----------

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const inTauri = '__TAURI_INTERNALS__' in window;
const store = {
  get: (k: string) => localStorage.getItem('tachdown.' + k),
  set: (k: string, v: string) => localStorage.setItem('tachdown.' + k, v),
};

// ---------- Theme (applied first so the window opens in the right colors) ----------

const customThemes: Theme[] = (() => {
  try { return JSON.parse(store.get('customThemes') || '[]'); } catch { return []; }
})();
const themes: Theme[] = [...builtInThemes, ...customThemes];
let theme = themes.find((t) => t.name === store.get('theme')) ?? themes[0];
applyTheme(theme);

let root: string | null = null;
const notes = new Map<string, Note>();
let folders: string[] = [];
let sel: string | null = null;
const hist: string[] = [];
const states = new Map<string, EditorState>(); // undo history per note while the app is open
let raw = store.get('raw') === '1';
let groupBy = (store.get('groupBy') as GroupBy) || 'folder';
const collapsed: Record<string, boolean> = JSON.parse(store.get('collapsed') || '{}');
let hideEmpty = store.get('hideEmptyFolders') === '1';
const justMade = new Set<string>(); // folders made this session stay visible while empty
/** Text that has not reached disk yet, by note path. A failed write stays here until a later flush. */
const dirty = new Map<string, string>();
const awaitingName = new Set<string>(); // new notes still named Untitled until a heading appears
let saveTimer = 0;
/** Scroll position for each note, so opening one does not keep the previous note's place. */
const scrollOf = new Map<string, number>();
let applyingExternal = false;
let dragPath: string | null = null;

// ---------- Editor ----------

const liveMode = new Compartment();
const live = livePreview({
  openLink: (href) => {
    if (!sel) return;
    const target = resolveLink(sel, href, (p) => notes.has(p));
    if (target) { openNote(target); return; }
    if (/^(https?:\/\/|mailto:)/i.test(href)) {
      invoke('open_external', { url: href }).catch((e) => toast('Could not open link: ' + e));
    }
  },
  allTags: () => Array.from(new Set([...notes.values()].flatMap((n) => tagsOf(n.content)))).sort(),
  imageSrc: (href) => {
    if (/^(https?:|data:image\/)/i.test(href)) return href;
    const rel = root ? imagePath(sel ?? '', href) : null;
    return rel ? convertFileSrc(root + '\\' + rel.replace(/\//g, '\\')) : null;
  },
});

// ---------- Images: pasted or dropped into a note, saved next to the notes ----------

const IMAGE_EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
  'image/bmp': 'bmp', 'image/svg+xml': 'svg', 'image/avif': 'avif',
};
const imageFiles = (list: FileList | null | undefined) => [...(list ?? [])].filter((f) => IMAGE_EXT[f.type]);

/** Saves each image to the attachments folder and puts a link to it on its own line at `pos`. */
async function insertImages(files: File[], pos: number, named: boolean) {
  if (!root || !files.length) return;
  const note = sel;
  const links: string[] = [];
  for (const f of files) {
    // A dropped file keeps its name; a pasted screenshot is named by the time.
    const own = named ? f.name.replace(/\.[^.]*$/, '').replace(BAD_TITLE_CHARS, '').trim().replace(/\s+/g, '-') : '';
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const rel = await invoke<string>('save_image', bytes, {
        headers: { 'x-root': encodeURIComponent(root), 'x-name': encodeURIComponent(own || imageStem()), 'x-ext': IMAGE_EXT[f.type] },
      });
      links.push(`![](${encodeURI(relPath(dirOf(note ?? ''), rel))})`);
    } catch (err) { setSaved('error', String(err)); }
  }
  if (!links.length) return;
  if (sel !== note) { toast(links.length === 1 ? 'Image saved to the attachments folder' : 'Images saved to the attachments folder'); return; }
  const doc = view.state.doc;
  pos = Math.min(pos, doc.length);
  const line = doc.lineAt(pos);
  const insert = (pos > line.from ? '\n' : '') + links.join('\n') + (pos < line.to ? '\n' : '');
  view.dispatch({ changes: { from: pos, insert }, selection: { anchor: pos + insert.length }, scrollIntoView: true });
  view.focus();
}

const imageInput = EditorView.domEventHandlers({
  paste(e, v) {
    // Text wins: Excel and Word put a picture on the clipboard next to the text.
    if (e.clipboardData?.getData('text/plain')) return false;
    const files = imageFiles(e.clipboardData?.files);
    if (!files.length) return false;
    e.preventDefault();
    insertImages(files, v.state.selection.main.head, false);
    return true;
  },
  drop(e, v) {
    const files = imageFiles(e.dataTransfer?.files);
    if (!files.length) return false;
    e.preventDefault();
    insertImages(files, v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? v.state.selection.main.head, true);
    return true;
  },
});

function extensions(): Extension[] {
  return [
    history(),
    drawSelection(),
    EditorView.lineWrapping,
    markdown({ base: markdownLanguage, extensions: [frontMatterBlock, markdownSyntaxTags] }),
    syntaxHighlighting(markdownHighlighter),
    formatBar(),
    keymap.of([...markdownKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
    placeholder('Start writing…'),
    liveMode.of(raw ? [] : live),
    smartPaste({ fetchHead: (url) => invoke<string>('fetch_page_head', { url }) }),
    imageInput,
    searchHighlight,
    EditorView.updateListener.of((u) => { if (u.docChanged && !applyingExternal) onEdit(u.state.doc.toString()); }),
  ];
}

const view = new EditorView({ parent: $('editor'), state: EditorState.create({ doc: '', extensions: extensions() }) });

function onEdit(text: string) {
  if (!root) return;
  if (!sel) {
    if (!text.trim()) return;
    // The first heading names the file. With no heading yet, the note is Untitled.
    const heading = firstHeading(text)?.title;
    sel = uniquePath('', heading ? stemFromTitle(heading) : 'Untitled', (p) => notes.has(p));
    notes.set(sel, { path: sel, content: text, mtime: Date.now() });
    if (!heading) awaitingName.add(sel);
    renderTop();
  }
  const n = notes.get(sel)!;
  n.content = text;
  n.mtime = Date.now();
  dirty.set(sel, n.content);
  setSaved('pending');
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(flushSave, 400);
  renderListSoon();
}

// Saves run one after another. A failed write stays in `dirty`, so the next
// flush (another edit, blur, close, or quit) tries that text again.
let saveChain: Promise<void> = Promise.resolve();

function flushSave(): Promise<void> {
  clearTimeout(saveTimer);
  const run = saveChain.then(writeDirty);
  saveChain = run.then(() => {}, () => {});
  return run;
}

async function writeDirty() {
  // Don't write files while git is rewriting them; the save happens right after.
  while (sync.isSyncing()) await new Promise((r) => setTimeout(r, 150));
  if (!root || !dirty.size) return;
  const paths = [...dirty.keys()];
  let failed = false;
  let wrote = false;
  let error = '';
  for (const path of paths) {
    const text = dirty.get(path);
    if (text === undefined || !root) continue;
    try {
      const mtime = await invoke<number>('write_note', { root, path, content: text });
      const n = notes.get(path);
      if (n && n.content === text) n.mtime = mtime;
      // A keystroke during the write replaced this text; keep the newer copy queued.
      if (dirty.get(path) === text) dirty.delete(path);
      wrote = true;
      await nameFromHeading(path);
    } catch (err) {
      failed = true;
      error = String(err);
    }
  }
  if (wrote) sync.saved();
  if (!dirty.size) setSaved('saved');
  else if (failed) setSaved('error', error);
  else await writeDirty();
}

/** The save icon: a green check when saved, an amber spinner while writing, red with the error. */
function setSaved(state: 'saved' | 'pending' | 'error', msg = '') {
  const icon = $('saved');
  const tip = state === 'saved' ? 'Saved' : state === 'pending' ? 'Saving' : 'Not saved\n' + msg;
  icon.className = 'stat saved ' + (state === 'saved' ? '' : state);
  icon.dataset.tip = tip;
  icon.setAttribute('aria-label', tip.replace('\n', ': '));
  if (state === 'error') toast('Not saved: ' + msg, 6000);
}

function replaceDoc(text: string) {
  applyingExternal = true;
  const head = Math.min(view.state.selection.main.head, text.length);
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: head } });
  applyingExternal = false;
}

function openNote(path: string | null, push = true) {
  hideWelcome();
  flushSave();
  if (sel) {
    states.set(sel, view.state);
    scrollOf.set(sel, view.scrollDOM.scrollTop);
  }
  if (push && sel && sel !== path) hist.push(sel);
  sel = path && notes.has(path) ? path : null;
  const content = sel ? notes.get(sel)!.content : '';
  let state = sel ? states.get(sel) : undefined;
  if (!state || state.doc.toString() !== content) state = EditorState.create({ doc: content, extensions: extensions() });
  view.setState(state);
  view.dispatch({ effects: liveMode.reconfigure(raw ? [] : live) });
  const top = sel ? scrollOf.get(sel) ?? 0 : 0;
  view.scrollDOM.scrollTop = top;
  renderTop();
  renderList();
  if (root && sel) store.set('lastNote:' + root, sel);
  view.focus();
}

const contentOf = (path: string) => notes.get(path)!.content;

function back() {
  while (hist.length) {
    const p = hist.pop()!;
    if (notes.has(p) && p !== sel) { openNote(p, false); return; }
  }
}

function setRaw(on: boolean) {
  hideWelcome();
  raw = on;
  store.set('raw', on ? '1' : '0');
  document.body.classList.toggle('raw', on);
  view.dispatch({ effects: liveMode.reconfigure(raw ? [] : live) });
  renderTop();
  view.focus();
}

// ---------- Folder ----------

interface FolderData { notes: Note[]; folders: string[]; unreadable?: string[] }

// Recent folders, most recent first. One is open at a time; each remembers its last note.
const MAX_RECENT = 12;
function recentFolders(): string[] {
  try {
    const list = JSON.parse(store.get('roots') || '[]');
    if (Array.isArray(list) && list.length) return list.filter((x) => typeof x === 'string');
  } catch { /* fall through */ }
  const one = store.get('root'); // before the list existed
  return one ? [one] : [];
}
const sameFolder = (a: string, b: string) => a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase();
function rememberFolder(path: string) {
  const list = [path, ...recentFolders().filter((p) => !sameFolder(p, path))].slice(0, MAX_RECENT);
  store.set('roots', JSON.stringify(list));
}
function forgetFolder(path: string) {
  store.set('roots', JSON.stringify(recentFolders().filter((p) => !sameFolder(p, path))));
  localStorage.removeItem('tachdown.lastNote:' + path);
}

async function refresh() {
  if (!root) return;
  const data = await invoke<FolderData>('list_folder', { root });
  const seen = new Set<string>();
  for (const n of data.notes) {
    seen.add(n.path);
    const mine = notes.get(n.path);
    if (dirty.has(n.path)) continue; // unsaved typing wins
    if (!mine || mine.content !== n.content) {
      notes.set(n.path, n);
      if (n.path === sel && view.state.doc.toString() !== n.content) replaceDoc(n.content); // changed by another app
    } else mine.mtime = n.mtime;
  }
  for (const p of [...notes.keys()]) if (!seen.has(p) && !dirty.has(p)) notes.delete(p);
  folders = data.folders;
  const skipped = data.unreadable ?? [];
  const skippedKey = skipped.join('\n');
  if (skippedKey && skippedKey !== toldUnreadable) {
    toldUnreadable = skippedKey;
    const names = skipped.map((p) => p.split('/').pop()).join(', ');
    toast(`Skipped ${skipped.length === 1 ? 'a note that is' : skipped.length + ' notes that are'} not UTF-8: ${names}`, 8000);
  }
  if (sel && !notes.has(sel)) openNote(null, false);
  renderList();
  renderTop();
}

async function loadFolder(path: string) {
  await flushSave();
  try {
    root = path;
    notes.clear(); states.clear(); hist.length = 0; sel = null;
    toldUnreadable = '';
    await refresh();
    await invoke('watch_folder', { root });
    store.set('root', path);
    rememberFolder(path);
    $('folder-name').textContent = baseName(path.replace(/\\/g, '/')) || path;
    $('folder').title = path;
    const lastNote = store.get('lastNote:' + path);
    const newest = [...notes.values()].sort((a, b) => b.mtime - a.mtime)[0];
    openNote(lastNote && notes.has(lastNote) ? lastNote : newest ? newest.path : null, false);
    sync.opened();
  } catch (err) {
    root = null;
    showWelcome(`Could not open ${path}: ${err}`);
  }
}

/** The folder button's menu: recent folders to switch between, and Open folder…. */
function folderMenu() {
  if (document.querySelector('.menu')) return closeMenu();
  const menu = el('div', { cls: 'menu folder-menu' });
  menu.setAttribute('role', 'menu');
  menu.append(el('div', { cls: 'menu-head' }, 'Folders'));
  for (const path of recentFolders()) {
    const current = !!root && sameFolder(path, root);
    const b = document.createElement('button');
    b.setAttribute('role', 'menuitemradio');
    b.setAttribute('aria-checked', String(current));
    b.title = path;
    const norm = path.replace(/\\/g, '/');
    const name = baseName(norm) || path;
    const where = norm.slice(0, norm.length - name.length).replace(/\/$/, '');
    b.innerHTML = `<span class="check">${current ? '✓' : ''}</span>`;
    const text = el('span', { cls: 'label' });
    text.append(el('span', { cls: 'fname' }, name), el('span', { cls: 'fwhere' }, where));
    b.append(text);
    if (!current) {
      const x = el('span', { cls: 'menu-x' }, '×');
      x.title = 'Remove from this list (the folder is not touched)';
      x.setAttribute('aria-label', `Remove ${name} from the list`);
      x.addEventListener('click', (ev) => { ev.stopPropagation(); forgetFolder(path); b.remove(); });
      b.append(x);
    }
    b.addEventListener('click', () => { closeMenu(); if (!current) loadFolder(path); });
    menu.append(b);
  }
  if (menu.children.length > 1) menu.append(el('div', { cls: 'menu-sep' }));
  const open = document.createElement('button');
  open.setAttribute('role', 'menuitem');
  open.innerHTML = '<span class="check"></span><span class="label">Open folder…</span><kbd>Ctrl+O</kbd>';
  open.addEventListener('click', () => { closeMenu(); pickFolder(); });
  menu.append(open);
  const r = $('folder').getBoundingClientRect();
  placeMenu(menu, { x: r.left, y: r.bottom + 4 });
}

async function pickFolder() {
  const picked = await openDialog({ directory: true, multiple: false, title: 'Open a folder of notes' });
  if (typeof picked === 'string') loadFolder(picked);
}

let refreshTimer = 0;
listen<string[]>('folder-changed', () => {
  clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(refresh, 250);
  sync.changed();
});

const sync = createSync({
  root: () => root,
  notePaths: () => [...notes.keys()],
  flushSave,
  reload: refresh,
  openNote: (p) => openNote(p),
  notify: (msg) => toast(msg, 6000),
});

function moveNote(from: string, folder: string) {
  return relocate(from, (folder ? folder + '/' : '') + baseName(from));
}

/** Moves or renames a note on disk and keeps links to and from it working. */
async function relocate(from: string, to: string) {
  if (!root || to === from || !notes.has(from)) return;
  if (notes.has(to) && to.toLowerCase() !== from.toLowerCase()) return;
  await flushSave();
  try {
    await invoke('move_note', { root, from, to });
  } catch (err) { setSaved('error', String(err)); return; }
  const n = notes.get(from)!;
  notes.delete(from);
  n.path = to;
  notes.set(to, n);
  // Keep links to and from the moved note working.
  for (const [path, text] of rewriteLinksAfterMove([...notes.values()], from, to)) {
    notes.get(path)!.content = text;
    states.delete(path);
    await invoke('write_note', { root, path, content: text }).catch((e) => setSaved('error', String(e)));
  }
  const ren = (p: string) => (p === from ? to : p);
  hist.forEach((p, i) => (hist[i] = ren(p)));
  states.delete(from);
  if (sel === from) sel = to;
  if (sel && view.state.doc.toString() !== contentOf(sel)) replaceDoc(contentOf(sel));
  renderTop();
  renderList();
}

/** A new Untitled note takes its file name from the first heading, once, after typing pauses. */
async function nameFromHeading(path: string) {
  if (!awaitingName.has(path) || !root) return;
  const n = notes.get(path);
  const heading = n && firstHeading(n.content)?.title;
  if (!n || !heading) return;
  awaitingName.delete(path);
  const to = uniquePath(dirOf(path), stemFromTitle(heading), (p) => notes.has(p));
  if (to !== path) await relocate(path, to);
}

/** Jumps to the first heading, which is the note's name. */
function editName() {
  hideWelcome();
  const heading = firstHeading(view.state.doc.toString());
  view.focus();
  if (!heading) return;
  view.dispatch({ selection: { anchor: heading.from, head: heading.to }, scrollIntoView: true });
}

// ---------- Zoom: text (the note) and interface (the whole window) ----------

const zoom = createZoom({ get: store.get, set: store.set, onTextChange: () => { view.requestMeasure(); } });
document.querySelector('.doc')?.addEventListener('wheel', (e) => zoom.onWheel(e as WheelEvent), { passive: false });

// ---------- Note actions (right-click menu and the open note's icon bar) ----------

/** The copy's heading follows its new file name, so the two notes are not identical in the list. */
function copiedHeading(content: string, title: string): string {
  const heading = firstHeading(content);
  if (!heading) return content;
  const line = content.slice(heading.from, heading.to);
  const at = line.indexOf(heading.title);
  if (at < 0) return content;
  return content.slice(0, heading.from) + line.slice(0, at) + title + line.slice(at + heading.title.length) + content.slice(heading.to);
}

async function duplicateNote(path: string) {
  const n = notes.get(path);
  if (!root || !n) return;
  await flushSave();
  const to = uniquePath(dirOf(path), stemOf(path), (p) => notes.has(p)); // "Plan" -> "Plan 2"
  const content = copiedHeading(n.content, stemOf(to));
  try {
    const mtime = await invoke<number>('write_note', { root, path: to, content });
    notes.set(to, { path: to, content, mtime });
  } catch (err) { setSaved('error', String(err)); return; }
  openNote(to);
}

async function deleteNote(path: string) {
  const n = notes.get(path);
  if (!root || !n || !(await confirmDelete(titleOf(n)))) return;
  await flushSave(); // the Recycle Bin gets the latest text
  try {
    await invoke('trash_note', { root, path });
  } catch (err) { setSaved('error', String(err)); return; }
  notes.delete(path);
  states.delete(path);
  if (sel === path) {
    sel = null;
    const prev = [...hist].reverse().find((p) => notes.has(p));
    const newest = [...notes.values()].sort((a, b) => b.mtime - a.mtime)[0];
    openNote(prev ?? newest?.path ?? null, false);
  } else {
    renderTop();
    renderList();
  }
  toast(`Moved “${titleOf(n)}” to the Recycle Bin`);
}

async function copyLink(path: string) {
  const n = notes.get(path);
  if (!n) return;
  const text = noteLink(path, titleOf(n));
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    // Older clipboard route, for when the async API is refused.
    const ta = el('textarea', { value: text });
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.append(ta);
    ta.select();
    ok = document.execCommand('copy');
    ta.remove();
  }
  toast(ok ? 'Link copied. Paste it into any note.' : 'Couldn’t copy the link');
}

async function renameNote(path: string) {
  const n = notes.get(path);
  if (!root || !n) return;
  const next = await promptRename(stemOf(path), (stem) => {
    const problem = badFileStem(stem);
    if (problem) return problem;
    const to = (dirOf(path) ? dirOf(path) + '/' : '') + stem + '.md';
    if (notes.has(to) && to.toLowerCase() !== path.toLowerCase()) return 'A note with that file name already exists in this folder.';
    return null;
  });
  if (!next) return;
  awaitingName.delete(path);
  const to = (dirOf(path) ? dirOf(path) + '/' : '') + next + '.md';
  if (to === path) return;
  await relocate(path, to);
}

function runAction(id: ActionId, path: string, anchor: { x: number; y: number }) {
  if (!notes.has(path)) return;
  if (id === 'rename') renameNote(path);
  else if (id === 'move') showMoveMenu(path, anchor);
  else if (id === 'duplicate') duplicateNote(path);
  else if (id === 'copyLink') copyLink(path);
  else if (id === 'reveal') invoke('reveal_note', { root, path }).catch((e) => setSaved('error', String(e)));
  else if (id === 'delete') deleteNote(path);
}

/** Puts a menu at (x, y), kept inside the window. */
function placeMenu(menu: HTMLElement, at: { x: number; y: number }) {
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(at.x, window.innerWidth - r.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(at.y, window.innerHeight - r.height - 4))}px`;
  wireMenuKeys(menu);
  (menu.querySelector('button:not(:disabled)') as HTMLElement | null)?.focus();
}

function wireMenuKeys(menu: HTMLElement) {
  menu.addEventListener('keydown', (e) => {
    const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"], [role="menuitemradio"]')];
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[i < 0 ? 0 : (i + 1) % items.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[i < 0 ? items.length - 1 : (i - 1 + items.length) % items.length].focus(); }
    else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
    else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
  });
}

function showNoteMenu(path: string, at: { x: number; y: number }) {
  closeMenu();
  const menu = el('div', { cls: 'menu note-menu' });
  menu.setAttribute('role', 'menu');
  menu.append(el('div', { cls: 'menu-head' }, titleOf(notes.get(path)!)));
  for (const a of NOTE_ACTIONS) {
    if (a.id === 'delete') menu.append(el('div', { cls: 'menu-sep' }));
    const b = el('button', { cls: a.danger ? 'danger' : '' });
    b.setAttribute('role', 'menuitem');
    b.innerHTML = `<span class="ico">${a.icon}</span>`;
    b.append(el('span', { cls: 'label' }, a.label));
    if (a.key) b.append(el('kbd', {}, a.key));
    b.addEventListener('click', (e) => { e.stopPropagation(); closeMenu(); runAction(a.id, path, at); });
    menu.append(b);
  }
  placeMenu(menu, at);
}

function showMoveMenu(path: string, at: { x: number; y: number }) {
  closeMenu();
  const here = dirOf(path);
  const menu = el('div', { cls: 'menu note-menu' });
  menu.setAttribute('role', 'menu');
  menu.append(el('div', { cls: 'menu-head' }, `Move “${titleOf(notes.get(path)!)}” to`));
  for (const f of ['', ...folders]) {
    const b = el('button');
    b.setAttribute('role', 'menuitem');
    b.disabled = f === here || notes.has((f ? f + '/' : '') + baseName(path));
    b.innerHTML = `<span class="check">${f === here ? '✓' : ''}</span>`;
    b.append(el('span', { cls: 'label' }, f || 'Top level'));
    b.title = f || 'The top of the open folder';
    b.addEventListener('click', (e) => { e.stopPropagation(); closeMenu(); moveNote(path, f); });
    menu.append(b);
  }
  placeMenu(menu, at);
}

// The icon bar at the top right of the open note.
const noteBar = $('note-actions');
for (const a of NOTE_ACTIONS) {
  const b = el('button', { cls: 'icon-btn' + (a.danger ? ' danger' : '') });
  b.innerHTML = a.icon;
  const tip = a.label.replace('…', '');
  b.title = tip;
  b.setAttribute('aria-label', tip);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!sel) return;
    if (a.id === 'move' && document.querySelector('.menu')) return closeMenu();
    const r = b.getBoundingClientRect();
    runAction(a.id, sel, { x: r.right - 200, y: r.bottom + 4 });
  });
  noteBar.append(b);
}

let toastTimer = 0;
function toast(msg: string, ms = 2600) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (t.hidden = true), ms);
}

// ---------- Tooltips: the title-bar icons explain themselves on hover ----------

let tipFor: HTMLElement | null = null;
function showTip(target: HTMLElement) {
  const tip = $('tip');
  tipFor = target;
  tip.textContent = target.dataset.tip || '';
  tip.hidden = !tip.textContent || !!document.querySelector('.menu');
  if (tip.hidden) return;
  const r = target.getBoundingClientRect();
  const w = tip.offsetWidth;
  tip.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
  // Below the icon, or above it when it sits at the bottom of the window.
  const below = r.bottom + 8 + tip.offsetHeight < window.innerHeight;
  tip.style.top = `${below ? r.bottom + 8 : r.top - 8 - tip.offsetHeight}px`;
}
function hideTip() { tipFor = null; $('tip').hidden = true; }
for (const ev of ['mouseover', 'focusin'] as const) {
  document.addEventListener(ev, (e) => {
    const t = (e.target as Element).closest<HTMLElement>('[data-tip]');
    if (t && t !== tipFor) showTip(t);
    else if (!t && tipFor) hideTip();
  });
}
document.addEventListener('focusout', hideTip);
document.addEventListener('mousedown', hideTip);

// ---------- Welcome and tips: shown until a folder is open, then from the ? button or F1 ----------

function showWelcome(error = '') {
  closeMenu();
  search.close(); // its results act on the note this page covers
  $('welcome-msg').textContent = error;
  $('welcome-msg').hidden = !error;
  $('welcome-back').hidden = !root;
  $('welcome-open').className = root ? 'secondary' : 'primary';
  // The note underneath stays open, but can't be typed in or tabbed to.
  for (const covered of [document.querySelector<HTMLElement>('.doc')!, $('note-actions')]) covered.inert = true;
  $('welcome').hidden = false;
  $('welcome').scrollTop = 0;
  $('help-btn').setAttribute('aria-expanded', 'true');
  $('welcome').focus();
  renderTop();
}
/** Uncovers the note. Does nothing until a folder is open, since there is no note to show. */
function hideWelcome() {
  if (!root || $('welcome').hidden) return;
  for (const covered of [document.querySelector<HTMLElement>('.doc')!, $('note-actions')]) covered.inert = false;
  $('welcome').hidden = true;
  $('help-btn').setAttribute('aria-expanded', 'false');
  renderTop();
}
function toggleWelcome() {
  if ($('welcome').hidden) return showWelcome();
  if (!root) return;
  hideWelcome();
  view.focus();
}

// ---------- Rendering ----------

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { cls?: string } = {}, ...kids: (Node | string)[]) {
  const e = document.createElement(tag);
  const { cls, ...rest } = props;
  if (cls) e.className = cls;
  Object.assign(e, rest);
  e.append(...kids);
  return e;
}

const CHEVRON = '<svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M9 6l6 6-6 6"/></svg>';

function renderTop() {
  const fn = $('filename');
  if (!$('welcome').hidden && root) {
    fn.replaceChildren(el('span', { cls: 'name' }, 'Tips'));
    fn.title = 'Tips and shortcuts';
    fn.classList.remove('can-rename');
  } else if (sel) {
    const d = dirOf(sel);
    fn.replaceChildren(el('span', { cls: 'dir' }, d ? d + '/' : ''), el('span', { cls: 'name' }, baseName(sel)));
    fn.title = sel + '\nClick to rename the file';
    fn.classList.add('can-rename');
  } else {
    fn.replaceChildren(el('span', { cls: 'dir' }, root ? 'New note' : ''));
    fn.title = '';
    fn.classList.remove('can-rename');
  }
  $('note-actions').hidden = !sel;
  ($('back') as HTMLButtonElement).disabled = !hist.some((p) => notes.has(p) && p !== sel);
  $('v-preview').setAttribute('aria-pressed', String(!raw));
  $('v-raw').setAttribute('aria-pressed', String(raw));
  $('saved').hidden = !root;
  document.querySelectorAll<HTMLButtonElement>('#groupby button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.by === groupBy)));
}

/** Date, plus the file name when the note's title isn't its file name yet. */
function subtitle(n: Note, byFolder: boolean): HTMLElement[] {
  const when = el('span', {}, whenLabel(n.mtime));
  if (!byFolder) return [el('span', {}, n.path), when];
  return titleOf(n) === stemOf(n.path) ? [when] : [el('span', {}, baseName(n.path)), when];
}

let listFrame = 0;
let toldUnreadable = '';
function renderListSoon() {
  clearTimeout(listFrame);
  listFrame = window.setTimeout(renderList, 300);
}

let namingFolder = false;

function renderList() {
  search.changed();
  const list = $('list');
  const scroll = list.scrollTop;
  const byFolder = groupBy === 'folder';
  const frag = document.createDocumentFragment();
  if (byFolder && root && namingFolder) frag.append(folderInput());
  let empties = 0, hidden = 0;
  for (const g of groupNotes([...notes.values()], folders, groupBy)) {
    if (byFolder && g.folder && !g.notes.length) {
      empties++;
      if (hideEmpty && !justMade.has(g.folder)) { hidden++; continue; }
    }
    const open = !collapsed[g.key];
    const box = el('div', { cls: 'group' });
    const head = el('button', { cls: 'group-head' });
    head.setAttribute('aria-expanded', String(open));
    head.innerHTML = CHEVRON;
    head.append(el('span', { cls: 'label' }, g.label), el('span', { cls: 'n' }, String(g.notes.length)));
    head.addEventListener('click', () => { collapsed[g.key] = open; store.set('collapsed', JSON.stringify(collapsed)); renderList(); });
    box.append(head);
    if (byFolder) {
      box.addEventListener('dragover', (e) => { if (!dragPath) return; e.preventDefault(); e.dataTransfer!.dropEffect = 'move'; box.classList.add('drop'); });
      box.addEventListener('dragleave', (e) => { if (!box.contains(e.relatedTarget as Node)) box.classList.remove('drop'); });
      box.addEventListener('drop', (e) => { e.preventDefault(); box.classList.remove('drop'); if (dragPath) moveNote(dragPath, g.folder ?? ''); dragPath = null; });
    }
    if (open) {
      for (const n of g.notes) {
        const row = el('button', { cls: 'row', draggable: byFolder, title: n.path },
          el('span', { cls: 't' }, titleOf(n)),
          el('span', { cls: 's' }, ...subtitle(n, byFolder)));
        row.setAttribute('aria-current', String(n.path === sel));
        row.addEventListener('click', () => openNote(n.path));
        row.addEventListener('dragstart', (e) => { dragPath = n.path; e.dataTransfer!.effectAllowed = 'move'; e.dataTransfer!.setData('text/plain', n.path); });
        row.addEventListener('dragend', () => { dragPath = null; });
        row.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          const r = row.getBoundingClientRect();
          // The keyboard menu key reports (0, 0): open beside the row instead.
          showNoteMenu(n.path, e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.left + 24, y: r.bottom });
        });
        row.addEventListener('keydown', (e) => {
          if (e.key === 'F2') { e.preventDefault(); openNote(n.path); renameNote(n.path); }
          else if (e.key === 'Delete') { e.preventDefault(); deleteNote(n.path); }
        });
        box.append(row);
      }
      if (!g.notes.length) box.append(el('span', { cls: 'empty' }, 'Empty. Drag notes here.'));
    }
    frag.append(box);
  }
  // Folder tools beside Folder / Date / Tag: only when grouping by folder.
  $('folder-tools').hidden = !(byFolder && root);
  const toggle = $('empty-toggle');
  toggle.hidden = !empties;
  toggle.setAttribute('aria-pressed', String(hideEmpty));
  const tip = hideEmpty
    ? (hidden ? `Show ${hidden} hidden empty folder${hidden === 1 ? '' : 's'}` : 'Show empty folders')
    : `Hide ${empties} empty folder${empties === 1 ? '' : 's'}`;
  toggle.dataset.tip = tip;
  toggle.setAttribute('aria-label', tip);
  list.replaceChildren(frag);
  list.scrollTop = namingFolder ? 0 : scroll;
}

/** The name box for a new folder, at the top of the list. */
function folderInput() {
  const input = el('input', { cls: 'folder-input', placeholder: 'Folder name, then Enter' });
  input.setAttribute('aria-label', 'New folder name');
  let done = false;
  const finish = async (create: boolean) => {
    if (done) return; done = true; namingFolder = false;
    const name = input.value.trim().replace(/[\\:*?"<>|]/g, '').replace(/^\/+|\/+$/g, '');
    if (create && name && root) {
      justMade.add(name);
      await invoke('create_folder', { root, path: name }).catch((e) => setSaved('error', String(e)));
    }
    await refresh();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); });
  input.addEventListener('blur', () => finish(true));
  requestAnimationFrame(() => input.focus());
  return input;
}

// ---------- Switcher (Ctrl+P) ----------

let swItems: Note[] = [];
let swWords: string[] = [];
let swSel = 0;

function plainJumpLine(line: string): string {
  return line
    .replace(/^ {0,3}#{1,6}[ \t]+/, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~)([\s\S]+?)\1/g, '$2')
    .replace(/(^|[^\w])(\*|_)([^\s*_].*?)\2/g, '$1$3')
    .replace(/`([^`]+)`/g, '$1');
}

/** The lines around the best match, with the query words marked. */
function fillJumpPreview(note: Note | undefined, words: string[]) {
  const pre = $('sw-preview');
  pre.replaceChildren();
  if (!note) return;
  const lines = note.content.split('\n');
  let at = 0;
  if (words.length) {
    let best = 0, score = -1;
    lines.forEach((line, i) => {
      const l = line.toLowerCase();
      const s = words.reduce((n, w) => n + (l.includes(w) ? 1 : 0), 0);
      if (s > score) { score = s; best = i; }
    });
    if (score > 0) at = best;
  }
  const start = Math.max(0, at - 3);
  const slice = lines.slice(start, start + 16);
  const re = words.length ? new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'ig') : null;
  slice.forEach((line, i) => {
    if (i) pre.append(document.createTextNode('\n'));
    const shown = plainJumpLine(line);
    if (!re) { pre.append(document.createTextNode(shown)); return; }
    let last = 0;
    for (const m of shown.matchAll(re)) {
      const idx = m.index ?? 0;
      if (idx > last) pre.append(document.createTextNode(shown.slice(last, idx)));
      const mark = document.createElement('mark');
      mark.className = 'sw-hit';
      mark.textContent = m[0];
      pre.append(mark);
      last = idx + m[0].length;
    }
    if (last < shown.length) pre.append(document.createTextNode(shown.slice(last)));
  });
  const mark = pre.querySelector('mark');
  if (mark) {
    const delta = mark.getBoundingClientRect().top - pre.getBoundingClientRect().top;
    pre.scrollTop += delta - pre.clientHeight / 3;
  }
}

function openSwitcher() {
  if (!root) return;
  $('switcher').hidden = false;
  const q = $('sw-q') as HTMLInputElement;
  q.value = '';
  swSel = 0;
  renderSwitcher();
  q.focus();
}
// ---------- Search (sidebar): this note or every note ----------

const search = createSearch({
  notes: () => [...notes.values()],
  current: () => sel,
  body: (path) => (path === sel || !path ? view.state.doc.toString() : contentOf(path)),
  title: (path) => (path === sel || !path ? titleOf({ path: path ?? '', content: view.state.doc.toString(), mtime: 0 }) : titleOf(notes.get(path)!)),
  open: (path) => openNote(path),
  view,
  shown: (on) => document.querySelector('.side')!.classList.toggle('searching', on),
});

/** Ctrl+F / Ctrl+Shift+F: starts from the selected text when it is a short single line. */
function openSearch(scope: 'note' | 'all') {
  if (!root) return;
  hideWelcome();
  const { from, to } = view.state.selection.main;
  const picked = view.hasFocus && to > from && to - from <= 100 ? view.state.sliceDoc(from, to) : '';
  const text = picked && !picked.includes('\n') ? (/\s/.test(picked.trim()) ? `"${picked.trim()}"` : picked.trim()) : undefined;
  search.show(scope, text);
}
$('search-btn').addEventListener('click', () => (search.isOpen() ? search.close() : openSearch('all')));

function closeSwitcher() { $('switcher').hidden = true; view.focus(); }

function renderSwitcher() {
  const words = ($('sw-q') as HTMLInputElement).value.toLowerCase().split(/\s+/).filter(Boolean);
  swWords = words;
  swItems = [...notes.values()]
    .filter((n) => words.every((w) => n.path.toLowerCase().includes(w) || n.content.toLowerCase().includes(w)))
    .map((n) => ({ n, named: words.every((w) => (n.path + ' ' + titleOf(n)).toLowerCase().includes(w)) }))
    .sort((a, b) => Number(b.named) - Number(a.named) || b.n.mtime - a.n.mtime) // name matches first, then newest
    .map((x) => x.n)
    .slice(0, 200);
  swSel = Math.min(swSel, Math.max(0, swItems.length - 1));
  const list = $('sw-list');
  list.replaceChildren(...swItems.map((n, i) => {
    const b = el('button', { cls: 'sw-item' }, el('span', { cls: 't' }, titleOf(n)), el('span', { cls: 's' }, el('span', {}, n.path), el('span', {}, whenLabel(n.mtime))));
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(i === swSel));
    b.addEventListener('mouseenter', () => { swSel = i; markSwitcher(); });
    b.addEventListener('click', () => { closeSwitcher(); openNote(n.path); });
    return b;
  }));
  if (!swItems.length) list.append(el('div', { cls: 'sw-none' }, 'No notes match.'));
  markSwitcher();
}
function markSwitcher() {
  $('sw-list').querySelectorAll('.sw-item').forEach((b, i) => b.setAttribute('aria-selected', String(i === swSel)));
  $('sw-list').querySelectorAll('.sw-item')[swSel]?.scrollIntoView({ block: 'nearest' });
  fillJumpPreview(swItems[swSel], swWords);
}

$('sw-q').addEventListener('input', () => { swSel = 0; renderSwitcher(); });
$('sw-q').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); swSel = Math.min(swSel + 1, swItems.length - 1); markSwitcher(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); swSel = Math.max(swSel - 1, 0); markSwitcher(); }
  else if (e.key === 'Enter') { e.preventDefault(); const n = swItems[swSel]; if (n) { closeSwitcher(); openNote(n.path); } }
  else if (e.key === 'Escape') { e.preventDefault(); closeSwitcher(); }
});
$('switcher').addEventListener('mousedown', (e) => { if (e.target === $('switcher')) closeSwitcher(); });

// ---------- Wiring ----------

$('back').addEventListener('click', back);
$('jump').addEventListener('click', openSwitcher);
$('v-preview').addEventListener('click', () => setRaw(false));
$('v-raw').addEventListener('click', () => setRaw(true));
$('folder').addEventListener('click', (e) => { e.stopPropagation(); folderMenu(); });
$('welcome-open').addEventListener('click', pickFolder);
$('welcome-back').addEventListener('click', toggleWelcome);
$('help-btn').addEventListener('click', toggleWelcome);
$('new-note').addEventListener('click', () => root && openNote(null));
$('filename').addEventListener('click', () => { if (sel) renameNote(sel); });
document.querySelectorAll<HTMLButtonElement>('#groupby button').forEach((b) => b.addEventListener('click', () => {
  groupBy = b.dataset.by as GroupBy;
  store.set('groupBy', groupBy);
  namingFolder = false;
  renderTop();
  renderList();
}));
$('new-folder').addEventListener('click', () => { if (namingFolder) return; namingFolder = true; renderList(); });
$('empty-toggle').addEventListener('click', () => {
  hideEmpty = !hideEmpty;
  store.set('hideEmptyFolders', hideEmpty ? '1' : '0');
  justMade.clear();
  renderList();
});

window.addEventListener('keydown', (e) => {
  if (zoom.onKey(e)) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === 'p') { e.preventDefault(); openSwitcher(); }
  else if (mod && k === 'f') { e.preventDefault(); openSearch(e.shiftKey || !sel ? 'all' : 'note'); }
  else if (e.key === 'F1') { e.preventDefault(); if ($('switcher').hidden && !document.querySelector('.modal')) toggleWelcome(); }
  else if (e.key === 'Escape' && root && !$('welcome').hidden && $('switcher').hidden
    && !document.querySelector('.menu, .modal') && !(e.target as Element).closest('input')) { e.preventDefault(); toggleWelcome(); }
  else if (e.key === 'F3') { e.preventDefault(); search.step(e.shiftKey ? -1 : 1); }
  else if (mod && k === 'n') { e.preventDefault(); if (root) openNote(null); }
  else if (mod && k === 'e') { e.preventDefault(); setRaw(!raw); }
  else if (mod && k === 'o') { e.preventDefault(); pickFolder(); }
  else if (mod && k === 's') { e.preventDefault(); if (sync.isRepo()) sync.syncNow(); else flushSave(); }
  else if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); back(); }
  else if (e.key === 'F2' && root && !(e.target as Element).closest('.modal, .row')) { e.preventDefault(); editName(); }
}, true);

window.addEventListener('blur', flushSave);

// ---------- Settings menu (the gear in the sidebar corner): zoom and color theme ----------

function setTheme(t: Theme) {
  theme = t;
  store.set('theme', t.name);
  applyTheme(t);
}
function closeMenu() { document.querySelector('.menu')?.remove(); }
function saveCustomThemes() { store.set('customThemes', JSON.stringify(customThemes)); }
async function addVsCodeTheme() {
  const path = await openDialog({ title: 'Choose a VS Code color theme', filters: [{ name: 'VS Code theme', extensions: ['json'] }] });
  if (typeof path !== 'string') return;
  try {
    const t = await loadVsCodeTheme(path, (p) => invoke<string>('read_theme_file', { path: p }));
    if (builtInThemes.some((b) => b.name === t.name)) t.name += ' (VS Code)';
    for (const list of [customThemes, themes]) {
      const i = list.findIndex((x) => x.name === t.name);
      if (i >= 0) list.splice(i, 1);
    }
    customThemes.push(t);
    themes.push(t);
    saveCustomThemes();
    setTheme(t);
  } catch (err) {
    alert(`Couldn't load that theme.\n\n${err instanceof Error ? err.message : err}`);
  }
}
function removeTheme(t: Theme) {
  customThemes.splice(customThemes.indexOf(t), 1);
  themes.splice(themes.indexOf(t), 1);
  saveCustomThemes();
  if (theme === t) setTheme(builtInThemes.find((b) => b.type === t.type) ?? builtInThemes[0]);
}
/** "Text  −  110%  +": steps the zoom without closing the menu; the percentage resets it. */
function zoomRow(kind: ZoomKind, label: string, keys: string) {
  const row = document.createElement('div');
  row.className = 'menu-zoom';
  row.title = keys;
  const out = document.createElement('output');
  const mk = (text: string, aria: string, run: () => void) => {
    const b = document.createElement('button');
    b.textContent = text;
    b.setAttribute('aria-label', aria);
    b.addEventListener('click', (e) => { e.stopPropagation(); run(); });
    return b;
  };
  const show = () => { out.textContent = pct(zoom.get(kind)); };
  out.title = 'Reset to 100%';
  out.addEventListener('click', (e) => { e.stopPropagation(); zoom.reset(kind); });
  row.append(
    Object.assign(document.createElement('span'), { className: 'label', textContent: label }),
    mk('−', `Smaller ${label.toLowerCase()}`, () => zoom.step(kind, -1)),
    out,
    mk('+', `Larger ${label.toLowerCase()}`, () => zoom.step(kind, 1)),
  );
  show();
  const off = zoom.onChange(show);
  new MutationObserver((_, mo) => { if (!row.isConnected) { off(); mo.disconnect(); } }).observe(document.body, { childList: true });
  return row;
}
function menuItem(label: string, onClick: () => void, checked?: boolean) {
  const b = document.createElement('button');
  b.setAttribute('role', checked === undefined ? 'menuitem' : 'menuitemradio');
  if (checked !== undefined) b.setAttribute('aria-checked', String(checked));
  b.innerHTML = `<span class="check">${checked ? '✓' : ''}</span>`;
  const text = document.createElement('span');
  text.className = 'label';
  text.textContent = label;
  b.append(text);
  b.addEventListener('click', () => { closeMenu(); onClick(); });
  return b;
}
// "Start with Windows": a sign-in entry that starts Tachypad hidden in the tray. null outside the app.
let startsWithWindows: boolean | null = null;
if (inTauri) invoke<boolean>('plugin:autostart|is_enabled').then((v) => (startsWithWindows = v), () => {});
async function setStartWithWindows(on: boolean) {
  try {
    await invoke(on ? 'plugin:autostart|enable' : 'plugin:autostart|disable');
    startsWithWindows = on;
    toast(on ? 'Tachypad will start in the tray when you sign in.' : 'Tachypad won’t start when you sign in.');
  } catch (e) {
    toast(`Could not change Start with Windows: ${e}`);
  }
}

$('settings-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  if (document.querySelector('.menu')) return closeMenu();
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = '<div class="menu-head">Zoom</div>';
  menu.append(zoomRow('text', 'Text', 'Ctrl + / Ctrl − / Ctrl 0'), zoomRow('ui', 'Interface', 'Ctrl Shift + / Ctrl Shift − / Ctrl Shift 0'));
  menu.append(Object.assign(document.createElement('div'), { className: 'menu-sep' }));
  menu.append(Object.assign(document.createElement('div'), { className: 'menu-head', textContent: 'Color theme' }));
  for (const t of themes) {
    const b = menuItem(t.name, () => setTheme(t), t === theme);
    if (customThemes.includes(t)) {
      const x = document.createElement('span');
      x.className = 'menu-x';
      x.title = `Remove ${t.name}`;
      x.setAttribute('aria-label', `Remove ${t.name}`);
      x.textContent = '×';
      x.addEventListener('click', (ev) => { ev.stopPropagation(); closeMenu(); removeTheme(t); });
      b.append(x);
    }
    menu.append(b);
  }
  menu.append(Object.assign(document.createElement('div'), { className: 'menu-sep' }));
  menu.append(menuItem('Add VS Code theme…', addVsCodeTheme));
  if (startsWithWindows !== null) {
    menu.append(Object.assign(document.createElement('div'), { className: 'menu-sep' }));
    const on = startsWithWindows;
    const b = menuItem('Start with Windows', () => setStartWithWindows(!on), on);
    b.title = 'Start Tachypad in the tray when you sign in to Windows';
    menu.append(b);
  }
  document.body.append(menu);
  const r = $('settings-btn').getBoundingClientRect();
  menu.style.left = `${Math.max(8, r.right - menu.offsetWidth)}px`; // right edge lines up with the gear
  menu.style.bottom = `${window.innerHeight - r.top + 6}px`;
  wireMenuKeys(menu);
  (menu.querySelector('[aria-checked="true"]') as HTMLElement | null)?.focus();
});
document.addEventListener('click', (e) => { if (!(e.target as Element).closest('.menu')) closeMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

// ---------- Sidebar resize ----------

const SIDE_MIN = 200, SIDE_MAX = 560, SIDE_DEFAULT = 280;
const setSideWidth = (w: number) => {
  w = Math.round(Math.min(SIDE_MAX, Math.max(SIDE_MIN, w)));
  document.documentElement.style.setProperty('--side-w', `${w}px`);
  return w;
};
setSideWidth(Number(store.get('sideWidth')) || SIDE_DEFAULT);
const handle = $('side-resize');
handle.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  handle.setPointerCapture(e.pointerId);
  handle.classList.add('active');
  document.body.classList.add('resizing');
  const left = document.querySelector('.side')!.getBoundingClientRect().left;
  const move = (ev: PointerEvent) => setSideWidth(ev.clientX - left);
  const up = (ev: PointerEvent) => {
    store.set('sideWidth', String(setSideWidth(ev.clientX - left)));
    handle.classList.remove('active');
    document.body.classList.remove('resizing');
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', up);
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', up);
});
handle.addEventListener('dblclick', () => store.set('sideWidth', String(setSideWidth(SIDE_DEFAULT))));

// Window controls: the app draws its own title bar (decorations are off in tauri.conf.json).
const appWindow = getCurrentWindow();
// Closing hides to the tray; Quit in the tray menu exits (after saving here).
appWindow.onCloseRequested(async (e) => { e.preventDefault(); await flushSave(); await appWindow.hide(); });
listen('quit-requested', async () => { await flushSave(); invoke('quit_app'); });
// Ctrl+Alt+J from anywhere, or New note in the tray menu.
listen('quick-note', () => { closeMenu(); if (!$('switcher').hidden) closeSwitcher(); if (root) openNote(null); });
invoke<string | null>('hotkey_error').then((msg) => { if (msg) toast(msg, 8000); });
$('w-min').addEventListener('click', () => appWindow.minimize());
$('w-max').addEventListener('click', () => appWindow.toggleMaximize());
$('w-close').addEventListener('click', () => appWindow.close());
const MAX_ICON = '<svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10"><rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor"/></svg>';
const RESTORE_ICON = '<svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10"><rect x="0.5" y="2.5" width="7" height="7" fill="none" stroke="currentColor"/><path d="M2.5 2.5V0.5h7v7h-2" fill="none" stroke="currentColor"/></svg>';
async function syncMaxButton() {
  const max = await appWindow.isMaximized();
  const b = $('w-max');
  b.innerHTML = max ? RESTORE_ICON : MAX_ICON;
  b.setAttribute('aria-label', max ? 'Restore' : 'Maximize');
  b.title = max ? 'Restore' : 'Maximize';
}
let placingWindow = false;
appWindow.onResized(() => { syncMaxButton(); rememberWindow(); });
if (typeof appWindow.onMoved === 'function') appWindow.onMoved(() => { rememberWindow(); });
syncMaxButton();
restoreWindow();

async function rememberWindow() {
  if (placingWindow || typeof appWindow.outerSize !== 'function') return;
  try {
    const pos = await appWindow.outerPosition();
    const size = await appWindow.outerSize();
    store.set('window', JSON.stringify({ x: pos.x, y: pos.y, w: size.width, h: size.height }));
  } catch { /* the browser demo has no window geometry */ }
}
async function restoreWindow() {
  if (typeof appWindow.setSize !== 'function' || typeof appWindow.outerSize !== 'function') return;
  const raw = store.get('window');
  if (!raw) return;
  try {
    const s = JSON.parse(raw) as { x: number; y: number; w: number; h: number };
    if (![s.w, s.h].every((n) => Number.isFinite(n) && n >= 200) || ![s.x, s.y].every((n) => Number.isFinite(n))) return;
    placingWindow = true;
    await appWindow.setSize(new PhysicalSize(s.w, s.h));
    await appWindow.setPosition(new PhysicalPosition(s.x, s.y));
    await invoke('fit_window');
  } catch { /* a saved position from another screen is discarded */ }
  placingWindow = false;
}

document.body.classList.toggle('raw', raw);
renderTop();
/** Opens a folder, or a .md file (in the open folder if it's inside it, else in its own folder). */
async function openPath(path: string) {
  const norm = (p: string) => p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  if (!/\.md$/i.test(path)) {
    if (!root || norm(root) !== norm(path)) await loadFolder(path);
    return;
  }
  const inRoot = root && norm(path).startsWith(norm(root) + '\\');
  const folder = inRoot ? root! : path.replace(/[\\/][^\\/]*$/, '');
  if (!inRoot) await loadFolder(folder);
  const rel = path.slice(folder.length + 1).replace(/\\/g, '/');
  if (notes.has(rel)) openNote(rel);
}
listen<string>('open-path', (e) => openPath(e.payload));

(inTauri ? invoke<string | null>('launch_path').catch(() => null) : Promise.resolve(null)).then((launch) => {
  const last = store.get('root');
  if (launch) openPath(launch);
  else if (last) loadFolder(last);
  else showWelcome();
});

// Lets the browser test page reach the editor; dropped from production builds.
if (import.meta.env.DEV) (window as unknown as { tachypadView: EditorView }).tachypadView = view;

watchForUpdate({ inTauri, onError: (msg) => toast(msg) });
