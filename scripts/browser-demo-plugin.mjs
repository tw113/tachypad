/**
 * Vite plugin: mock Tauri so Tachypad UI can run in a browser against /workspace/notes.
 * Used only for local screenshots / demos (VITE_BROWSER_DEMO=1).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const NOTES_ROOT = path.join(ROOT, 'notes');
const ATTACHMENTS = 'attachments';

function skipDir(name) {
  return name.startsWith('.') || name === 'node_modules';
}

function toRel(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function scan(root, dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (skipDir(entry.name) || (dir === root && entry.name.toLowerCase() === ATTACHMENTS)) continue;
      out.folders.push(toRel(root, full));
      scan(root, full, out);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      const content = fs.readFileSync(full, 'utf8');
      const mtime = fs.statSync(full).mtimeMs;
      out.notes.push({ path: toRel(root, full), content, mtime: Math.floor(mtime) });
    }
  }
}

function listFolder(root) {
  const rootPath = path.resolve(root);
  if (!fs.existsSync(rootPath) || !fs.statSync(rootPath).isDirectory()) {
    throw new Error(`folder not found: ${root}`);
  }
  const out = { notes: [], folders: [] };
  scan(rootPath, rootPath, out);
  out.folders.sort();
  return out;
}

function resolveInside(root, rel) {
  if (!rel || path.isAbsolute(rel) || rel.split(/[/\\]/).some((p) => p === '..')) {
    throw new Error(`not a path inside the folder: ${rel}`);
  }
  return path.join(root, ...rel.split('/'));
}

function writeNote(root, rel, content) {
  const target = resolveInside(root, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf8');
  return Math.floor(fs.statSync(target).mtimeMs);
}

function createFolder(root, rel) {
  const target = resolveInside(root, rel);
  fs.mkdirSync(target, { recursive: true });
}

function moveNote(root, from, to) {
  const src = resolveInside(root, from);
  const dst = resolveInside(root, to);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.renameSync(src, dst);
}

function trashNote(root, rel) {
  const target = resolveInside(root, rel);
  fs.unlinkSync(target);
}

const MOCK_SCRIPT = `
(() => {
  const NOTES_ROOT = ${JSON.stringify(NOTES_ROOT)};
  const listeners = new Map();

  async function api(cmd, args = {}) {
    const res = await fetch('/__demo__/invoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd, args }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data.result;
  }

  const noop = async () => {};
  window.__TAURI_INTERNALS__ = {
    invoke: (cmd, args) => {
      if (cmd === 'watch_folder') return Promise.resolve();
      if (cmd === 'hotkey_error') return Promise.resolve(null);
      if (cmd === 'launch_path') return Promise.resolve(NOTES_ROOT);
      if (cmd === 'quit_app') return Promise.resolve();
      if (cmd === 'plugin:autostart|is_enabled') return Promise.resolve(false);
      if (cmd === 'plugin:autostart|enable' || cmd === 'plugin:autostart|disable') return Promise.resolve();
      if (cmd === 'reveal_note') return Promise.resolve();
      if (cmd === 'open_external') {
        const url = String((args && args.url) || '');
        if (!/^(https?:\\/\\/|mailto:)/i.test(url)) return Promise.reject(new Error('Only http, https, and mailto links can be opened.'));
        window.open(url, '_blank', 'noopener');
        return Promise.resolve();
      }
      if (cmd === 'fetch_page_head') return Promise.resolve('<title>Example</title>');
      if (cmd === 'check_update') return Promise.resolve(null);
      if (cmd === 'open_release') { window.__TACHYPAD_DEMO__.openedRelease = (args && args.version) || ''; return Promise.resolve(); }
      if (cmd === 'git_status') {
        return Promise.resolve({
          repo: false, gitMissing: false, branch: '', upstream: false, hasRemote: false,
          changed: 0, ahead: 0, behind: 0, toPull: 0, toPush: 0, busy: false, repoName: '', remoteHost: '',
        });
      }
      if (cmd === 'git_sync') return Promise.resolve({ committed: 0, pushed: false, conflicts: [] });
      if (cmd === 'read_theme_file') return Promise.reject(new Error('not available in browser demo'));
      if (cmd === 'save_image') return Promise.reject(new Error('image paste not available in browser demo'));
      return api(cmd, args || {});
    },
    transformCallback: (cb) => cb,
    unregisterCallback: () => {},
  };

  // Minimal window / event / dialog stubs used by main.ts
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };

  const fakeWindow = {
    minimize: noop,
    toggleMaximize: noop,
    close: noop,
    hide: noop,
    isMaximized: async () => false,
    onCloseRequested: async (_handler) => () => {},
    onResized: async (_handler) => () => {},
  };

  // Patch after modules load isn't possible; expose for our shim imports via globals
  window.__TACHYPAD_DEMO__ = {
    getCurrentWindow: () => fakeWindow,
    listen: async (event, handler) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(handler);
      return () => listeners.get(event)?.delete(handler);
    },
    openDialog: async () => NOTES_ROOT,
    convertFileSrc: (p) => p,
    NOTES_ROOT,
  };

  try {
    localStorage.setItem('tachdown.root', NOTES_ROOT);
    localStorage.setItem('tachdown.theme', localStorage.getItem('tachdown.theme') || 'Dark');
  } catch {}
})();
`;

export function browserDemoPlugin() {
  return {
    name: 'tachypad-browser-demo',
    configureServer(server) {
      server.middlewares.use('/__demo__/invoke', async (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('POST only');
          return;
        }
        let body = '';
        for await (const chunk of req) body += chunk;
        try {
          const { cmd, args } = JSON.parse(body || '{}');
          let result;
          switch (cmd) {
            case 'list_folder':
              result = listFolder(args.root);
              break;
            case 'write_note':
              result = writeNote(args.root, args.path, args.content);
              break;
            case 'create_folder':
              createFolder(args.root, args.path);
              result = null;
              break;
            case 'move_note':
              moveNote(args.root, args.from, args.to);
              result = null;
              break;
            case 'trash_note':
              trashNote(args.root, args.path);
              result = null;
              break;
            default:
              throw new Error(`unmocked command: ${cmd}`);
          }
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ result }));
        } catch (e) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: String(e.message || e) }));
        }
      });
    },
    transformIndexHtml(html) {
      return html.replace(
        '<head>',
        `<head>\n  <script>${MOCK_SCRIPT}</script>`,
      );
    },
    resolveId(id) {
      if (id === '@tauri-apps/api/core') return '\0demo-tauri-core';
      if (id === '@tauri-apps/api/event') return '\0demo-tauri-event';
      if (id === '@tauri-apps/api/window') return '\0demo-tauri-window';
      if (id === '@tauri-apps/api/webview') return '\0demo-tauri-webview';
      if (id === '@tauri-apps/plugin-dialog') return '\0demo-tauri-dialog';
    },
    load(id) {
      if (id === '\0demo-tauri-core') {
        return `
          export function convertFileSrc(p) { return window.__TACHYPAD_DEMO__.convertFileSrc(p); }
          export function invoke(cmd, args) { return window.__TAURI_INTERNALS__.invoke(cmd, args); }
        `;
      }
      if (id === '\0demo-tauri-event') {
        return `export function listen(event, handler) { return window.__TACHYPAD_DEMO__.listen(event, handler); }`;
      }
      if (id === '\0demo-tauri-window') {
        return `export function getCurrentWindow() { return window.__TACHYPAD_DEMO__.getCurrentWindow(); }`;
      }
      if (id === '\0demo-tauri-webview') {
        return `export function getCurrentWebview() { return { setZoom: async () => {} }; }`;
      }
      if (id === '\0demo-tauri-dialog') {
        return `export async function open(opts) { return window.__TACHYPAD_DEMO__.openDialog(opts); }`;
      }
    },
  };
}
