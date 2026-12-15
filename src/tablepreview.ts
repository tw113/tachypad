// Draws Markdown tables as real tables in Preview. The text stays the source of truth:
// a table shows as Markdown while the cursor is in it, and clicking a cell puts the cursor
// in that cell's text.

import { syntaxTree } from '@codemirror/language';
import { EditorState, Range, StateField } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, WidgetType } from '@codemirror/view';

type Align = '' | 'left' | 'center' | 'right';
interface Cell { text: string; from: number }
interface Row { cells: Cell[] }

/** Splits a table line into cells at unescaped pipes, with each cell's document offset. */
export function splitRow(line: string, lineFrom: number): Cell[] {
  let start = line.length - line.trimStart().length;
  if (line[start] === '|') start++;
  let end = line.trimEnd().length;
  if (end > start && line[end - 1] === '|' && line[end - 2] !== '\\') end--;
  const cells: Cell[] = [];
  let cellStart = start;
  for (let i = start; i <= end; i++) {
    if (i < end && line[i] === '\\') { i++; continue; }
    if (i === end || line[i] === '|') {
      const raw = line.slice(cellStart, i);
      cells.push({ text: raw.trim(), from: lineFrom + cellStart + (raw.length - raw.trimStart().length) });
      cellStart = i + 1;
    }
  }
  return cells;
}

function alignOf(cell: string): Align {
  const l = cell.startsWith(':'), r = cell.endsWith(':');
  return l && r ? 'center' : r ? 'right' : l ? 'left' : '';
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Inline Markdown in a cell as HTML: code, bold, italic, strikethrough, links, <br> and <u>. */
export function cellHtml(md: string): string {
  const codes: string[] = [];
  let s = md.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, _t, code) => `\u0000${codes.push(esc(code.trim())) - 1}\u0000`);
  s = esc(s.replace(/\\([\\|`*_~[\]()#<>])/g, (_, c) => `\u0001${c.charCodeAt(0)}\u0001`));
  s = s.replace(/&lt;br\s*\/?&gt;/gi, '<br>').replace(/&lt;(\/?)u&gt;/gi, '<$1u>')
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a, b) => `<strong>${a ?? b}</strong>`)
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*|(^|\W)_([^_\s][^_]*)_(?!\w)/g, (_, p1, a, p2, b) => `${p1 ?? p2}<em>${a ?? b}</em>`)
    .replace(/~~([^~]+)~~/g, '<s>$1</s>')
    .replace(/!?\[([^\]]*)\]\(([^)\s]*)[^)]*\)/g, '<span class="cm-table-link">$1</span>');
  return s.replace(/\u0001(\d+)\u0001/g, (_, n) => esc(String.fromCharCode(+n)))
    .replace(/\u0000(\d+)\u0000/g, (_, n) => `<code>${codes[+n]}</code>`);
}

class TableWidget extends WidgetType {
  constructor(readonly source: string, readonly head: Row, readonly aligns: Align[], readonly body: Row[]) { super(); }
  eq(o: TableWidget) { return o.source === this.source && o.head.cells[0]?.from === this.head.cells[0]?.from; }
  ignoreEvent(e: Event) { return e.type !== 'mousedown'; }

  toDOM(view: EditorView) {
    const wrap = document.createElement('div');
    wrap.className = 'cm-table-wrap';
    const table = document.createElement('table');
    table.className = 'cm-table';
    const width = this.aligns.length;
    const row = (r: Row, tag: 'th' | 'td') => {
      const tr = document.createElement('tr');
      for (let c = 0; c < width; c++) {
        const cell = document.createElement(tag);
        const src = r.cells[c];
        if (this.aligns[c]) cell.style.textAlign = this.aligns[c];
        cell.innerHTML = src ? cellHtml(src.text) : '';
        // Clicking a cell edits its text: the cursor goes to the end of it.
        const at = src ? src.from + src.text.length : r.cells[r.cells.length - 1]?.from ?? 0;
        cell.addEventListener('mousedown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          view.dispatch({ selection: { anchor: Math.min(at, view.state.doc.length) } });
          view.focus();
        });
        tr.append(cell);
      }
      return tr;
    };
    const thead = document.createElement('thead');
    thead.append(row(this.head, 'th'));
    const tbody = document.createElement('tbody');
    for (const r of this.body) tbody.append(row(r, 'td'));
    table.append(thead, tbody);
    wrap.append(table);
    return wrap;
  }
}

function tableDecorations(state: EditorState): DecorationSet {
  const doc = state.doc;
  const out: Range<Decoration>[] = [];
  const sel = state.selection.ranges;
  syntaxTree(state).iterate({
    enter: (ref) => {
      if (ref.name !== 'Table') return ref.name === 'Document' || ref.name === 'Blockquote' ? undefined : false;
      const first = doc.lineAt(ref.from), last = doc.lineAt(Math.max(ref.from, ref.to - (doc.sliceString(ref.to - 1, ref.to) === '\n' ? 1 : 0)));
      // The cursor anywhere in the table shows its Markdown.
      if (sel.some((r) => r.to >= first.from && r.from <= last.to)) return false;
      // Tables inside quotes or lists aren't drawn: their line prefixes would need keeping.
      if (first.from !== ref.from && doc.sliceString(first.from, ref.from).trim()) return false;
      const lines: { text: string; from: number }[] = [];
      for (let n = first.number; n <= last.number; n++) { const l = doc.line(n); lines.push({ text: l.text, from: l.from }); }
      if (lines.length < 2) return false;
      const head = { cells: splitRow(lines[0].text, lines[0].from) };
      const aligns = splitRow(lines[1].text, lines[1].from).map((c) => alignOf(c.text));
      while (aligns.length < head.cells.length) aligns.push('');
      const body = lines.slice(2).map((l) => ({ cells: splitRow(l.text, l.from) }));
      const widget = new TableWidget(doc.sliceString(first.from, last.to), head, aligns, body);
      out.push(Decoration.replace({ widget, block: true }).range(first.from, last.to));
      return false;
    },
  });
  return Decoration.set(out, true);
}

export const tablePreview = StateField.define<DecorationSet>({
  create: tableDecorations,
  update(deco, tr) {
    if (tr.docChanged || tr.selection || syntaxTree(tr.startState) !== syntaxTree(tr.state)) return tableDecorations(tr.state);
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});
