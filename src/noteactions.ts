// Actions on a single note, shared by the sidebar's right-click menu and the
// icon bar at the top right of the open note. The work itself lives in main.ts,
// which owns the notes; this file holds the list, the naming rules and the small
// in-app dialogs they need.

import { baseName, dirOf } from './notes';

export type ActionId = 'rename' | 'move' | 'duplicate' | 'copyLink' | 'reveal' | 'delete';

export interface NoteAction {
  id: ActionId;
  label: string;
  icon: string;
  key?: string;
  danger?: boolean;
}

const svg = (d: string) =>
  `<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

export const NOTE_ACTIONS: NoteAction[] = [
  { id: 'rename', label: 'Rename…', key: 'F2', icon: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>') },
  { id: 'move', label: 'Move to…', icon: svg('<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M10 13h6M13.5 10.5L16 13l-2.5 2.5"/>') },
  { id: 'duplicate', label: 'Duplicate', icon: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>') },
  { id: 'copyLink', label: 'Copy link', icon: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>') },
  { id: 'reveal', label: 'Show in Explorer', icon: svg('<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>') },
  { id: 'delete', label: 'Delete…', danger: true, icon: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>') },
];

/** File name without the .md, for the rename box. */
export const stem = (path: string) => baseName(path).replace(/\.md$/i, '');

/** The path a note gets when renamed to `name`, or an error message. */
export function renamedPath(path: string, name: string): { path: string } | { error: string } {
  const clean = name.trim().replace(/\.md$/i, '').trim();
  if (!clean) return { error: 'Enter a name.' };
  if (/[\\/:*?"<>|]/.test(clean)) return { error: 'A name can’t contain \\ / : * ? " < > |' };
  if (/^\.+$/.test(clean) || clean.endsWith('.') || clean.endsWith(' ')) return { error: 'That isn’t a valid file name.' };
  const dir = dirOf(path);
  return { path: (dir ? dir + '/' : '') + clean + '.md' };
}

/** "plan.md" -> "plan copy.md", then "plan copy 2.md", … */
export function duplicatePath(path: string, taken: (p: string) => boolean): string {
  const dir = dirOf(path);
  const base = (dir ? dir + '/' : '') + stem(path) + ' copy';
  let p = base + '.md';
  for (let i = 2; taken(p); i++) p = `${base} ${i}.md`;
  return p;
}

/** A Markdown link to the note, relative to the folder root (resolves from any note). */
export const noteLink = (path: string, title: string) =>
  `[${title.replace(/[[\]]/g, '')}](${encodeURI(path)})`;

// ---------- Dialogs (themed, in-app) ----------

interface DialogOpts {
  title: string;
  message?: string;
  ok: string;
  danger?: boolean;
  input?: { value: string; validate: (v: string) => string | null };
}

function dialog(opts: DialogOpts): Promise<string | null> {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'modal-back';
    const box = document.createElement('div');
    box.className = 'modal';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', opts.title);
    const h = document.createElement('h2');
    h.textContent = opts.title;
    box.append(h);
    if (opts.message) {
      const p = document.createElement('p');
      p.textContent = opts.message;
      box.append(p);
    }
    let input: HTMLInputElement | null = null;
    const err = document.createElement('div');
    err.className = 'modal-err';
    if (opts.input) {
      input = document.createElement('input');
      input.value = opts.input.value;
      input.spellcheck = false;
      input.setAttribute('aria-label', opts.title);
      box.append(input, err);
    }
    const row = document.createElement('div');
    row.className = 'modal-btns';
    const cancel = document.createElement('button');
    cancel.textContent = 'Cancel';
    const ok = document.createElement('button');
    ok.textContent = opts.ok;
    ok.className = opts.danger ? 'danger' : 'primary-sm';
    row.append(cancel, ok);
    box.append(row);
    back.append(box);
    document.body.append(back);

    const prev = document.activeElement as HTMLElement | null;
    const close = (v: string | null) => {
      back.remove();
      prev?.focus();
      resolve(v);
    };
    const submit = () => {
      if (!input) return close('');
      const msg = opts.input!.validate(input.value);
      if (msg) { err.textContent = msg; input.focus(); return; }
      close(input.value);
    };
    ok.addEventListener('click', submit);
    cancel.addEventListener('click', () => close(null));
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(null); });
    box.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(null); }
      else if (e.key === 'Enter') { e.preventDefault(); submit(); }
    });
    input?.addEventListener('input', () => (err.textContent = ''));
    requestAnimationFrame(() => {
      if (input) { input.focus(); input.select(); } else ok.focus();
    });
  });
}

export const askName = (title: string, value: string, validate: (v: string) => string | null) =>
  dialog({ title, ok: 'Rename', input: { value, validate } });

export const confirmDelete = async (name: string) =>
  (await dialog({
    title: `Delete “${name}”?`,
    message: 'The file goes to the Recycle Bin, so you can restore it from there.',
    ok: 'Delete',
    danger: true,
  })) !== null;
