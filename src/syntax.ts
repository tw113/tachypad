// Markdown view syntax colors. CodeMirror's Markdown parser tags each piece of syntax;
// each tag gets a class here, and each class is colored from the theme's tokenColors by
// looking up the TextMate scopes VS Code's own Markdown grammar gives that piece.

import type { Input } from '@lezer/common';
import type { BlockContext, MarkdownConfig } from '@lezer/markdown';
import { Tag, styleTags, tagHighlighter, tags as t } from '@lezer/highlight';
import { frontMatterSkip } from './notes';

export interface TokenRule {
  scope?: string | string[];
  settings: { foreground?: string; fontStyle?: string };
}

// Tags the stock parser lumps together (every "#", ">", "-" and "`" is one tag there).
const md = {
  headerMark: Tag.define(), quoteMark: Tag.define(), listMark: Tag.define(),
  inlineCode: Tag.define(), codeBlock: Tag.define(), codeInfo: Tag.define(), linkLabel: Tag.define(),
};

/** A leading YAML or TOML block, so its closing `---` is not a rule or a setext heading. */
export const frontMatterBlock: MarkdownConfig = {
  defineNodes: [{ name: 'FrontMatter', block: true }],
  parseBlock: [{
    name: 'FrontMatter',
    before: 'HorizontalRule',
    parse(cx, line) {
      if (cx.parsedPos !== 0 || line.pos !== 0) return false;
      const input = (cx as BlockContext & { input: Input }).input;
      const skip = frontMatterSkip(input.read(0, input.length));
      if (!skip) return false;
      while (cx.lineStart < skip) {
        if (!cx.nextLine()) break;
      }
      cx.addElement(cx.elt('FrontMatter', 0, skip));
      return true;
    },
  }],
};

export const markdownSyntaxTags: MarkdownConfig = {
  props: [styleTags({
    HeaderMark: md.headerMark,
    QuoteMark: md.quoteMark,
    ListMark: md.listMark,
    InlineCode: md.inlineCode,
    'FencedCode/CodeText CodeBlock/CodeText': md.codeBlock,
    CodeInfo: md.codeInfo,
    LinkLabel: md.linkLabel,
  })],
};

// Order matters: later classes win where pieces overlap (a "#" is inside its heading).
// Scopes are listed innermost first, as VS Code's Markdown grammar assigns them.
const CATEGORIES: { cls: string; tags: Tag[]; scopes: string[] }[] = [
  { cls: 'heading', tags: [t.heading1, t.heading2, t.heading3, t.heading4, t.heading5, t.heading6], scopes: ['entity.name.section.markdown', 'markup.heading.markdown', 'heading.1.markdown'] },
  { cls: 'quote', tags: [t.quote], scopes: ['markup.quote.markdown'] },
  { cls: 'list', tags: [t.list], scopes: ['markup.list.unnumbered.markdown', 'markup.list.numbered.markdown'] },
  { cls: 'emphasis', tags: [t.emphasis], scopes: ['markup.italic.markdown'] },
  { cls: 'strong', tags: [t.strong], scopes: ['markup.bold.markdown'] },
  { cls: 'strike', tags: [t.strikethrough], scopes: ['markup.strikethrough.markdown'] },
  { cls: 'link', tags: [t.link], scopes: ['string.other.link.title.markdown', 'meta.link.inline.markdown'] },
  { cls: 'url', tags: [t.url], scopes: ['markup.underline.link.markdown', 'markup.underline.link.image.markdown'] },
  { cls: 'link-label', tags: [md.linkLabel], scopes: ['constant.other.reference.link.markdown'] },
  { cls: 'link-title', tags: [t.string], scopes: ['string.other.link.description.title.markdown'] },
  { cls: 'inline-code', tags: [md.inlineCode], scopes: ['markup.inline.raw.string.markdown'] },
  { cls: 'code-block', tags: [md.codeBlock], scopes: ['markup.fenced_code.block.markdown', 'markup.raw.block.markdown'] },
  { cls: 'code-info', tags: [md.codeInfo], scopes: ['fenced_code.block.language.markdown', 'fenced_code.block.language'] },
  { cls: 'hr', tags: [t.contentSeparator], scopes: ['meta.separator.markdown'] },
  { cls: 'escape', tags: [t.escape], scopes: ['constant.character.escape.markdown'] },
  { cls: 'comment', tags: [t.comment], scopes: ['comment.block.html'] },
  { cls: 'mark', tags: [t.processingInstruction], scopes: ['punctuation.definition.markdown'] },
  { cls: 'header-mark', tags: [md.headerMark], scopes: ['punctuation.definition.heading.markdown'] },
  { cls: 'quote-mark', tags: [md.quoteMark], scopes: ['punctuation.definition.quote.begin.markdown', 'beginning.punctuation.definition.quote.markdown'] },
  { cls: 'list-mark', tags: [md.listMark], scopes: ['punctuation.definition.list.begin.markdown', 'beginning.punctuation.definition.list.markdown'] },
];

export const markdownHighlighter = tagHighlighter(
  CATEGORIES.flatMap((c) => c.tags.map((tag) => ({ tag, class: `tok-${c.cls}` }))),
);

const DOC_SCOPE = 'text.html.markdown';
const ALL_SCOPES = [DOC_SCOPE, ...CATEGORIES.flatMap((c) => c.scopes)];

// How specifically a TextMate selector ("markup.bold", "text.html.markdown markup.bold")
// matches a scope, or -1. Deeper matches of the innermost scope rank higher, as in VS Code.
function score(selector: string, scope: string, context: string[]): number {
  const parts = selector.trim().split(/\s+/);
  const last = parts.pop()!;
  if (!(scope === last || scope.startsWith(last + '.'))) return -1;
  for (const p of parts) if (!context.some((c) => c === p || c.startsWith(p + '.'))) return -1;
  return last.split('.').length * 100 + parts.length;
}

function selectors(rule: TokenRule): string[] {
  const s = rule.scope;
  return (Array.isArray(s) ? s : typeof s === 'string' ? s.split(',') : []).map((x) => x.trim()).filter(Boolean);
}

// Keeps only rules that can color something in a Markdown note (keeps saved themes small).
export function markdownRules(rules: unknown): TokenRule[] {
  if (!Array.isArray(rules)) return [];
  return rules.flatMap((r: TokenRule) => {
    if (!r || typeof r !== 'object' || !r.settings) return [];
    const { foreground, fontStyle } = r.settings;
    if (foreground === undefined && fontStyle === undefined) return [];
    const sels = selectors(r).filter((sel) => ALL_SCOPES.some((sc) => score(sel, sc, ALL_SCOPES) >= 0));
    return sels.length ? [{ scope: sels, settings: { foreground, fontStyle } }] : [];
  });
}

function resolve(rules: TokenRule[], scopes: string[]) {
  const context = [DOC_SCOPE, ...scopes];
  const out: { foreground?: string; fontStyle?: string } = {};
  for (const prop of ['foreground', 'fontStyle'] as const) {
    for (const scope of scopes) {
      let best = -1;
      rules.forEach((r) => {
        const v = r.settings[prop];
        if (v === undefined) return;
        for (const sel of selectors(r)) {
          const s = score(sel, scope, context);
          if (s >= best && s >= 0) { best = s; out[prop] = v; } // later rules win ties
        }
      });
      if (best >= 0) break;
    }
  }
  return out;
}

// CSS for Markdown view (live preview keeps its own look).
export function syntaxCss(rules: TokenRule[]): string {
  return CATEGORIES.map(({ cls, scopes }) => {
    const { foreground, fontStyle } = resolve(rules, scopes);
    const decl: string[] = [];
    if (foreground && /^#[0-9a-f]{3,8}$/i.test(foreground)) decl.push(`color: ${foreground}`);
    if (fontStyle !== undefined) {
      const f = fontStyle.toLowerCase();
      decl.push(`font-weight: ${f.includes('bold') ? 700 : 'normal'}`);
      decl.push(`font-style: ${f.includes('italic') ? 'italic' : 'normal'}`);
      const lines = [f.includes('underline') && 'underline', f.includes('strikethrough') && 'line-through'].filter(Boolean);
      decl.push(`text-decoration: ${lines.length ? lines.join(' ') : 'none'}`);
    }
    return decl.length ? `.editor .cm-editor:not(.cm-live) .tok-${cls} { ${decl.join('; ')} }` : '';
  }).filter(Boolean).join('\n');
}
