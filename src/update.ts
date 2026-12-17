// A small note when GitHub has a newer Tachypad. Dismissing it hides the note until
// the next time the app starts, and a failed check stays quiet.

import { invoke } from '@tauri-apps/api/core';

interface Release {
  version: string;
}

const RECHECK_MS = 6 * 60 * 60 * 1000;

export function watchForUpdate(opts: { inTauri: boolean; onError: (msg: string) => void }) {
  if (!opts.inTauri) return;

  let dismissed: string | null = null;
  let card: HTMLElement | null = null;
  let checking = false;

  function show(release: Release) {
    if (dismissed === release.version || card?.dataset.version === release.version) return;
    card?.remove();
    const el = document.createElement('div');
    el.className = 'update-nudge';
    el.dataset.version = release.version;
    el.setAttribute('role', 'status');

    const text = document.createElement('p');
    text.textContent = `Tachypad ${release.version} is available`;

    const download = document.createElement('button');
    download.type = 'button';
    download.className = 'download';
    download.textContent = 'Download';
    download.title = 'Open the release page';
    download.addEventListener('click', async () => {
      download.disabled = true;
      try {
        await invoke('open_release', { version: release.version });
        hide(release.version);
      } catch (e) {
        download.disabled = false;
        opts.onError(`Could not open the download page: ${e}`);
      }
    });

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'x';
    close.setAttribute('aria-label', 'Dismiss');
    close.title = 'Dismiss';
    close.textContent = '×';
    close.addEventListener('click', () => hide(release.version));

    el.append(text, download, close);
    // Just above the save, sync, help, and settings icons.
    const foot = document.querySelector('.side-foot');
    if (foot) foot.before(el);
    else document.body.append(el);
    card = el;
  }

  function hide(version: string) {
    dismissed = version;
    card?.remove();
    card = null;
  }

  async function check() {
    if (checking) return;
    checking = true;
    try {
      const release = await invoke<Release | null>('check_update');
      if (release) show(release);
    } catch {
      // GitHub being unreachable is not something to surface.
    } finally {
      checking = false;
    }
  }

  // `?update` draws the note with a stand-in version, for looking at it in the browser demo.
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('update')) {
    show({ version: '0.2.0' });
    return;
  }

  // After the window has painted, then again while Tachypad stays open in the tray.
  window.setTimeout(check, 2500);
  window.setInterval(check, RECHECK_MS);
}
