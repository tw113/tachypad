// Live preview for CodeMirror 6: the document stays the exact Markdown text; formatting is
// drawn on top with decorations. Syntax marks (#, **, [](), - [ ]) hide except on the line
// the cursor is on, so `### ` turns into a heading as you type and the file is never rewritten.

import { syntaxTree } from '@codemirror/language';
import { EditorState, Range, StateField, Extension } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { cleanTag, findTags, tagEdit } from './notes';
import { tablePreview } from './tablepreview';

export interface LiveOptions {
  /** Called with a link's target when a rendered link is clicked. */
  openLink: (href: string) => void;
  /** Tags used anywhere in the folder, for suggestions. */
  allTags: () => string[];
  /** URL the window can load for an image link in the open note, or null if it can't be shown. */
  imageSrc: (href: string) => string | null;
}

const hide = Decoration.replace({});
const faint = Decoration.mark({ class: 'cm-md-mark' });
const lineClass = (cls: string) => Decoration.line({ class: cls });

class BulletWidget extends WidgetType {
  eq() { return true; }
  toDOM() { const s = document.createElement('span'); s.className = 'cm-bullet'; s.textContent = '•'; return s; }
}

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean, readonly pos: number) { super(); }
  eq(o: CheckboxWidget) { return o.checked === this.checked && o.pos === this.pos; }
  toDOM(view: EditorView) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'cm-task';
    box.checked = this.checked;
    box.setAttribute('aria-label', this.checked ? 'Mark as not done' : 'Mark as done');
    box.addEventListener('mousedown', (e) => e.preventDefault());
    box.addEventListener('click', (e) => {
      e.preventDefault();
      view.dispatch({ changes: { from: this.pos + 1, to: this.pos + 2, insert: this.checked ? ' ' : 'x' } });
    });
    return box;
  }
  ignoreEvent() { return true; }
}

class BreakWidget extends WidgetType {
  eq() { return true; }
  toDOM() { return document.createElement('br'); }
  ignoreEvent() { return false; }
}

class ImageWidget extends WidgetType {
  constructor(readonly src: string, readonly alt: string) { super(); }
  eq(o: ImageWidget) { return o.src === this.src && o.alt === this.alt; }
  toDOM() {
    const wrap = document.createElement('span');
    wrap.className = 'cm-image';
    const img = document.createElement('img');
    img.src = this.src;
    img.alt = this.alt;
    img.draggable = false;
    img.addEventListener('error', () => { wrap.classList.add('cm-image-missing'); wrap.textContent = 'Image not found: ' + (this.alt || this.src); });
    wrap.append(img);
    return wrap;
  }
  // Clicks go to the editor, which puts the cursor on the image's line and shows its Markdown.
  ignoreEvent() { return false; }
}

function linkHref(text: string): string | null {
  if (/^https?:\/\//i.test(text) || /^mailto:/i.test(text)) return text;
  if (/^www\./i.test(text)) return 'https://' + text;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return 'mailto:' + text;
  return null;
}

function activeLines(state: EditorState): Set<number> {
  const lines = new Set<number>();
  for (const r of state.selection.ranges) {
    const a = state.doc.lineAt(r.from).number, b = state.doc.lineAt(r.to).number;
    for (let n = a; n <= b; n++) lines.add(n);
  }
  return lines;
}

function quoteDepth(node: { name: string; parent: unknown }): number {
  let depth = 0;
  let current: { name: string; parent: unknown } | null = node;
  while (current) {
    if (current.name === 'Blockquote') depth++;
    current = (current.parent ?? null) as { name: string; parent: unknown } | null;
  }
  return depth;
}

function rangeActive(doc: { line(n: number): { from: number; to: number } }, active: Set<number>, from: number, to: number): boolean {
  for (const n of active) {
    const line = doc.line(n);
    if (line.to >= from && line.from <= to) return true;
  }
  return false;
}

function children(node: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) out.push(c);
  return out;
}

function buildDecorations(view: EditorView, imageSrc: LiveOptions['imageSrc']): DecorationSet {
  const { state } = view;
  const doc = state.doc;
  const active = activeLines(state);
  const isActive = (pos: number) => active.has(doc.lineAt(pos).number);
  const out: Range<Decoration>[] = [];
  const eachLine = (from: number, to: number, cls: string) => {
    for (let pos = from; pos <= to;) {
      const line = doc.lineAt(pos);
      out.push(lineClass(cls).range(line.from));
      pos = line.to + 1;
    }
  };
  // Hides a mark plus one following space, never past the end of its line.
  const hideMark = (from: number, to: number, withSpace = false) => {
    let end = to;
    if (withSpace && end < doc.lineAt(from).to && doc.sliceString(end, end + 1) === ' ') end++;
    if (end > from) out.push(hide.range(from, end));
  };

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from, to,
      enter: (ref) => {
        const name = ref.name;
        const node = ref.node;
        const on = isActive(ref.from);

        const heading = /^ATXHeading(\d)$/.exec(name);
        if (heading) { out.push(lineClass('cm-h cm-h' + heading[1]).range(doc.lineAt(ref.from).from)); return; }
        if (name === 'FrontMatter') { eachLine(ref.from, Math.max(ref.from, ref.to - 1), 'cm-frontmatter'); return false; }
        if (name === 'SetextHeading1' || name === 'SetextHeading2') { out.push(lineClass('cm-h cm-h' + name.slice(-1)).range(doc.lineAt(ref.from).from)); return; }
        if (name === 'LinkReference') {
          if (!rangeActive(doc, active, ref.from, ref.to)) eachLine(ref.from, Math.max(ref.from, ref.to - 1), 'cm-ref-off');
          return false;
        }

        switch (name) {
          case 'HeaderMark': {
            const parent = node.parent?.name ?? '';
            if (parent.startsWith('ATXHeading')) on ? out.push(faint.range(ref.from, ref.to)) : hideMark(ref.from, ref.to, true);
            else if (parent.startsWith('SetextHeading') && node.parent) {
              const show = rangeActive(doc, active, node.parent.from, node.parent.to);
              if (show) out.push(faint.range(ref.from, ref.to));
              else out.push(lineClass('cm-setext-off').range(doc.lineAt(ref.from).from));
            }
            return;
          }
          case 'Escape':
            // The node is the backslash plus the escaped character. Hide the slash away from the cursor.
            on ? out.push(faint.range(ref.from, ref.from + 1)) : hideMark(ref.from, ref.from + 1);
            return;
          case 'Emphasis': out.push(Decoration.mark({ class: 'cm-em' }).range(ref.from, ref.to)); return;
          case 'StrongEmphasis': out.push(Decoration.mark({ class: 'cm-strong' }).range(ref.from, ref.to)); return;
          case 'Strikethrough': out.push(Decoration.mark({ class: 'cm-strike' }).range(ref.from, ref.to)); return;
          case 'InlineCode': out.push(Decoration.mark({ class: 'cm-inline-code' }).range(ref.from, ref.to)); return;
          case 'EmphasisMark':
          case 'StrikethroughMark':
            on ? out.push(faint.range(ref.from, ref.to)) : hideMark(ref.from, ref.to);
            return;
          case 'CodeMark':
            on ? out.push(faint.range(ref.from, ref.to)) : hideMark(ref.from, ref.to);
            return;
          case 'FencedCode':
          case 'CodeBlock': {
            eachLine(ref.from, ref.to, 'cm-codeblock');
            out.push(lineClass('cm-codeblock-first').range(doc.lineAt(ref.from).from));
            out.push(lineClass('cm-codeblock-last').range(doc.lineAt(Math.max(ref.from, ref.to - 1)).from));
            return;
          }
          case 'HTMLTag': {
            const raw = doc.sliceString(ref.from, ref.to);
            const tag = /^<(\/?)([a-zA-Z][\w-]*)\b[^>]*?(\/?)>$/.exec(raw);
            if (!tag) return;
            const tagName = tag[2].toLowerCase();
            const closing = tag[1] === '/';
            if (tagName === 'br' && !closing) {
              if (on) out.push(faint.range(ref.from, ref.to));
              else out.push(Decoration.replace({ widget: new BreakWidget() }).range(ref.from, ref.to));
              return;
            }
            const cls = tagName === 'u' ? 'cm-underline' : tagName === 'b' || tagName === 'strong' ? 'cm-strong' : tagName === 'i' || tagName === 'em' ? 'cm-em' : '';
            if (!cls || closing) return;
            const endMark = `</${tagName}>`;
            let close = node.nextSibling;
            while (close && !(close.name === 'HTMLTag' && doc.sliceString(close.from, close.to).toLowerCase() === endMark)) close = close.nextSibling;
            if (!close) return;
            if (close.from > ref.to) out.push(Decoration.mark({ class: cls }).range(ref.to, close.from));
            if (on) { out.push(faint.range(ref.from, ref.to)); out.push(faint.range(close.from, close.to)); }
            else { hideMark(ref.from, ref.to); hideMark(close.from, close.to); }
            return;
          }
          case 'HTMLBlock': {
            const text = doc.sliceString(ref.from, ref.to).replace(/\s+$/, '');
            const wrapped = /^<div>([^<]*)<\/div>$/i.exec(text);
            if (!wrapped) return;
            const openEnd = ref.from + '<div>'.length;
            const closeStart = ref.from + text.length - '</div>'.length;
            if (on) { out.push(faint.range(ref.from, openEnd)); out.push(faint.range(closeStart, ref.from + text.length)); }
            else { hideMark(ref.from, openEnd); hideMark(closeStart, ref.from + text.length); }
            return false;
          }
          case 'Autolink': {
            const kids = children(node);
            const marks = kids.filter((k) => k.name === 'LinkMark');
            const url = kids.find((k) => k.name === 'URL');
            const href = url ? doc.sliceString(url.from, url.to) : '';
            const target = linkHref(href);
            if (target && url) out.push(Decoration.mark({ class: 'cm-link', attributes: { 'data-href': target } }).range(url.from, url.to));
            if (on) { for (const m of marks) out.push(faint.range(m.from, m.to)); }
            else { for (const m of marks) hideMark(m.from, m.to); }
            return false;
          }
          case 'URL': {
            if (node.parent && /^(Link|Image|Autolink)$/.test(node.parent.name)) return;
            const href = doc.sliceString(ref.from, ref.to);
            const target = linkHref(href);
            if (!target) return;
            out.push(Decoration.mark({ class: 'cm-link', attributes: { 'data-href': target } }).range(ref.from, ref.to));
            return;
          }
          case 'CodeInfo': on ? out.push(faint.range(ref.from, ref.to)) : hideMark(ref.from, ref.to); return;
          case 'HardBreak': {
            const slash = doc.sliceString(ref.from, ref.from + 1) === '\\';
            if (slash) on ? out.push(faint.range(ref.from, ref.from + 1)) : hideMark(ref.from, ref.from + 1);
            return;
          }
          case 'Blockquote': {
            const depth = Math.min(quoteDepth(node), 3);
            eachLine(ref.from, ref.to, depth > 1 ? 'cm-quote cm-quote-' + depth : 'cm-quote');
            return;
          }
          case 'QuoteMark': on ? out.push(faint.range(ref.from, ref.to)) : hideMark(ref.from, ref.to, true); return;
          case 'HorizontalRule':
            out.push(lineClass('cm-hr').range(doc.lineAt(ref.from).from));
            if (!on) out.push(hide.range(ref.from, ref.to));
            return;
          case 'Link': {
            const kids = children(node);
            const marks = kids.filter((k) => k.name === 'LinkMark');
            const url = kids.find((k) => k.name === 'URL');
            if (marks.length < 2) return;
            const labelFrom = marks[0].to, labelTo = marks[1].from;
            const href = url ? doc.sliceString(url.from, url.to) : '';
            if (labelTo > labelFrom) out.push(Decoration.mark({ class: 'cm-link', attributes: { 'data-href': href } }).range(labelFrom, labelTo));
            if (on) { for (const m of marks) out.push(faint.range(m.from, m.to)); if (url) out.push(faint.range(url.from, url.to)); }
            else { hideMark(ref.from, labelFrom); hideMark(labelTo, ref.to); }
            return false;
          }
          case 'Image': {
            const kids = children(node);
            const marks = kids.filter((k) => k.name === 'LinkMark');
            const url = kids.find((k) => k.name === 'URL');
            const src = url ? imageSrc(doc.sliceString(url.from, url.to)) : null;
            if (!src || marks.length < 2) return false;
            const alt = doc.sliceString(marks[0].to, marks[1].from);
            const widget = new ImageWidget(src, alt);
            // Away from the cursor the image replaces its Markdown; on the cursor's line both show.
            if (on) { for (const m of marks) out.push(faint.range(m.from, m.to)); out.push(faint.range(url!.from, url!.to)); out.push(Decoration.widget({ widget, side: 1 }).range(ref.to)); }
            else out.push(Decoration.replace({ widget }).range(ref.from, ref.to));
            return false;
          }
          case 'ListMark': {
            const item = node.parent;
            const isBullet = item?.parent?.name === 'BulletList';
            const isTask = !!item && children(item).some((k) => k.name === 'Task');
            if (on) { out.push(faint.range(ref.from, ref.to)); return; }
            if (isTask) hideMark(ref.from, ref.to, true);
            else if (isBullet) out.push(Decoration.replace({ widget: new BulletWidget() }).range(ref.from, ref.to));
            else out.push(Decoration.mark({ class: 'cm-ordered' }).range(ref.from, ref.to));
            return;
          }
          case 'TaskMarker': {
            const checked = /x/i.test(doc.sliceString(ref.from, ref.to));
            const task = node.parent;
            if (checked && task) out.push(Decoration.mark({ class: 'cm-done' }).range(ref.to, task.to));
            if (on) out.push(faint.range(ref.from, ref.to));
            else out.push(Decoration.replace({ widget: new CheckboxWidget(checked, ref.from) }).range(ref.from, ref.to));
            return;
          }
        }
        return undefined;
      },
    });
  }
  return Decoration.set(out, true);
}

const livePlugin = (imageSrc: LiveOptions['imageSrc']) => ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = buildDecorations(view, imageSrc); }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) {
        this.decorations = buildDecorations(u.view, imageSrc);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

// ---- Tag bar: the note's last line (#tag #tag) drawn as chips with add and remove ----

let reopenTagInput = false;

class TagBarWidget extends WidgetType {
  constructor(readonly tags: string[], readonly allTags: () => string[]) { super(); }
  eq(o: TagBarWidget) { return o.tags.join(' ') === this.tags.join(' '); }
  ignoreEvent() { return true; }

  toDOM(view: EditorView) {
    const bar = document.createElement('div');
    bar.className = 'cm-tagbar';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Tags');
    const setTags = (tags: string[]) => {
      const e = tagEdit(view.state.doc.toString(), tags);
      view.dispatch({ changes: e });
    };
    for (const t of this.tags) {
      const chip = document.createElement('span');
      chip.className = 'cm-tag';
      chip.textContent = '#' + t;
      const x = document.createElement('button');
      x.className = 'cm-tag-x';
      x.setAttribute('aria-label', `Remove tag ${t}`);
      x.textContent = '×';
      x.addEventListener('click', () => setTags(this.tags.filter((k) => k !== t)));
      chip.append(x);
      bar.append(chip);
    }
    const add = document.createElement('button');
    add.className = 'cm-tag-add';
    add.textContent = '+ tag';
    const openInput = () => {
      const input = document.createElement('input');
      input.className = 'cm-tag-input';
      input.placeholder = 'tag, then Enter';
      input.setAttribute('aria-label', 'New tag');
      const list = document.createElement('datalist');
      list.id = 'tachypad-tags-' + Math.random().toString(36).slice(2);
      for (const t of this.allTags().filter((t) => !this.tags.includes(t))) {
        const o = document.createElement('option'); o.value = t; list.append(o);
      }
      input.setAttribute('list', list.id);
      let done = false;
      const commit = (keepOpen: boolean) => {
        if (done) return;
        const t = cleanTag(input.value);
        if (t && !this.tags.includes(t)) { done = true; reopenTagInput = keepOpen; setTags([...this.tags, t]); }
        else if (!keepOpen) { done = true; add.hidden = false; input.remove(); list.remove(); }
        else input.value = '';
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); commit(false); }
        else if (e.key === ',' || e.key === ' ') { e.preventDefault(); commit(true); }
        else if (e.key === 'Escape') { e.preventDefault(); done = true; input.remove(); list.remove(); add.hidden = false; view.focus(); }
        else if (e.key === 'Backspace' && !input.value && this.tags.length) { e.preventDefault(); done = true; reopenTagInput = true; setTags(this.tags.slice(0, -1)); }
      });
      input.addEventListener('blur', () => commit(false));
      add.hidden = true;
      bar.append(input, list);
      setTimeout(() => input.focus(), 0);
    };
    // Keep the editor from taking focus on mousedown, so the tag input can have it.
    bar.addEventListener('mousedown', (e) => { if ((e.target as HTMLElement).closest('button')) e.preventDefault(); });
    add.addEventListener('click', openInput);
    bar.append(add);
    if (reopenTagInput) { reopenTagInput = false; openInput(); }
    return bar;
  }
}

function tagDecorations(state: EditorState, allTags: () => string[]): DecorationSet {
  const doc = state.doc;
  if (!doc.length) return Decoration.none;
  const text = doc.toString();
  const found = findTags(text);
  const widget = new TagBarWidget(found.tags, allTags);
  if (found.lineFrom < 0) return Decoration.set([Decoration.widget({ widget, block: true, side: 1 }).range(doc.length)]);
  // A note that is only a tag line stays as text, so there is still a line to type on.
  if (found.lineFrom === 0) return Decoration.none;
  // Only the tag line is replaced: blank lines above it stay editable, which is where new text goes.
  return Decoration.set([Decoration.replace({ widget, block: true }).range(found.lineFrom, doc.length)]);
}

function tagBar(allTags: () => string[]): Extension {
  const field = StateField.define<DecorationSet>({
    create: (s) => tagDecorations(s, allTags),
    update: (deco, tr) => (tr.docChanged ? tagDecorations(tr.state, allTags) : deco),
    provide: (f) => [EditorView.decorations.from(f), EditorView.atomicRanges.of((v) => v.state.field(f))],
  });
  return field;
}

function linkClicks(open: (href: string) => void): Extension {
  return EditorView.domEventHandlers({
    mousedown(e, view) {
      const el = (e.target as HTMLElement).closest('.cm-link') as HTMLElement | null;
      if (!el || e.button !== 0) return false;
      const pos = view.posAtDOM(el);
      const onCursorLine = activeLines(view.state).has(view.state.doc.lineAt(pos).number);
      if (onCursorLine && !e.ctrlKey) return false;
      e.preventDefault();
      open(el.dataset.href || '');
      return true;
    },
  });
}

export function livePreview(opts: LiveOptions): Extension {
  return [livePlugin(opts.imageSrc), tablePreview, tagBar(opts.allTags), linkClicks(opts.openLink), EditorView.editorAttributes.of({ class: 'cm-live' })];
}
