// Smart paste:
//  - a URL pasted over selected text links that text: [text](url)
//  - a URL pasted on its own goes in as-is, then becomes [Page title](url) once the title arrives
//  - cells copied from Excel (or Sheets, Word, a web table) become a Markdown table
//  - formatted text from a web page, Word, Outlook or Google Docs becomes Markdown
// Ctrl+Shift+V pastes the plain text untouched. Nothing happens inside code.

import { syntaxTree } from '@codemirror/language';
import { EditorState, Extension, StateEffect, StateField } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { htmlToMarkdown, isCodeHtml } from './htmltomd';

export interface SmartPasteOptions {
  /** Start of the page's HTML (at least its <head>), or a rejected promise. */
  fetchHead: (url: string) => Promise<string>;
}

const URL_RE = /^https?:\/\/[^\s<>"]+$/i;

function inCode(state: EditorState, pos: number): boolean {
  for (let n: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) {
    if (n.name === 'FencedCode' || n.name === 'CodeBlock' || n.name === 'InlineCode' || n.name === 'Link' || n.name === 'URL') return true;
  }
  return false;
}

// ---------- Tables ----------

/** Splits TSV the way Excel writes it: a cell with a tab, newline or quote is "quoted". */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', i = 0, quoted = false;
  text = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  while (i < text.length) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i += 2; continue; }
      if (c === '"') { quoted = false; i++; continue; }
      cell += c; i++; continue;
    }
    if (c === '"' && cell === '') { quoted = true; i++; continue; }
    if (c === '\t') { row.push(cell); cell = ''; i++; continue; }
    if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; continue; }
    cell += c; i++;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

/** Cells as a table, or null if the text isn't table-shaped. */
function asTable(text: string, html: string): string[][] | null {
  if (!text.includes('\t')) return null;
  const rows = parseTsv(text);
  const width = rows[0].length;
  if (width < 2) return null;
  const even = rows.every((r) => r.length === width);
  // One row of tabs could be code or prose; trust it only when the clipboard says it's a table.
  const fromTable = /<table[\s>]/i.test(html);
  if (!even || (rows.length < 2 && !fromTable)) return null;
  return rows;
}

export function toMarkdownTable(rows: string[][]): string {
  const esc = (s: string) => s.trim().replace(/\|/g, '\\|').replace(/\n/g, '<br>');
  const cells = rows.map((r) => r.map(esc));
  const widths = cells[0].map((_, c) => Math.max(3, ...cells.map((r) => r[c].length)));
  const line = (r: string[]) => '| ' + r.map((s, c) => s.padEnd(widths[c])).join(' | ') + ' |';
  const rule = '| ' + widths.map((w) => '-'.repeat(w)).join(' | ') + ' |';
  return [line(cells[0]), rule, ...cells.slice(1).map(line)].join('\n');
}

// ---------- Titles for pasted links ----------

/** Pasted URLs waiting for a title, mapped through edits so they can be found again. */
const addPending = StateEffect.define<{ from: number; url: string }>();
const dropPending = StateEffect.define<number>();
const pendingField = StateField.define<{ from: number; url: string }[]>({
  create: () => [],
  update(list, tr) {
    let next = tr.docChanged ? list.map((p) => ({ ...p, from: tr.changes.mapPos(p.from, 1) })) : list;
    for (const e of tr.effects) {
      if (e.is(addPending)) next = [...next, e.value];
      if (e.is(dropPending)) next = next.filter((p) => p.from !== e.value);
    }
    return next;
  },
});

export function titleFromHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const pick = (sel: string) => doc.querySelector(sel)?.getAttribute('content')?.trim();
  const raw = pick('meta[property="og:title"]') || doc.querySelector('title')?.textContent?.trim() || pick('meta[name="twitter:title"]') || '';
  return raw.replace(/\s+/g, ' ').slice(0, 200);
}

async function titleLink(view: EditorView, from: number, url: string, opts: SmartPasteOptions) {
  let title = '';
  try { title = titleFromHtml(await opts.fetchHead(url)); } catch { /* offline, blocked, not HTML: keep the bare URL */ }
  // `from` is where it was pasted; edits since may have moved it.
  const list = view.state.field(pendingField, false) ?? [];
  const p = list.find((x) => x.url === url && x.from === from) ?? list.find((x) => x.url === url);
  if (!p) return;
  const effects = dropPending.of(p.from);
  // Only if the URL is still there, untouched.
  if (!title || view.state.sliceDoc(p.from, p.from + url.length) !== url) { view.dispatch({ effects }); return; }
  const label = title.replace(/([[\]\\])/g, '\\$1');
  view.dispatch({ changes: { from: p.from, to: p.from + url.length, insert: `[${label}](${url})` }, effects, userEvent: 'input.paste.title' });
}

// ---------- Formatted text ----------

/** Markdown for pasted HTML, or null when it adds nothing over the plain text. */
export function richMarkdown(text: string, html: string): string | null {
  const md = htmlToMarkdown(html);
  if (!md) return null;
  const flat = (s: string) => s.replace(/\\(?=[\\`*#>+.<-])/g, '').replace(/\s+/g, ' ').trim();
  return flat(md) === flat(text) ? null : md;
}

// ---------- The handler ----------

export function smartPaste(opts: SmartPasteOptions): Extension {
  let plainNext = false;
  return [
    pendingField,
    EditorView.domEventHandlers({
      keydown(e) {
        plainNext = (e.ctrlKey || e.metaKey) && e.shiftKey && e.code === 'KeyV';
        return false;
      },
      paste(e, view) {
        if (plainNext) { plainNext = false; return false; }
        const text = e.clipboardData?.getData('text/plain') ?? '';
        const html = e.clipboardData?.getData('text/html') ?? '';
        if (!text) return false;
        const { state } = view;
        const sel = state.selection.main;
        if (state.selection.ranges.length > 1 || inCode(state, sel.from)) return false;

        const url = text.trim();
        if (URL_RE.test(url)) {
          e.preventDefault();
          if (!sel.empty && !state.sliceDoc(sel.from, sel.to).includes('\n')) {
            const label = state.sliceDoc(sel.from, sel.to);
            const insert = `[${label}](${url})`;
            view.dispatch({ changes: { from: sel.from, to: sel.to, insert }, selection: { anchor: sel.from + insert.length }, userEvent: 'input.paste', scrollIntoView: true });
            return true;
          }
          view.dispatch({
            changes: { from: sel.from, to: sel.to, insert: url },
            selection: { anchor: sel.from + url.length },
            effects: addPending.of({ from: sel.from, url }),
            userEvent: 'input.paste',
            scrollIntoView: true,
          });
          titleLink(view, sel.from, url, opts);
          return true;
        }

        const rows = asTable(text, html);
        if (rows) {
          e.preventDefault();
          const line = state.doc.lineAt(sel.from);
          // A table needs its own lines: a blank line before it unless it starts the note.
          const before = sel.from === line.from ? (line.number > 1 && state.doc.line(line.number - 1).length ? '\n' : '') : '\n\n';
          const endLine = state.doc.lineAt(sel.to);
          const after = sel.to === endLine.to ? '\n' : '\n\n';
          const insert = before + toMarkdownTable(rows) + after;
          view.dispatch({ changes: { from: sel.from, to: sel.to, insert }, selection: { anchor: sel.from + insert.length }, userEvent: 'input.paste', scrollIntoView: true });
          return true;
        }

        const md = html && !isCodeHtml(html) ? richMarkdown(text, html) : null;
        if (md) {
          e.preventDefault();
          const startLine = state.doc.lineAt(sel.from), endLine = state.doc.lineAt(sel.to);
          // Several blocks get lines of their own; a single line goes in where the cursor is.
          const multi = md.includes('\n');
          const before = multi && state.sliceDoc(startLine.from, sel.from).trim() ? '\n\n' : '';
          const after = multi && state.sliceDoc(sel.to, endLine.to).trim() ? '\n\n' : '';
          const insert = before + md + after;
          view.dispatch({ changes: { from: sel.from, to: sel.to, insert }, selection: { anchor: sel.from + insert.length }, userEvent: 'input.paste', scrollIntoView: true });
          return true;
        }
        return false;
      },
    }),
  ];
}

