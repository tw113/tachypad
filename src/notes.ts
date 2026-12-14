// Pure helpers for notes: tags, titles, paths, links and grouping. No DOM, no Tauri.

export interface Note {
  path: string; // relative to the open folder, '/' separators
  content: string;
  mtime: number; // ms since epoch
}

// ---- Tags: the last line of a note, written as `#tag #another` ----

const TAG = '#[A-Za-z0-9][\\w-]*';
export const TAGLINE = new RegExp(`^${TAG}(\\s+${TAG})*\\s*$`);

export interface TagSplit {
  tags: string[];
  /** Offset where the tag line starts, or -1 when the note has none. */
  lineFrom: number;
  /** Offset where the tag line ends (end of its text, before any trailing newline). */
  lineTo: number;
}

export function findTags(text: string): TagSplit {
  const trimmedEnd = text.replace(/\s+$/, '').length;
  const lineFrom = text.lastIndexOf('\n', trimmedEnd - 1) + 1;
  const line = text.slice(lineFrom, trimmedEnd);
  if (trimmedEnd > 0 && TAGLINE.test(line)) {
    return { tags: line.trim().split(/\s+/).map((t) => t.slice(1)), lineFrom, lineTo: trimmedEnd };
  }
  return { tags: [], lineFrom: -1, lineTo: -1 };
}

export const tagsOf = (text: string) => findTags(text).tags;

export const cleanTag = (t: string) =>
  t.replace(/^#+/, '').trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\w-]/g, '');

/** The smallest edit that sets a note's tags: rewrites only the tag line, or appends one. */
export function tagEdit(text: string, tags: string[]): { from: number; to: number; insert: string } {
  const cur = findTags(text);
  const line = tags.map((t) => '#' + t).join(' ');
  if (cur.lineFrom >= 0) {
    if (tags.length) return { from: cur.lineFrom, to: cur.lineTo, insert: line };
    // Remove the line and the blank lines in front of it.
    const before = text.slice(0, cur.lineFrom).replace(/\s+$/, '');
    return { from: before.length, to: cur.lineTo, insert: '' };
  }
  if (!tags.length) return { from: text.length, to: text.length, insert: '' };
  const body = text.replace(/\s+$/, '');
  if (!body) return { from: 0, to: text.length, insert: '\n\n' + line }; // leave a line to write on above the tags
  return { from: body.length, to: text.length, insert: '\n\n' + line + (text.endsWith('\n') ? '\n' : '') };
}

// ---- Titles and paths ----

export function titleOf(n: Note): string {
  const h = n.content.match(/^#\s+(.+)$/m);
  if (h) return h[1].trim();
  const first = n.content.split('\n').find((l) => l.trim() && !TAGLINE.test(l));
  if (first) return first.replace(/^[-*>\s]+|\[( |x)\]\s*/g, '').slice(0, 80) || baseName(n.path);
  return baseName(n.path).replace(/\.md$/i, '');
}

export const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);
export const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

export function normalize(p: string): string | null {
  const out: string[] = [];
  for (const part of p.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (!out.length) return null; out.pop(); } else out.push(part);
  }
  return out.join('/');
}

/** Path from directory `fromDir` to `to`, e.g. ('projects', 'ideas.md') -> '../ideas.md'. */
export function relPath(fromDir: string, to: string): string {
  const a = fromDir ? fromDir.split('/') : [];
  const b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...Array(a.length - i).fill('..'), ...b.slice(i)].join('/');
}

/** Resolves a Markdown link target to a note path: relative to the note first, then to the folder root. */
export function resolveLink(fromPath: string, href: string, exists: (p: string) => boolean): string | null {
  if (/^[a-z]+:/i.test(href) || href.startsWith('#')) return null;
  const clean = decodeURI(href.split('#')[0]);
  const rel = normalize((dirOf(fromPath) ? dirOf(fromPath) + '/' : '') + clean);
  if (rel && exists(rel)) return rel;
  const root = normalize(clean);
  if (root && exists(root)) return root;
  return null;
}

const LINK = /\]\(([^)\s]+\.md)(#[^)]*)?\)/gi;

/**
 * After `from` moved to `to`: new text for every note whose links need changing,
 * including the moved note's own relative links. Keeps each link's style
 * (relative to the note, or to the folder root).
 */
export function rewriteLinksAfterMove(notes: Note[], from: string, to: string): Map<string, string> {
  const exists = (p: string) => p === from || notes.some((n) => n.path === p);
  const changed = new Map<string, string>();
  for (const n of notes) {
    const oldPath = n.path === to ? from : n.path; // the moved note is already listed at its new path
    const newDir = dirOf(n.path);
    let touched = false;
    const text = n.content.replace(LINK, (whole, href: string, hash: string | undefined) => {
      const target = resolveLink(oldPath, href, exists);
      if (!target) return whole;
      const finalTarget = target === from ? to : target;
      const wasRelative = normalize((dirOf(oldPath) ? dirOf(oldPath) + '/' : '') + decodeURI(href)) === target;
      const nextHref = wasRelative ? relPath(newDir, finalTarget) : finalTarget;
      if (nextHref === decodeURI(href)) return whole;
      touched = true;
      return `](${encodeURI(nextHref)}${hash ?? ''})`;
    });
    if (touched) changed.set(n.path, text);
  }
  return changed;
}

// ---- Grouping for the side list ----

export type GroupBy = 'folder' | 'date' | 'tag';

export interface Group {
  key: string;
  label: string;
  folder?: string; // folder groups only: '' is the top level
  notes: Note[];
}

export function groupNotes(notes: Note[], folders: string[], by: GroupBy, now = Date.now()): Group[] {
  const newest = [...notes].sort((a, b) => b.mtime - a.mtime);
  if (by === 'folder') {
    const all = Array.from(new Set(['', ...folders, ...notes.map((n) => dirOf(n.path))])).sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
    return all.map((f) => ({ key: 'f:' + f, label: f ? f + '/' : 'Top level', folder: f, notes: newest.filter((n) => dirOf(n.path) === f) }))
      .filter((g) => g.folder === '' ? g.notes.length > 0 : true);
  }
  if (by === 'date') {
    const start = new Date(now); start.setHours(0, 0, 0, 0);
    const day = 86400000, t0 = start.getTime();
    const buckets: [string, (m: number) => boolean][] = [
      ['Today', (m) => m >= t0],
      ['Yesterday', (m) => m >= t0 - day && m < t0],
      ['Last 7 days', (m) => m >= t0 - 7 * day && m < t0 - day],
      ['Last 30 days', (m) => m >= t0 - 30 * day && m < t0 - 7 * day],
      ['Older', (m) => m < t0 - 30 * day],
    ];
    return buckets.map(([label, fn]) => ({ key: 'd:' + label, label, notes: newest.filter((n) => fn(n.mtime)) })).filter((g) => g.notes.length);
  }
  const all = Array.from(new Set(notes.flatMap((n) => tagsOf(n.content)))).sort();
  const groups: Group[] = all.map((t) => ({ key: 't:' + t, label: '#' + t, notes: newest.filter((n) => tagsOf(n.content).includes(t)) }));
  const untagged = newest.filter((n) => !tagsOf(n.content).length);
  if (untagged.length) groups.push({ key: 't:', label: 'Untagged', notes: untagged });
  return groups;
}

export function whenLabel(mtime: number, now = Date.now()): string {
  const d = new Date(mtime);
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (mtime >= start.getTime()) return 'Today · ' + time;
  if (mtime >= start.getTime() - 86400000) return 'Yesterday · ' + time;
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === start.getFullYear() ? undefined : 'numeric' });
}

/** A file name for a new note at the top of the folder, e.g. 2026-12-10-1432.md, unique in `taken`. */
export function newNotePath(taken: (p: string) => boolean, now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stem = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  let p = stem + '.md';
  for (let i = 2; taken(p); i++) p = `${stem}-${i}.md`;
  return p;
}
