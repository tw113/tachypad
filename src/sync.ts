// Git sync for the open folder: one title-bar icon with a small menu.
// Shown only when the folder is inside a git repository. Sync = commit the
// notes folder, pull, push (see src-tauri/src/git.rs). Auto-sync is off by
// default and set per folder, since a folder might sit inside a repo that
// shouldn't receive automatic commits.

import { invoke } from '@tauri-apps/api/core';

interface GitStatus {
  repo: boolean; gitMissing: boolean; branch: string; upstream: boolean; hasRemote: boolean;
  changed: number; ahead: number; behind: number; busy: boolean;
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
  const countEl = document.getElementById('sync-count')!;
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

  /** The icon's color says the state; a number inside it counts what is waiting; the tooltip has the words. */
  function render() {
    btn.hidden = !active();
    if (!active() || !status) return;
    const conf = conflicts().length;
    let kind = '', tip: string, count = 0;
    if (syncing) { kind = 'busy'; tip = 'Syncing: committing, pulling and pushing'; }
    else if (error) { kind = 'warn'; tip = 'Sync failed\n' + error; }
    else if (status.busy) { kind = 'warn'; tip = 'A merge or rebase is unfinished. Finish it in a terminal.'; }
    else if (conf) { kind = 'warn'; count = conf; tip = `${conf} conflict${conf === 1 ? '' : 's'}: notes edited on two machines. Both versions were kept; merge them and delete the copy.`; }
    else if (!status.hasRemote) { kind = status.changed ? 'pend' : ''; count = status.changed; tip = status.changed ? `${status.changed} change${status.changed === 1 ? '' : 's'} to commit (no remote)` : 'Committed (no remote)'; }
    else if (status.changed) { kind = 'pend'; count = status.changed; tip = `${status.changed} change${status.changed === 1 ? '' : 's'} not synced yet`; }
    else if (status.ahead) { kind = 'pend'; count = status.ahead; tip = `${status.ahead} commit${status.ahead === 1 ? '' : 's'} to push`; }
    else if (status.behind) { kind = 'pend'; count = status.behind; tip = `${status.behind} change${status.behind === 1 ? '' : 's'} to pull`; }
    else { tip = 'Synced' + (lastSync ? ` ${ago(lastSync)}` : ''); }
    // Waiting changes: a hollow ring with the count; the tooltip has the exact number.
    const shown = count && !syncing && kind === 'pend' ? String(Math.min(count, 99)) : '';
    countEl.textContent = shown;
    const size = shown.length > 1 ? 10 : 12;
    countEl.setAttribute('font-size', String(size));
    countEl.setAttribute('y', (12 + size * 0.355).toFixed(2)); // centers the digits' own height
    countEl.setAttribute('letter-spacing', shown.length > 1 ? '-0.3' : '0');
    btn.className = 'stat sync-btn ' + kind + (shown ? ' counted' : '');
    repoEl.textContent = status.repoName.split('/').pop() || 'Repository';
    btn.dataset.tip = `${tip}\n${where()}`;
    btn.setAttribute('aria-label', `Sync: ${tip}`);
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
    info.textContent = error ?? (syncing ? 'Syncing…' : lastSync ? `Last synced ${ago(lastSync)}.` : !status.hasRemote ? 'No remote: sync only commits.' : 'Commits your notes, pulls, then pushes.');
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
    /** A note was saved by Tachdown. */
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
