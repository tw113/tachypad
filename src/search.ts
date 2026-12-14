// Search in the sidebar: this note (Ctrl+F) or every note in the folder (Ctrl+Shift+F).
// It runs on the Markdown text already in memory; nothing is indexed or written to disk.
// Words are matched anywhere and every word has to be in a note for it to count;
// "quoted words" match as a phrase. Matches are highlighted in the open note too.

import { RangeSetBuilder, StateEffect } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate } from '@codemirror/view';
import { Note, baseName, dirOf } from './notes';

const MAX_HITS = 2000;

/** Splits a query into words and "quoted phrases". An unclosed quote runs to the end. */
export function termsOf(q: string): string[] {
  const out: string[] = [];
  for (const m of q.matchAll(/"([^"]*)"?|(\S+)/g)) {
    const t = (m[1] ?? m[2] ?? '').trim();
    if (t) out.push(t);
  }
  return out;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

/** One pattern matching any of the terms, longest first so a phrase wins over its words. */
export function termPattern(terms: string[], matchCase: boolean, wholeWord: boolean, global = true): RegExp | null {
  if (!terms.length) return null;
  const alt = [...terms].sort((a, b) => b.length - a.length).map(esc).join('|');
  const src = wholeWord ? `(?<![\\p{L}\\p{N}_])(?:${alt})(?![\\p{L}\\p{N}_])` : `(?:${alt})`;
  return new RegExp(src, (global ? 'g' : '') + 'u' + (matchCase ? '' : 'i'));
}

// ---------- Highlighting in the editor ----------

const refresh = StateEffect.define<null>();
let active: RegExp | null = null;
let currentRange: () => { from: number; to: number } | null = () => null;
const hitMark = Decoration.mark({ class: 'cm-find' });
const curMark = Decoration.mark({ class: 'cm-find cm-find-cur' });

function highlights(view: EditorView): DecorationSet {
  if (!active) return Decoration.none;
  const b = new RangeSetBuilder<Decoration>();
  const cur = currentRange();
  const doc = view.state.doc;
  let lastLine = 0;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = doc.lineAt(pos);
      pos = line.to + 1;
      if (line.number <= lastLine) continue;
      lastLine = line.number;
      for (const m of line.text.matchAll(active)) {
        if (!m[0].length) continue;
        const a = line.from + m.index!;
        const e = a + m[0].length;
        b.add(a, e, cur && cur.from === a && cur.to === e ? curMark : hitMark);
      }
    }
  }
  return b.finish();
}

/** Editor extension: marks every match of the sidebar search in the open note. */
export const searchHighlight = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = highlights(view); }
  update(u: ViewUpdate) {
    if (u.docChanged || u.viewportChanged || u.transactions.some((t) => t.effects.some((e) => e.is(refresh)))) {
      this.decorations = highlights(u.view);
    }
  }
}, { decorations: (p) => p.decorations });

// ---------- The sidebar panel ----------

export interface SearchHost {
  notes: () => Note[];
  /** The open note's path, or null for a new note that has no file yet. */
  current: () => string | null;
  /** A note's text below its title; for the open note, what is in the editor right now. */
  body: (path: string | null) => string;
  title: (path: string | null) => string;
  open: (path: string) => void;
  selectTitle: (from: number, to: number) => void;
  view: EditorView;
  /** Shows the panel in place of the note list, or puts the list back. */
  shown: (on: boolean) => void;
}

type Scope = 'note' | 'all';
/** One match: `line` is the line in the note's body (0-based), or -1 for the title; from/to are columns. */
interface Hit { path: string | null; line: number; from: number; to: number }
interface LineHits { line: number; text: string; hits: Hit[] }
interface NoteHits { path: string | null; title: string; lines: LineHits[]; count: number }

const $ = (id: string) => document.getElementById(id)!;

function el(tag: string, cls: string, ...kids: (Node | string)[]) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...kids);
  return e;
}

export function createSearch(host: SearchHost) {
  const input = $('search-q') as HTMLInputElement;
  const caseBtn = $('search-case');
  const wordBtn = $('search-word');
  const results = $('search-results');
  let open = false;
  let scope: Scope = 'all';
  let matchCase = false;
  let wholeWord = false;
  let hits: Hit[] = [];
  let groups: NoteHits[] = [];
  let cur = -1;
  let timer = 0;

  currentRange = () => {
    const h = hits[cur];
    if (!h || h.line < 0 || h.path !== host.current()) return null;
    const doc = host.view.state.doc;
    if (h.line + 1 > doc.lines) return null;
    const l = doc.line(h.line + 1);
    return { from: Math.min(l.from + h.from, l.to), to: Math.min(l.from + h.to, l.to) };
  };

  const repaint = () => host.view.dispatch({ effects: refresh.of(null) });

  function compute() {
    const terms = termsOf(input.value);
    const re = termPattern(terms, matchCase, wholeWord);
    active = open ? re : null;
    const prev = hits[cur];
    hits = [];
    groups = [];
    if (!re) return;
    const each = terms.map((t) => termPattern([t], matchCase, wholeWord, false)!);
    const sel = host.current();
    const targets: (string | null)[] = scope === 'note'
      ? [sel]
      : host.notes().sort((a, b) => b.mtime - a.mtime).map((n) => n.path);
    for (const path of targets) {
      if (hits.length >= MAX_HITS) break;
      const title = host.title(path);
      const body = host.body(path);
      // Across notes, a note counts only when it has every word somewhere.
      if (scope === 'all' && !each.every((r) => r.test(title) || r.test(body))) continue;
      const g: NoteHits = { path, title, lines: [], count: 0 };
      const scan = (text: string, line: number) => {
        const lh: LineHits = { line, text, hits: [] };
        for (const m of text.matchAll(re)) {
          if (!m[0].length || hits.length >= MAX_HITS) continue;
          const h = { path, line, from: m.index!, to: m.index! + m[0].length };
          lh.hits.push(h);
          hits.push(h);
        }
        if (lh.hits.length) { g.lines.push(lh); g.count += lh.hits.length; }
      };
      scan(title, -1);
      body.split(/\r?\n/).forEach(scan);
      if (g.count) groups.push(g);
    }
    // Keep the same match selected when the results are only refreshed.
    cur = prev ? hits.findIndex((h) => h.path === prev.path && h.line === prev.line && h.from === prev.from) : -1;
  }

  /** The line with its matches marked, cut down to start near the first match if it is long. */
  function snippet(lh: LineHits) {
    const span = el('span', 'x');
    let start = 0;
    const first = lh.hits[0].from;
    if (first > 40) start = lh.text.lastIndexOf(' ', first - 24) + 1 || first - 24;
    if (start > 0) span.append('…');
    let at = start;
    for (const h of lh.hits) {
      if (h.from < at) continue;
      span.append(lh.text.slice(at, h.from), el('mark', 'sr-hit', lh.text.slice(h.from, h.to)));
      at = h.to;
    }
    span.append(lh.text.slice(at, at + 300));
    return span;
  }

  function render() {
    const scroll = results.scrollTop;
    const frag = document.createDocumentFragment();
    let rows = 0;
    for (const g of groups) {
      const wrap = el('div', 'sr-note');
      if (scope === 'all') {
        const dir = g.path ? dirOf(g.path) : '';
        const head = el('button', 'sr-head', el('span', 't', g.title || (g.path ? baseName(g.path) : 'Untitled')));
        if (dir) head.append(el('span', 'dir', dir));
        head.append(el('span', 'n', String(g.count)));
        head.title = g.path ?? '';
        head.addEventListener('click', () => go(hits.indexOf(g.lines[0].hits[0]), true));
        wrap.append(head);
      }
      for (const lh of g.lines) {
        if (rows++ >= 1000) break;
        const i = hits.indexOf(lh.hits[0]);
        const b = el('button', 'sr-line' + (scope === 'note' ? ' flat' : ''), el('span', 'ln', lh.line < 0 ? 'Title' : String(lh.line + 1)), snippet(lh));
        b.dataset.first = String(i);
        b.dataset.last = String(i + lh.hits.length - 1);
        b.addEventListener('click', () => go(i, true));
        wrap.append(b);
      }
      frag.append(wrap);
    }
    results.replaceChildren(frag);
    results.scrollTop = scroll;
    const notesN = groups.length;
    $('search-sum').textContent = !input.value.trim() ? ''
      : !hits.length ? (scope === 'note' ? 'No matches in this note' : 'No matches')
      : `${hits.length >= MAX_HITS ? 'First ' : ''}${hits.length} match${hits.length === 1 ? '' : 'es'}` + (scope === 'all' ? ` in ${notesN} note${notesN === 1 ? '' : 's'}` : '');
    markCurrent();
  }

  function markCurrent() {
    let row: HTMLElement | null = null;
    results.querySelectorAll<HTMLElement>('.sr-line').forEach((b) => {
      const on = cur >= Number(b.dataset.first) && cur <= Number(b.dataset.last);
      b.setAttribute('aria-current', String(on));
      if (on) row = b;
    });
    (row as HTMLElement | null)?.scrollIntoView({ block: 'nearest' });
  }

  function update() {
    clearTimeout(timer);
    compute();
    render();
    repaint();
  }

  /** Opens match i: in its note, selected and scrolled into view. A click moves focus to the note. */
  function go(i: number, focusNote: boolean) {
    const h = hits[i];
    if (!h) return;
    cur = i;
    if (h.path !== host.current() && h.path) host.open(h.path);
    if (h.line < 0) {
      if (focusNote) host.selectTitle(h.from, h.to);
    } else {
      const r = currentRange();
      if (r) host.view.dispatch({ selection: { anchor: r.from, head: r.to }, effects: [EditorView.scrollIntoView(r.from, { y: 'center' }), refresh.of(null)] });
      if (focusNote) host.view.focus();
    }
    if (!focusNote) input.focus();
    repaint();
    markCurrent();
  }

  function step(dir: 1 | -1) {
    if (!hits.length) return;
    go(cur < 0 ? (dir > 0 ? 0 : hits.length - 1) : (cur + dir + hits.length) % hits.length, false);
  }

  function setScope(s: Scope) {
    scope = s === 'note' && host.current() === null && !host.body(null) ? 'all' : s;
    $('search-scope').querySelectorAll<HTMLElement>('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.scope === scope)));
    cur = -1;
    update();
  }

  function show(s: Scope, text?: string) {
    open = true;
    host.shown(true);
    if (text) input.value = text;
    setScope(s);
    input.focus();
    input.select();
  }

  function close() {
    if (!open) return;
    open = false;
    active = null;
    cur = -1;
    host.shown(false);
    repaint();
    host.view.focus();
  }

  input.addEventListener('input', () => { cur = -1; clearTimeout(timer); timer = window.setTimeout(update, 120); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); update(); step(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  });
  const toggle = (btn: HTMLElement, set: (on: boolean) => void) => btn.addEventListener('click', () => {
    const on = btn.getAttribute('aria-pressed') !== 'true';
    btn.setAttribute('aria-pressed', String(on));
    set(on);
    cur = -1;
    update();
    input.focus();
  });
  toggle(caseBtn, (on) => { matchCase = on; });
  toggle(wordBtn, (on) => { wholeWord = on; });
  $('search-close').addEventListener('click', close);
  $('search-scope').querySelectorAll<HTMLElement>('button').forEach((b) => b.addEventListener('click', () => { setScope(b.dataset.scope as Scope); input.focus(); }));

  return {
    /** Ctrl+F / Ctrl+Shift+F: opens the panel, starting with the selected text if there is some. */
    show,
    close,
    isOpen: () => open,
    /** F3 / Shift+F3 */
    step: (dir: 1 | -1) => { if (open) step(dir); },
    /** The notes changed or another note was opened: refresh the results. */
    changed: () => { if (open) { clearTimeout(timer); timer = window.setTimeout(update, 150); } },
  };
}
