// Actions on a single note, shared by the sidebar's right-click menu and the
// icon bar at the top right of the open note. The work itself lives in main.ts,
// which owns the notes; this file holds the list, the link format and the delete
// confirmation.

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
  { id: 'rename', label: 'Rename…', icon: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>') },
  { id: 'move', label: 'Move to…', icon: svg('<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M10 13h6M13.5 10.5L16 13l-2.5 2.5"/>') },
  { id: 'duplicate', label: 'Duplicate', icon: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>') },
  { id: 'copyLink', label: 'Copy link', icon: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>') },
  { id: 'reveal', label: 'Show in Explorer', icon: svg('<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>') },
  { id: 'delete', label: 'Delete…', danger: true, icon: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>') },
];

/** A Markdown link to the note, relative to the folder root (resolves from any note). */
export const noteLink = (path: string, title: string) =>
  `[${title.replace(/[[\]]/g, '')}](${encodeURI(path)})`;

// ---------- Confirm dialog (themed, in-app) ----------

function confirmBox(opts: { title: string; message: string; ok: string }): Promise<boolean> {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'modal-back';
    const box = document.createElement('div');
    box.className = 'modal';
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', opts.title);
    const h = document.createElement('h2');
    h.textContent = opts.title;
    const p = document.createElement('p');
    p.textContent = opts.message;
    const row = document.createElement('div');
    row.className = 'modal-btns';
    const cancel = document.createElement('button');
    cancel.textContent = 'Cancel';
    const ok = document.createElement('button');
    ok.textContent = opts.ok;
    ok.className = 'danger';
    row.append(cancel, ok);
    box.append(h, p, row);
    back.append(box);
    document.body.append(back);

    const prev = document.activeElement as HTMLElement | null;
    const close = (v: boolean) => { back.remove(); prev?.focus(); resolve(v); };
    ok.addEventListener('click', () => close(true));
    cancel.addEventListener('click', () => close(false));
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(false); });
    box.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(false); }
    });
    requestAnimationFrame(() => cancel.focus());
  });
}

export const confirmDelete = (name: string) =>
  confirmBox({
    title: `Delete “${name}”?`,
    message: 'The file goes to the Recycle Bin, so you can restore it from there.',
    ok: 'Delete',
  });

/** Asks for a new file name (without `.md`). Resolves to the typed stem, or null if cancelled. */
export function promptRename(current: string, problem: (stem: string) => string | null): Promise<string | null> {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'modal-back';
    const box = document.createElement('div');
    box.className = 'modal';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Rename file');
    const h = document.createElement('h2');
    h.textContent = 'Rename file';
    const p = document.createElement('p');
    p.textContent = 'The heading stays as it is. Only the file name changes.';
    const input = document.createElement('input');
    input.value = current;
    input.setAttribute('aria-label', 'File name');
    input.spellcheck = false;
    const err = document.createElement('div');
    err.className = 'modal-err';
    err.setAttribute('role', 'status');
    const row = document.createElement('div');
    row.className = 'modal-btns';
    const cancel = document.createElement('button');
    cancel.textContent = 'Cancel';
    const ok = document.createElement('button');
    ok.textContent = 'Rename';
    ok.className = 'primary-sm';
    row.append(cancel, ok);
    box.append(h, p, input, err, row);
    back.append(box);
    document.body.append(back);

    const prev = document.activeElement as HTMLElement | null;
    const close = (v: string | null) => { back.remove(); prev?.focus(); resolve(v); };
    const stem = () => input.value.replace(/\.md$/i, '').replace(/\s+/g, ' ').trim();
    const submit = () => {
      const v = stem();
      const msg = problem(v);
      if (msg) { err.textContent = msg; input.focus(); return; }
      close(v);
    };
    ok.addEventListener('click', submit);
    cancel.addEventListener('click', () => close(null));
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(null); });
    input.addEventListener('input', () => { err.textContent = ''; });
    box.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(null); }
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
    });
    requestAnimationFrame(() => { input.focus(); input.select(); });
  });
}
