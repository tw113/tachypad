// Converts clipboard HTML (web pages, Word, Outlook, Google Docs) to Markdown.
// Handles headings, paragraphs, bold/italic/underline/strikethrough (as tags or as inline
// styles), links, images with web addresses, code, quotes, lists (including Word's
// paragraph-style lists), tables and rules. Layout tables in emails are unwrapped.

import { toMarkdownTable } from './smartpaste';

const BLOCK_TAGS = ['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'HR',
  'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'ASIDE', 'NAV', 'FIGURE', 'FIGCAPTION', 'DL', 'DT', 'DD', 'ADDRESS', 'CENTER', 'BODY'];
const BLOCK = new Set(BLOCK_TAGS);
const BLOCK_SEL = BLOCK_TAGS.filter((t) => t !== 'BODY').join(',');
const SKIP = new Set(['SCRIPT', 'STYLE', 'HEAD', 'META', 'LINK', 'TITLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'BUTTON', 'SELECT', 'TEXTAREA', 'IFRAME', 'OBJECT', 'CANVAS', 'VIDEO', 'AUDIO']);

/** Markdown for the HTML, or '' if there is nothing to keep. */
export function htmlToMarkdown(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out: string[] = [];
  blocks(doc.body, out);
  return out.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Clipboard HTML that is really code from an editor (VS Code and the like) keeps its plain text. */
export function isCodeHtml(html: string): boolean {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const first = doc.body.firstElementChild as HTMLElement | null;
  return !!first && /white-space:\s*pre/i.test(first.getAttribute('style') ?? '');
}

const isEl = (n: Node): n is HTMLElement => n.nodeType === 1;
const style = (el: Element) => (el.getAttribute('style') ?? '').toLowerCase();

/** A block, or an inline element wrapping blocks (Google Docs wraps everything in a <b>). */
function isBlock(n: Node): n is HTMLElement {
  return isEl(n) && (BLOCK.has(n.tagName) || (!SKIP.has(n.tagName) && !!n.querySelector(BLOCK_SEL)));
}

function wordListLevel(n: Node): number {
  if (!isEl(n) || n.tagName !== 'P') return 0;
  const s = style(n);
  if (!/mso-list:\s*l\d/.test(s)) return 0;
  return Number(s.match(/level(\d+)/)?.[1] ?? 1);
}

function wordListId(n: Node): string {
  return style(n as Element).match(/mso-list:\s*(l\d+)/)?.[1] ?? '';
}

function blocks(parent: Node, out: string[]) {
  let run = '';
  const flush = () => {
    const t = paragraph(run);
    if (t) out.push(t);
    run = '';
  };
  const kids = [...parent.childNodes];
  for (let i = 0; i < kids.length; i++) {
    const n = kids[i];
    if (isEl(n) && SKIP.has(n.tagName)) continue;
    if (wordListLevel(n)) {
      flush();
      // One Word list is the run of paragraphs with the same list id (l0, l1...).
      const id = wordListId(n);
      const items: HTMLElement[] = [];
      for (; i < kids.length; i++) {
        const k = kids[i];
        if (wordListLevel(k) && wordListId(k) === id) items.push(k as HTMLElement);
        else if (k.nodeType === 3 && !k.textContent!.trim()) continue;
        else break;
      }
      i--;
      out.push(wordList(items));
    } else if (isBlock(n)) {
      flush();
      block(n, out);
    } else run += inline(n);
  }
  flush();
}

function block(el: HTMLElement, out: string[]) {
  const tag = el.tagName;
  if (/^H[1-6]$/.test(tag)) {
    const text = oneLine(inlineOf(el));
    if (text) out.push('#'.repeat(Number(tag[1])) + ' ' + text);
  } else if (tag === 'P' && /\bMsoTitle\b/.test(el.className)) {
    const text = oneLine(inlineOf(el));
    if (text) out.push('# ' + text);
  } else if (tag === 'UL' || tag === 'OL') {
    const s = list(el);
    if (s) out.push(s);
  } else if (tag === 'LI') {
    out.push(listItem(el, '-'));
  } else if (tag === 'BLOCKQUOTE') {
    const inner: string[] = [];
    blocks(el, inner);
    if (inner.length) out.push(inner.join('\n\n').split('\n').map((l) => (l ? '> ' + l : '>')).join('\n'));
  } else if (tag === 'PRE') {
    const code = preText(el).replace(/\n$/, '');
    if (!code.trim()) return;
    const lang = (el.className + ' ' + (el.querySelector('code')?.className ?? '')).match(/(?:language|lang)-([\w+#-]+)/)?.[1] ?? '';
    const fence = '`'.repeat(Math.max(3, ...[...code.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));
    out.push(fence + lang + '\n' + code + '\n' + fence);
  } else if (tag === 'HR') {
    out.push('---');
  } else if (tag === 'TABLE') {
    table(el as HTMLTableElement, out);
  } else {
    blocks(el, out);
  }
}

// ---------- Lists ----------

function list(el: HTMLElement): string {
  const ordered = el.tagName === 'OL';
  let n = Number(el.getAttribute('start') ?? 1) || 1;
  const lines: string[] = [];
  for (const li of el.children) {
    if (li.tagName === 'LI') lines.push(listItem(li as HTMLElement, ordered ? `${n++}.` : '-'));
    else if (li.tagName === 'UL' || li.tagName === 'OL') lines.push(indent(list(li as HTMLElement), ordered ? '   ' : '  '));
  }
  return lines.filter(Boolean).join('\n');
}

function listItem(li: HTMLElement, marker: string): string {
  const box = li.querySelector('input[type=checkbox]') as HTMLInputElement | null;
  const inner: string[] = [];
  blocks(li, inner);
  let body = inner.join('\n');
  if (box) body = (box.hasAttribute('checked') ? '[x] ' : '[ ] ') + body;
  const pad = ' '.repeat(marker.length + 1);
  return marker + ' ' + indent(body, pad).slice(pad.length);
}

function indent(s: string, pad: string) {
  return s.split('\n').map((l) => (l ? pad + l : l)).join('\n');
}

/** Word writes lists as paragraphs with mso-list styles and a typed marker ("·", "1.", "a)"). */
function wordList(items: HTMLElement[]): string {
  const counters: number[] = [];
  const pads: string[] = [''];
  return items.map((p) => {
    const level = wordListLevel(p);
    const mark = p.querySelector('[style*="mso-list:Ignore" i], [style*="mso-list: Ignore" i]')?.textContent?.replace(/\s+/g, '') ?? '';
    const ordered = /^[0-9a-zA-Z]{1,4}[.)]$/.test(mark);
    counters.length = level;
    counters[level - 1] = (counters[level - 1] ?? 0) + 1;
    const marker = ordered ? `${counters[level - 1]}.` : '-';
    pads.length = level;
    const pad = pads[level - 1] ?? pads[pads.length - 1] ?? '';
    pads[level] = pad + ' '.repeat(marker.length + 1);
    return pad + marker + ' ' + oneLine(inlineOf(p));
  }).join('\n');
}

// ---------- Tables ----------

function table(el: HTMLTableElement, out: string[]) {
  const rows = [...el.rows].filter((r) => r.closest('table') === el);
  const width = Math.max(0, ...rows.map((r) => r.cells.length));
  // Emails lay out with tables: one column, or tables inside tables, is layout, not data.
  if (width < 2 || el.querySelector('table')) {
    for (const r of rows) for (const c of r.cells) blocks(c, out);
    return;
  }
  const cells = rows.map((r) => {
    const row = [...r.cells].map((c) => {
      const inner: string[] = [];
      blocks(c, inner);
      return inner.join('\n');
    });
    while (row.length < width) row.push('');
    return row;
  }).filter((r) => r.some((c) => c.trim()));
  if (cells.length) out.push(toMarkdownTable(cells));
}

// ---------- Inline ----------

function inlineOf(el: Node): string {
  return [...el.childNodes].map(inline).join('');
}

function inline(n: Node): string {
  if (n.nodeType === 3) return escapeText((n.textContent ?? '').replace(/[\s\u00a0]+/g, ' '));
  if (!isEl(n) || SKIP.has(n.tagName)) return '';
  const tag = n.tagName;
  const s = style(n);
  if (/mso-list:\s*ignore/.test(s) || /display:\s*none/.test(s)) return '';
  if (tag === 'BR') return '\n';
  if (tag === 'IMG') {
    const src = n.getAttribute('src') ?? '';
    return /^https?:\/\//i.test(src) ? `![${(n.getAttribute('alt') ?? '').replace(/[[\]]/g, '')}](${src.replace(/ /g, '%20')})` : '';
  }
  if (tag === 'INPUT') return '';
  if (tag === 'CODE' || tag === 'KBD' || tag === 'TT' || tag === 'SAMP') {
    const code = (n.textContent ?? '').replace(/[\s\u00a0]+/g, ' ');
    if (!code.trim()) return code;
    const ticks = '`'.repeat(Math.max(1, ...[...code.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    const padded = code.startsWith('`') || code.endsWith('`') ? ` ${code} ` : code;
    return ticks + padded + ticks;
  }
  let text = inlineOf(n);
  if (tag === 'A') {
    const href = n.getAttribute('href') ?? '';
    if (!/^(https?:|mailto:)/i.test(href) || !text.trim()) return text;
    if (text.trim() === href || 'mailto:' + text.trim() === href) return text;
    return wrap(text, '[', `](${href.replace(/ /g, '%20').replace(/\)/g, '%29')})`);
  }
  const bold = tag === 'STRONG' || (tag === 'B' && !/font-weight:\s*(normal|[1-4]00)/.test(s)) || /font-weight:\s*(bold|[6-9]00)/.test(s);
  const italic = tag === 'EM' || tag === 'I' || tag === 'CITE' || tag === 'DFN' || /font-style:\s*italic/.test(s);
  const strike = tag === 'S' || tag === 'STRIKE' || tag === 'DEL' || /text-decoration[^;]*line-through/.test(s);
  const under = tag === 'U' || tag === 'INS' || /text-decoration[^;]*underline/.test(s);
  if (under) text = wrap(text, '<u>', '</u>');
  if (strike) text = wrap(text, '~~', '~~');
  if (italic) text = wrap(text, '*', '*');
  if (bold) text = wrap(text, '**', '**');
  return text;
}

/** Puts markers around the text, keeping surrounding spaces outside (`** a**` doesn't render). */
function wrap(text: string, open: string, close: string): string {
  const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
  if (!m[2]) return text;
  return m[1] + open + m[2] + close + m[3];
}

function escapeText(s: string) {
  return s.replace(/([\\`*])/g, '\\$1').replace(/<(?=[a-z/!])/gi, '\\<');
}

/** Tidies an inline run into a paragraph: trimmed lines, joined runs of the same marker, block markers escaped. */
function paragraph(run: string): string {
  return tidy(run).split('\n').map((l) => l.trim()).filter((l, i, a) => l || (i > 0 && a[i - 1]))
    .map((l) => l.replace(/^(#{1,6}\s|>|[-+]\s)/, '\\$1').replace(/^(\d+)([.)]\s)/, '$1\\$2'))
    .join('\n').trim();
}

function tidy(s: string) {
  return s.replace(/\*\*\*\*|~~~~|<\/u><u>/g, '').replace(/ {2,}/g, ' ');
}

function oneLine(s: string) {
  return tidy(s).replace(/\s*\n\s*/g, ' ').trim();
}

function preText(el: Node): string {
  if (el.nodeType === 3) return el.textContent ?? '';
  if (isEl(el) && el.tagName === 'BR') return '\n';
  const t = [...el.childNodes].map(preText).join('');
  // A <div> per line (some code viewers) ends each line.
  return isEl(el) && (el.tagName === 'DIV' || el.tagName === 'P') && !t.endsWith('\n') ? t + '\n' : t;
}
