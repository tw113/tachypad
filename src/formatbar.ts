// Floating format bar: appears above a text selection with buttons that wrap or prefix the
// Markdown, the same edits a person would type. Each button toggles: pressing Bold on bold text
// takes the ** away again.

import { EditorSelection, EditorState, StateField, Text, Extension } from '@codemirror/state';
import { EditorView, Tooltip, keymap, showTooltip } from '@codemirror/view';

type Cmd = (view: EditorView) => boolean;

// ---------- Inline marks ----------

function toggleInline(open: string, close = open): Cmd {
  return (view) => {
    const { state } = view;
    view.dispatch(state.changeByRange((r) => {
      const doc = state.doc;
      const before = doc.sliceString(r.from - open.length, r.from);
      const after = doc.sliceString(r.to, r.to + close.length);
      const inner = doc.sliceString(r.from, r.to);
      // Marks just outside the selection: **|word|**
      if (r.from >= open.length && before === open && after === close && !isLonger(doc, r.from - open.length, r.to + close.length, open)) {
        return {
          changes: [{ from: r.from - open.length, to: r.from }, { from: r.to, to: r.to + close.length }],
          range: EditorSelection.range(r.from - open.length, r.to - open.length),
        };
      }
      // Marks inside the selection: |**word**|
      if (inner.length >= open.length + close.length && inner.startsWith(open) && inner.endsWith(close)
        && !(open === '*' && inner.startsWith('**') && !inner.startsWith('***'))) {
        return {
          changes: [{ from: r.from, to: r.from + open.length }, { from: r.to - close.length, to: r.to }],
          range: EditorSelection.range(r.from, r.to - open.length - close.length),
        };
      }
      return {
        changes: [{ from: r.from, insert: open }, { from: r.to, insert: close }],
        range: EditorSelection.range(r.from + open.length, r.to + open.length),
      };
    }));
    view.focus();
    return true;
  };
}

/** `*` next to `**` is bold, not italic: don't strip one star off a bold run. */
function isLonger(doc: Text, from: number, to: number, mark: string): boolean {
  if (mark !== '*') return false;
  return doc.sliceString(from - 1, from) === '*' && doc.sliceString(to, to + 1) === '*'
    ? doc.sliceString(from - 2, from - 1) !== '*' // *** is bold + italic: the single star is real
    : false;
}

const link: Cmd = (view) => {
  const { state } = view;
  view.dispatch(state.changeByRange((r) => {
    const text = state.sliceDoc(r.from, r.to);
    const isUrl = /^https?:\/\/\S+$/.test(text);
    const insert = isUrl ? `[](${text})` : `[${text}](url)`;
    // Select what still needs typing: the label for a pasted URL, the URL otherwise.
    const range = isUrl
      ? EditorSelection.cursor(r.from + 1)
      : EditorSelection.range(r.from + text.length + 3, r.from + text.length + 6);
    return { changes: { from: r.from, to: r.to, insert }, range };
  }));
  view.focus();
  return true;
};

// ---------- Line prefixes ----------

const LIST_PREFIX = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> ?)/;

function selectedLines(state: EditorState) {
  const seen = new Set<number>();
  const lines = [];
  for (const r of state.selection.ranges) {
    const first = state.doc.lineAt(r.from).number;
    // A selection that ends at the very start of a line doesn't take that line.
    let last = state.doc.lineAt(r.to).number;
    if (r.to > r.from && state.doc.lineAt(r.to).from === r.to) last--;
    for (let n = first; n <= Math.max(first, last); n++) if (!seen.has(n)) { seen.add(n); lines.push(state.doc.line(n)); }
  }
  return lines;
}

function togglePrefix(kind: 'bullet' | 'ordered' | 'quote'): Cmd {
  const has = {
    bullet: /^\s*[-*+] (?!\[[ xX]\] )/,
    ordered: /^\s*\d+[.)] /,
    quote: /^\s*> ?/,
  }[kind];
  return (view) => {
    const { state } = view;
    const lines = selectedLines(state).filter((l) => l.length > 0 || state.selection.ranges.every((r) => r.empty));
    if (!lines.length) return false;
    const removing = lines.every((l) => has.test(l.text));
    let n = 1;
    const changes = lines.map((l) => {
      const m = (removing ? has : LIST_PREFIX).exec(l.text);
      const indent = m?.[1] ?? /^\s*/.exec(l.text)![0];
      const strip = m ? m[0].length : indent.length;
      const insert = removing ? indent : indent + (kind === 'bullet' ? '- ' : kind === 'quote' ? '> ' : `${n++}. `);
      return { from: l.from, to: l.from + strip, insert };
    });
    view.dispatch({ changes, scrollIntoView: true });
    view.focus();
    return true;
  };
}

const codeBlock: Cmd = (view) => {
  const { state } = view;
  const lines = selectedLines(state);
  const first = lines[0], last = lines[lines.length - 1];
  const doc = state.doc;
  const above = first.number > 1 ? doc.line(first.number - 1) : null;
  const below = last.number < doc.lines ? doc.line(last.number + 1) : null;
  if (above && below && /^\s*```/.test(above.text) && /^\s*```\s*$/.test(below.text)) {
    view.dispatch({ changes: [{ from: above.from, to: first.from }, { from: last.to, to: below.to }] });
  } else if (/^\s*```/.test(first.text) && /^\s*```\s*$/.test(last.text) && lines.length > 1) {
    view.dispatch({ changes: [{ from: first.from, to: doc.line(first.number + 1).from }, { from: doc.line(last.number - 1).to, to: last.to }] });
  } else {
    const empty = state.selection.main.empty && first.length === 0;
    view.dispatch({
      changes: [{ from: first.from, insert: '```\n' }, { from: last.to, insert: '\n```' }],
      selection: empty ? EditorSelection.cursor(first.from + 4) : undefined,
    });
  }
  view.focus();
  return true;
};

// ---------- The bar ----------

const ICONS: Record<string, string> = {
  bold: '<path d="M4.5 2.5h4.2a2.8 2.8 0 0 1 0 5.6H4.5zM4.5 8.1h4.9a2.7 2.7 0 0 1 0 5.4H4.5z" stroke-width="1.7"/>',
  italic: '<path d="M6.5 2.5h6M3.5 13.5h6M10 2.5l-4 11"/>',
  underline: '<path d="M4.5 2.5v5a3.5 3.5 0 0 0 7 0v-5M3.5 14h9"/>',
  strike: '<path d="M2.5 8h11M11 4.2C10.4 3 9.3 2.5 8 2.5c-1.9 0-3.2 1-3.2 2.4 0 .9.5 1.6 1.4 2M5 11.6c.6 1.2 1.7 1.9 3.1 1.9 2 0 3.3-1 3.3-2.5 0-.5-.1-.9-.4-1.3"/>',
  code: '<path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3l-2 10"/>',
  link: '<path d="M6.8 9.2a3 3 0 0 0 4.3 0l2-2a3 3 0 0 0-4.3-4.3l-.9.9M9.2 6.8a3 3 0 0 0-4.3 0l-2 2a3 3 0 0 0 4.3 4.3l.9-.9"/>',
  ordered: '<path d="M7 4h7M7 8h7M7 12h7"/><path d="M2.3 2.8 3.3 2.3v3.4M2.2 9.2c.2-.5.6-.8 1.1-.8.6 0 1 .4 1 .9 0 .8-2.1 1.7-2.1 2.7h2.2" stroke-width="1.1"/>',
  bullet: '<path d="M7 4h7M7 8h7M7 12h7"/><circle cx="3" cy="4" r="1" fill="currentColor" stroke="none"/><circle cx="3" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="3" cy="12" r="1" fill="currentColor" stroke="none"/>',
  quote: '<path d="M3 9.5h3v3.5H3zM3 9.5c0-3 .8-4.5 3-5.5M9.5 9.5h3v3.5h-3zM9.5 9.5c0-3 .8-4.5 3-5.5" stroke-linejoin="round"/>',
  codeblock: '<rect x="2" y="2.5" width="12" height="11" rx="2"/><path d="M6.5 6 4.5 8l2 2M9.5 6l2 2-2 2"/>',
};

interface Btn { id: string; title: string; run: Cmd }

const GROUPS: Btn[][] = [
  [
    { id: 'bold', title: 'Bold (Ctrl+B)', run: toggleInline('**') },
    { id: 'italic', title: 'Italic (Ctrl+I)', run: toggleInline('*') },
    { id: 'underline', title: 'Underline (Ctrl+U)', run: toggleInline('<u>', '</u>') },
    { id: 'strike', title: 'Strikethrough (Ctrl+Shift+X)', run: toggleInline('~~') },
    { id: 'code', title: 'Inline code (Ctrl+`)', run: toggleInline('`') },
    { id: 'link', title: 'Link (Ctrl+K)', run: link },
  ],
  [
    { id: 'ordered', title: 'Numbered list', run: togglePrefix('ordered') },
    { id: 'bullet', title: 'Bulleted list', run: togglePrefix('bullet') },
  ],
  [
    { id: 'quote', title: 'Quote', run: togglePrefix('quote') },
    { id: 'codeblock', title: 'Code block', run: codeBlock },
  ],
];

function buildBar(view: EditorView): HTMLElement {
  const bar = document.createElement('div');
  bar.className = 'cm-formatbar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Format');
  GROUPS.forEach((group, i) => {
    if (i) { const sep = document.createElement('span'); sep.className = 'cm-formatbar-sep'; bar.append(sep); }
    for (const b of group) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.title = b.title;
      btn.setAttribute('aria-label', b.title.replace(/ \(.*\)$/, ''));
      btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round">${ICONS[b.id]}</svg>`;
      // mousedown, not click: keep the editor's selection and focus.
      btn.addEventListener('mousedown', (e) => { e.preventDefault(); b.run(view); });
      bar.append(btn);
    }
  });
  return bar;
}

function barTooltip(state: EditorState): Tooltip | null {
  const r = state.selection.main;
  if (r.empty) return null;
  // Don't cover the text: sit above the line where the selection starts.
  return { pos: r.from, end: r.to, above: true, strictSide: false, arrow: false, create: (view) => ({ dom: buildBar(view), offset: { x: 0, y: 6 } }) };
}

/** Hidden while the mouse is still dragging, so the bar doesn't chase the pointer. */
let dragging = false;

const barField = StateField.define<Tooltip | null>({
  create: barTooltip,
  update(value, tr) {
    if (!tr.docChanged && !tr.selection) return value;
    const next = barTooltip(tr.state);
    // Keep the same bar (no flicker) while the selection only moves.
    if (value && next) return { ...value, pos: next.pos, end: next.end };
    return next;
  },
  provide: (f) => showTooltip.from(f, (t) => (dragging ? null : t)),
});

const dragTracker = EditorView.domEventHandlers({
  mousedown(_e, view) {
    dragging = true;
    const up = () => {
      dragging = false;
      window.removeEventListener('mouseup', up);
      // Nudge the tooltip facet to re-read now that the drag has ended.
      view.dispatch({ selection: view.state.selection });
    };
    window.addEventListener('mouseup', up);
    return false;
  },
});

const formatKeymap = keymap.of([
  { key: 'Mod-b', run: toggleInline('**') },
  { key: 'Mod-i', run: toggleInline('*') },
  { key: 'Mod-u', run: toggleInline('<u>', '</u>') },
  { key: 'Mod-Shift-x', run: toggleInline('~~') },
  { key: 'Mod-`', run: toggleInline('`') },
  { key: 'Mod-k', run: link },
]);

export function formatBar(): Extension {
  return [barField, dragTracker, formatKeymap];
}
