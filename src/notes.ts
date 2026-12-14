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

// A note's name is its title: the `# H1` on its first line, which is also its
// file name. The editor shows the title in its own field and the rest as the body.

/** Inline Markdown removed: **bold**, `code`, [text](url), images, HTML tags. */
export function plainTitle(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/(\*\*|~~|==)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/(?<!\w)(__?)(?=\S)(.+?)(?<=\S)\1(?!\w)/g, '$2') // _ only at word edges: snake_case stays
    .replace(/\*(?=\S)(.+?)(?<=\S)\*/g, '$1')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!>])/g, '$1')
    .replace(/\s+#+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export const stemOf = (path: string) => baseName(path).replace(/\.md$/i, '');

/** A note's text split into its `# Title` line (null when line 1 isn't one) and the body after it. */
export function splitNote(content: string): { title: string | null; body: string } {
  const m = content.match(/^#[ \t]+(.*?)[ \t]*\r?(\n|$)/);
  if (!m || !plainTitle(m[1])) return { title: null, body: content };
  return { title: plainTitle(m[1]), body: content.slice(m[0].length).replace(/^\r?\n/, '') };
}

/** The file text for a title and body: `# Title`, a blank line, then the body. */
export const joinNote = (title: string, body: string) => `# ${title}\n` + (body ? '\n' + body : '');

/** What the note is called: its `# Title`, or its file name when it has none. */
export const titleOf = (n: Note) => splitNote(n.content).title ?? stemOf(n.path);

/** Characters a title can't have, because the title is also the file name. */
export const BAD_TITLE_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;

/** Why a title can't be used as a file name, or null. */
export function badTitle(title: string): string | null {
  if (!title) return 'A note needs a title.';
  if (/^\.|\.$/.test(title)) return 'A title can’t start or end with a dot.';
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(title)) return 'Windows reserves that name. Try another.';
  return null;
}

/** The first free `dir/stem.md`, `dir/stem 2.md`, … */
export function uniquePath(dir: string, stem: string, taken: (p: string) => boolean): string {
  const base = (dir ? dir + '/' : '') + stem;
  let p = base + '.md';
  for (let i = 2; taken(p); i++) p = `${base} ${i}.md`;
  return p;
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
const IMAGE = /!\[([^\]]*)\]\(([^)\s]+)\)/g;

/** Where pasted images are saved: one folder at the top of the notes folder. */
export const ATTACHMENTS = 'attachments';

/** File path of an image link in a note, or null for a web address. */
export function imagePath(notePath: string, href: string): string | null {
  if (/^[a-z]+:/i.test(href) || href.startsWith('#')) return null;
  try { return normalize((href.startsWith('/') ? '' : dirOf(notePath) ? dirOf(notePath) + '/' : '') + decodeURI(href)); }
  catch { return null; }
}

/** Name for a pasted image, from the time: image-20261214-093012. */
export function imageStem(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `image-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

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
    // The moved note's own images: a relative path to a file keeps pointing at the same file.
    const final = n.path !== to || dirOf(from) === dirOf(to) ? text : text.replace(IMAGE, (whole, alt: string, href: string) => {
      if (/^[a-z]+:/i.test(href) || href.startsWith('/') || href.startsWith('#')) return whole;
      let target: string | null;
      try { target = normalize((dirOf(from) ? dirOf(from) + '/' : '') + decodeURI(href)); } catch { return whole; }
      if (!target) return whole;
      touched = true;
      return `![${alt}](${encodeURI(relPath(newDir, target))})`;
    });
    if (touched) changed.set(n.path, final);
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
