// Git sync for the open folder: one title-bar icon with a small menu.
// Shown only when the folder is inside a git repository. Sync = commit the
// notes and attachments, pull, push (see src-tauri/src/git.rs). Auto-sync is off by
// default and set per folder, since a folder might sit inside a repo that
// shouldn't receive automatic commits.

import { invoke } from '@tauri-apps/api/core';

interface GitStatus {
  repo: boolean; gitMissing: boolean; branch: string; upstream: boolean; hasRemote: boolean;
  changed: number; ahead: number; behind: number; toPull: number; toPush: number; busy: boolean;
  repoName: string; remoteHost: string;
}
interface SyncResult { committed: number; pushed: boolean; conflicts: string[] }

export interface SyncHost {
  root: () => string | null;
  notePaths: () => string[];
  flushSave: () => Promise<void>;
  /** Re-read the folder after a sync changed files on disk. */
  reload: () => Promise<void>;
  openNote: (path: string) => void;
  /** Shows a short message, used for sync errors. */
  notify: (msg: string) => void;
}

const AUTO_DELAY = 60_000;   // sync this long after the last save
const STALE = 2 * 60_000;    // on focus, fetch or sync if older than this
const isConflictCopy = (p: string) => / \(conflict \d{4}-\d{2}-\d{2}( \d+)?\)\.md$/i.test(p);

export function createSync(host: SyncHost) {
  const btn = document.getElementById('sync') as HTMLButtonElement;
  const repoEl = document.getElementById('sync-repo')!;
  let status: GitStatus | null = null;
  let syncing = false;
  let error: string | null = null;
  let lastSync = 0;
  let lastFetch = 0;
  let autoTimer = 0;
  let statusTimer = 0;

  const autoKey = () => 'tachdown.autoSync:' + host.root();
  const auto = () => localStorage.getItem(autoKey()) === '1';
  const conflicts = () => host.notePaths().filter(isConflictCopy).sort();
  const active = () => !!host.root() && !!status?.repo;
  /** "tw113/notes on GitHub, branch main" */
  const where = () => !status ? '' : [
    status.repoName + (status.remoteHost ? ` on ${status.remoteHost}` : ' (local only)'),
    status.branch && `branch ${status.branch}`,
  ].filter(Boolean).join(', ');

  const changes = (n: number, verb: string) => `${n} change${n === 1 ? '' : 's'} ${verb}`;
  /** Pull and push, each on its own line, and only the side that has something waiting. */
  function pendingLines() {
    if (!status) return [];
    const lines: string[] = [];
    if (status.toPull) lines.push(changes(status.toPull, 'to pull'));
    if (status.toPush) lines.push(changes(status.toPush, status.hasRemote ? 'to push' : 'to commit'));
    return lines;
  }
  /** The icon's shape says the state; arrows in the ring say which way changes are waiting; the tooltip has the counts. */
  function render() {
    btn.hidden = !active();
    if (!active() || !status) return;
    const conf = conflicts().length;
    const lines = pendingLines();
    let kind = '', tip: string;
    if (syncing) { kind = 'busy'; tip = 'Syncing: committing, pulling and pushing'; }
    else if (error) { kind = 'warn'; tip = 'Sync failed\n' + error; }
    else if (status.busy) { kind = 'warn'; tip = 'A merge or rebase is unfinished. Finish it in a terminal.'; }
    else if (conf) { kind = 'warn'; tip = `${conf} conflict${conf === 1 ? '' : 's'}: notes edited on two machines. Both versions were kept; merge them and delete the copy.`; }
    else if (lines.length) { kind = 'pend'; tip = lines.join('\n'); }
    else if (!status.hasRemote) { tip = 'Committed (no remote)'; }
    else { tip = 'Synced' + (lastSync ? ` ${ago(lastSync)}` : ''); }
    const waiting = kind === 'pend';
    // Waiting changes: a hollow ring with a down arrow to pull, an up arrow to push, or both.
    btn.className = 'stat sync-btn ' + kind
      + (waiting ? ' counted' : '')
      + (waiting && status.toPull ? ' pull' : '')
      + (waiting && status.toPush ? ' push' : '');
    repoEl.textContent = status.repoName.split('/').pop() || 'Repository';
    btn.dataset.tip = `${tip}\n${where()}`;
    btn.setAttribute('aria-label', `Sync: ${tip.replace(/\n/g, ', ')}`);
  }

  async function update(fetch = false) {
    const root = host.root();
    if (!root) { status = null; render(); return; }
    if (fetch) lastFetch = Date.now();
    const s = await invoke<GitStatus>('git_status', { root, fetch });
    if (root === host.root()) { status = s; render(); }
  }
  const updateSoon = () => { clearTimeout(statusTimer); statusTimer = window.setTimeout(() => update(), 400); };

  async function syncNow() {
    const root = host.root();
    if (!root || !status?.repo || syncing) return;
    clearTimeout(autoTimer);
    await host.flushSave();
    syncing = true;
    render();
    try {
      const res = await invoke<SyncResult>('git_sync', { root });
      error = null;
      lastSync = lastFetch = Date.now();
      await host.reload();
      if (res.conflicts.length) host.openNote(res.conflicts[0]);
    } catch (err) {
      error = String(err);
      host.notify('Sync failed: ' + error);
    } finally {
      syncing = false;
    }
    await update();
  }

  function scheduleAuto() {
    clearTimeout(autoTimer);
    if (auto() && active()) autoTimer = window.setTimeout(syncNow, AUTO_DELAY);
  }

  function openMenu() {
    document.querySelector('.menu')?.remove();
    if (!status) return;
    const menu = document.createElement('div');
    menu.className = 'menu sync-menu';
    menu.setAttribute('role', 'menu');
    const head = document.createElement('div');
    head.className = 'menu-repo';
    head.append(
      Object.assign(document.createElement('div'), { className: 'name', textContent: status.repoName || 'Repository' }),
      Object.assign(document.createElement('div'), {
        className: 'where',
        textContent: [status.remoteHost || 'No remote', status.branch && `branch ${status.branch}`].filter(Boolean).join(', '),
      }),
    );
    menu.append(head);
    const info = document.createElement('div');
    info.className = 'menu-info' + (error ? ' warn' : '');
    const lines = pendingLines();
    info.textContent = error ?? (syncing ? 'Syncing…' : lines.length ? lines.join('\n') : lastSync ? `Last synced ${ago(lastSync)}.` : !status.hasRemote ? 'No remote: sync only commits.' : 'Commits your notes and pasted images, pulls, then pushes.');
    menu.append(info);
    const item = (text: string, onClick: () => void, opts: { checked?: boolean; kbd?: string } = {}) => {
      const b = document.createElement('button');
      b.setAttribute('role', opts.checked === undefined ? 'menuitem' : 'menuitemcheckbox');
      if (opts.checked !== undefined) b.setAttribute('aria-checked', String(opts.checked));
      b.innerHTML = `<span class="check">${opts.checked ? '✓' : ''}</span>`;
      const l = document.createElement('span');
      l.className = 'label';
      l.textContent = text;
      b.append(l);
      if (opts.kbd) b.append(Object.assign(document.createElement('kbd'), { textContent: opts.kbd }));
      b.addEventListener('click', () => { menu.remove(); onClick(); });
      menu.append(b);
      return b;
    };
    const now = item('Sync now', syncNow, { kbd: 'Ctrl+S' });
    if (syncing || status.busy) now.disabled = true;
    item('Sync automatically', () => {
      localStorage.setItem(autoKey(), auto() ? '0' : '1');
      if (auto()) syncNow(); else clearTimeout(autoTimer);
    }, { checked: auto() });
    const conf = conflicts();
    if (conf.length) {
      menu.append(Object.assign(document.createElement('div'), { className: 'menu-sep' }));
      for (const p of conf.slice(0, 8)) item(p, () => host.openNote(p));
    }
    document.body.append(menu);
    const r = btn.getBoundingClientRect();
    menu.style.left = `${r.left}px`;
    menu.style.bottom = `${window.innerHeight - r.top + 6}px`;
    (menu.querySelector('button:not(:disabled)') as HTMLElement | null)?.focus();
  }

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (document.querySelector('.sync-menu')) document.querySelector('.sync-menu')!.remove();
    else openMenu();
  });

  window.addEventListener('focus', () => {
    if (!active() || syncing) return;
    if (auto() && Date.now() - lastSync > STALE) syncNow();
    else if (Date.now() - lastFetch > STALE) update(true);
  });

  return {
    /** A folder was opened: check for a repo, fetch, and sync if auto-sync is on. */
    async opened() {
      status = null; error = null; lastSync = 0; clearTimeout(autoTimer);
      render();
      await update(true);
      if (auto() && active()) syncNow();
    },
    /** A note was saved by Tachypad. */
    saved() { if (!active()) return; updateSoon(); scheduleAuto(); },
    /** Files changed on disk (another app, or a pull). */
    changed() { if (active() && !syncing) updateSoon(); },
    syncNow,
    isSyncing: () => syncing,
    isRepo: active,
  };
}

function ago(t: number) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : new Date(t).toLocaleDateString();
}
