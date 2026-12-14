// Two zooms: Text scales the note (title and editor) through the --tz CSS variable; Interface
// scales the whole window through the webview's own zoom, so menus and hit-testing stay right.
//   Ctrl + / Ctrl - / Ctrl 0            text
//   Ctrl Shift + / Ctrl Shift - / ... 0  interface
//   Ctrl + mouse wheel over the note    text

import { getCurrentWebview } from '@tauri-apps/api/webview';

export type ZoomKind = 'text' | 'ui';

const STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const inTauri = '__TAURI_INTERNALS__' in window;

export interface ZoomOptions {
  get: (key: string) => string | null;
  set: (key: string, value: string) => void;
  /** Text zoom changed: the editor and title need to re-measure. */
  onTextChange: () => void;
}

export function createZoom(o: ZoomOptions) {
  const level: Record<ZoomKind, number> = { text: read('text'), ui: read('ui') };
  const listeners = new Set<() => void>();
  let toast: HTMLElement | null = null;
  let toastTimer = 0;

  function read(kind: ZoomKind) {
    const v = Number(o.get('zoom.' + kind));
    return STEPS.includes(v) ? v : 1;
  }

  function apply(kind: ZoomKind) {
    const v = level[kind];
    if (kind === 'text') {
      document.documentElement.style.setProperty('--tz', String(v));
      o.onTextChange();
    } else if (inTauri) {
      getCurrentWebview().setZoom(v).catch((e) => console.error('setZoom failed', e));
    } else {
      // Plain browser (vite dev): CSS zoom is close enough to preview with.
      document.documentElement.style.zoom = String(v);
    }
  }

  function set(kind: ZoomKind, v: number, announce = true) {
    if (v === level[kind]) return;
    level[kind] = v;
    o.set('zoom.' + kind, String(v));
    apply(kind);
    if (announce) show(kind);
    listeners.forEach((f) => f());
  }

  function step(kind: ZoomKind, dir: 1 | -1) {
    const i = STEPS.indexOf(level[kind]);
    const next = STEPS[Math.max(0, Math.min(STEPS.length - 1, i + dir))];
    set(kind, next);
  }

  /** A short "Text 110%" pill, so a shortcut press has visible feedback. */
  function show(kind: ZoomKind) {
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'zoom-toast';
      toast.setAttribute('role', 'status');
      document.body.append(toast);
    }
    toast.textContent = `${kind === 'text' ? 'Text' : 'Interface'} ${pct(level[kind])}`;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { if (toast) toast.hidden = true; }, 1100);
  }

  function onKey(e: KeyboardEvent): boolean {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
    const kind: ZoomKind = e.shiftKey ? 'ui' : 'text';
    switch (e.code) {
      case 'Equal': case 'NumpadAdd': step(kind, 1); break;
      case 'Minus': case 'NumpadSubtract': step(kind, -1); break;
      case 'Digit0': case 'Numpad0': set(kind, 1); break;
      default: return false;
    }
    e.preventDefault();
    return true;
  }

  function onWheel(e: WheelEvent) {
    if (!(e.ctrlKey || e.metaKey) || e.deltaY === 0) return;
    e.preventDefault();
    step('text', e.deltaY < 0 ? 1 : -1);
  }

  apply('text');
  if (level.ui !== 1) apply('ui');

  return {
    get: (kind: ZoomKind) => level[kind],
    step,
    reset: (kind: ZoomKind) => set(kind, 1),
    onKey,
    onWheel,
    onChange: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); },
  };
}

export const pct = (v: number) => `${Math.round(v * 100)}%`;
