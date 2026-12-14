// Themes use VS Code's color-theme format ({ name, type, colors }), so any VS Code
// theme's JSON can be added later. Tachdown reads the workbench color keys below and
// falls back to the built-in Light or Dark theme for any key a theme leaves out.

import { type TokenRule, markdownRules, syntaxCss } from './syntax';

export interface Theme {
  name: string;
  type: 'light' | 'dark';
  colors: Record<string, string>;
  tokenColors?: TokenRule[]; // only the rules that apply to Markdown are kept
}

const rule = (scope: string, foreground?: string, fontStyle?: string): TokenRule => ({ scope, settings: { foreground, fontStyle } });

// Near black-and-white, with a slight warmth in the grays so the page reads like paper.

const light: Theme = {
  name: 'Light',
  type: 'light',
  colors: {
    'editor.background': '#FDFCFA',
    'editor.foreground': '#1C1B19',
    'descriptionForeground': '#6B6862',
    'disabledForeground': '#A19D96',
    'panel.border': '#E8E5E0',
    'sideBar.background': '#F6F4F1',
    'list.hoverBackground': '#EDEAE5',
    'list.activeSelectionBackground': '#E6E2DB',
    'focusBorder': '#3A3833',
    'textLink.foreground': '#1C1B19',
    'button.background': '#1C1B19',
    'button.foreground': '#FDFCFA',
    'button.hoverBackground': '#36342F',
    'editor.selectionBackground': '#E2DED6',
    'editorCursor.foreground': '#1C1B19',
    'input.background': '#F6F4F1',
    'input.border': '#D9D5CE',
    'textCodeBlock.background': '#F2EFEA',
    'textBlockQuote.border': '#D6D2CA',
    'editorWidget.background': '#FFFFFF',
    'widget.shadow': '#1C1B192E',
    'testing.iconPassed': '#3D7A4E',
    'editorWarning.foreground': '#A06A12',
    'errorForeground': '#B83A2E',
    'editor.findMatchHighlightBackground': '#F2D27A80',
    'editor.findMatchBackground': '#E8B64C',
  },
  tokenColors: [
    rule('markup.heading', '#1C1B19', 'bold'),
    rule('punctuation.definition.heading.markdown', '#A19D96'),
    rule('markup.bold', undefined, 'bold'),
    rule('markup.italic', undefined, 'italic'),
    rule('markup.strikethrough', '#A19D96', 'strikethrough'),
    rule('markup.inline.raw', '#6E4A30'),
    rule('markup.fenced_code.block.markdown', '#3A3833'),
    rule('fenced_code.block.language', '#6B6862'),
    rule('string.other.link.title.markdown', '#1C1B19'),
    rule('markup.underline.link', '#6B6862', 'underline'),
    rule('constant.other.reference.link.markdown', '#6B6862'),
    rule('markup.quote', '#6B6862', 'italic'),
    rule('punctuation.definition.list.begin.markdown', '#8A857D'),
    rule('punctuation.definition.quote.begin.markdown', '#A19D96'),
    rule('punctuation.definition.markdown', '#A19D96'),
    rule('meta.separator.markdown', '#A19D96'),
    rule('constant.character.escape', '#B83A2E'),
    rule('comment', '#8A857D', 'italic'),
  ],
};

const dark: Theme = {
  name: 'Dark',
  type: 'dark',
  colors: {
    'editor.background': '#1A1918',
    'editor.foreground': '#ECEAE6',
    'descriptionForeground': '#A8A39B',
    'disabledForeground': '#6F6B65',
    'panel.border': '#2E2C29',
    'sideBar.background': '#151413',
    'list.hoverBackground': '#262422',
    'list.activeSelectionBackground': '#302E2A',
    'focusBorder': '#CFCAC2',
    'textLink.foreground': '#ECEAE6',
    'button.background': '#ECEAE6',
    'button.foreground': '#1A1918',
    'button.hoverBackground': '#FFFFFF',
    'editor.selectionBackground': '#3B3833',
    'editorCursor.foreground': '#ECEAE6',
    'input.background': '#222120',
    'input.border': '#3A3835',
    'textCodeBlock.background': '#252321',
    'textBlockQuote.border': '#46433E',
    'editorWidget.background': '#232220',
    'widget.shadow': '#00000080',
    'testing.iconPassed': '#6FBF85',
    'editorWarning.foreground': '#D9A441',
    'errorForeground': '#E8705F',
    'editor.findMatchHighlightBackground': '#D9A44166',
    'editor.findMatchBackground': '#9C7420',
  },
  tokenColors: [
    rule('markup.heading', '#F4F2EE', 'bold'),
    rule('punctuation.definition.heading.markdown', '#6F6B65'),
    rule('markup.bold', undefined, 'bold'),
    rule('markup.italic', undefined, 'italic'),
    rule('markup.strikethrough', '#6F6B65', 'strikethrough'),
    rule('markup.inline.raw', '#D8B79A'),
    rule('markup.fenced_code.block.markdown', '#CFCAC2'),
    rule('fenced_code.block.language', '#A8A39B'),
    rule('string.other.link.title.markdown', '#ECEAE6'),
    rule('markup.underline.link', '#A8A39B', 'underline'),
    rule('constant.other.reference.link.markdown', '#A8A39B'),
    rule('markup.quote', '#A8A39B', 'italic'),
    rule('punctuation.definition.list.begin.markdown', '#8E8981'),
    rule('punctuation.definition.quote.begin.markdown', '#6F6B65'),
    rule('punctuation.definition.markdown', '#6F6B65'),
    rule('meta.separator.markdown', '#6F6B65'),
    rule('constant.character.escape', '#E8705F'),
    rule('comment', '#8E8981', 'italic'),
  ],
};

export const builtInThemes: Theme[] = [light, dark];

// CSS variable → VS Code keys to try, in order.
const MAP: Record<string, string[]> = {
  '--bg': ['editor.background'],
  '--ink': ['editor.foreground', 'foreground'],
  '--muted': ['descriptionForeground', 'sideBar.foreground'],
  '--faint': ['disabledForeground', 'editorLineNumber.foreground'],
  '--line': ['panel.border', 'sideBar.border', 'editorGroup.border', 'contrastBorder'],
  '--soft': ['sideBar.background'],
  '--hover': ['list.hoverBackground', 'toolbar.hoverBackground'],
  '--accent': ['textLink.foreground', 'focusBorder', 'button.background'],
  '--accent-soft': ['list.activeSelectionBackground', 'list.inactiveSelectionBackground'],
  '--focus': ['focusBorder'],
  '--btn-bg': ['button.background'],
  '--btn-fg': ['button.foreground'],
  '--btn-hover': ['button.hoverBackground', 'button.background'],
  '--sel': ['editor.selectionBackground'],
  '--cursor': ['editorCursor.foreground', 'editor.foreground'],
  '--input-bg': ['input.background'],
  '--input-border': ['input.border', 'panel.border'],
  '--code-bg': ['textCodeBlock.background'],
  '--quote': ['textBlockQuote.border'],
  '--widget-bg': ['editorWidget.background', 'quickInput.background'],
  '--shadow': ['widget.shadow'],
  '--ok': ['testing.iconPassed'],
  '--warn': ['editorWarning.foreground'],
  '--err': ['errorForeground', 'editorError.foreground'],
  '--find': ['editor.findMatchHighlightBackground'],
  '--find-cur': ['editor.findMatchBackground'],
};

export function applyTheme(t: Theme) {
  const base = t.type === 'dark' ? dark : light;
  const style = document.documentElement.style;
  for (const [v, keys] of Object.entries(MAP)) {
    const val = keys.map((k) => t.colors[k]).find(Boolean) ?? keys.map((k) => base.colors[k]).find(Boolean)!;
    style.setProperty(v, val);
  }
  style.colorScheme = t.type;
  document.documentElement.dataset.theme = t.type;

  // Markdown view syntax colors: the theme's own rules, or the built-in ones if it has none.
  let el = document.getElementById('syntax-colors');
  if (!el) {
    el = document.createElement('style');
    el.id = 'syntax-colors';
    document.head.append(el);
  }
  el.textContent = syntaxCss(t.tokenColors?.length ? t.tokenColors : base.tokenColors!);
}

interface VsCodeThemeJson { name?: string; type?: string; include?: string; colors?: Record<string, string>; tokenColors?: unknown }

// Loads a VS Code color theme file (JSON with comments and trailing commas). Themes often
// "include" a base theme file next to them; its colors are merged in underneath.
export async function loadVsCodeTheme(path: string, read: (path: string) => Promise<string>): Promise<Theme> {
  const fallbackName = path.split(/[\\/]/).pop()!.replace(/(-color)?-theme\.json$|\.json$/i, '');
  let colors: Record<string, string> = {};
  let tokenColors: TokenRule[] = [];
  let name: string | undefined;
  let type: string | undefined;
  let file: string | undefined = path;
  for (let depth = 0; file && depth < 5; depth++) {
    const json = JSON.parse(stripJsonc(await read(file))) as VsCodeThemeJson;
    if (typeof json !== 'object' || json === null) throw new Error('Not a theme file');
    colors = { ...json.colors, ...colors }; // the including file wins
    tokenColors = [...markdownRules(json.tokenColors), ...tokenColors]; // later rules win ties
    name ??= json.name;
    type ??= json.type;
    file = json.include ? joinPath(dirName(file), json.include) : undefined;
  }
  // VS Code allows null to mean "use the default"; drop those and anything that isn't a color.
  for (const [k, v] of Object.entries(colors)) if (typeof v !== 'string' || !/^#[0-9a-f]{3,8}$/i.test(v)) delete colors[k];
  if (!Object.keys(colors).length && !tokenColors.length) throw new Error('This file has no workbench colors. Pick a VS Code color theme (.json).');
  const kind: Theme['type'] = type === 'dark' || type === 'vs-dark' || type === 'hc' || type === 'hc-black' || type === 'hcDark' ? 'dark'
    : type === 'light' || type === 'vs' || type === 'hc-light' || type === 'hcLight' ? 'light'
    : isDark(colors['editor.background']) ? 'dark' : 'light';
  return { name: name || fallbackName, type: kind, colors, tokenColors };
}

function dirName(p: string) { return p.replace(/[\\/][^\\/]*$/, ''); }
function joinPath(dir: string, rel: string) {
  const parts = dir.split(/[\\/]/);
  for (const seg of rel.split(/[\\/]/)) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('\\');
}

function isDark(hex?: string) {
  const m = hex?.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i);
  if (!m) return false;
  const [r, g, b] = m.slice(1).map((h) => parseInt(h, 16));
  return 0.299 * r + 0.587 * g + 0.114 * b < 128;
}

function stripJsonc(s: string) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') {
      const start = i;
      for (i++; i < s.length && s[i] !== '"'; i++) if (s[i] === '\\') i++;
      out += s.slice(start, i + 1);
    } else if (c === '/' && s[i + 1] === '/') {
      while (i < s.length && s[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && s[i + 1] === '*') {
      i = s.indexOf('*/', i + 2);
      if (i < 0) break;
      i++;
    } else out += c;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}
