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
    'editor.background': '#FEFEFD',
    'editor.foreground': '#141413',
    'descriptionForeground': '#55524D',
    'disabledForeground': '#7A766F',
    'panel.border': '#E6E4E0',
    'sideBar.background': '#F7F6F4',
    'list.hoverBackground': '#ECEAE6',
    'list.activeSelectionBackground': '#E3E0DA',
    'focusBorder': '#2E2D2A',
    'textLink.foreground': '#141413',
    'button.background': '#141413',
    'button.foreground': '#FEFEFD',
    'button.hoverBackground': '#2E2D2A',
    'editor.selectionBackground': '#DEDBD4',
    'editorCursor.foreground': '#141413',
    'input.background': '#F7F6F4',
    'input.border': '#D2CEC7',
    'textCodeBlock.background': '#F2F0EC',
    'textBlockQuote.border': '#CCC8C0',
    'editorWidget.background': '#FFFFFF',
    'widget.shadow': '#1414132E',
    'testing.iconPassed': '#3D7A4E',
    'editorWarning.foreground': '#A06A12',
    'errorForeground': '#B83A2E',
    'editor.findMatchHighlightBackground': '#F2D27A80',
    'editor.findMatchBackground': '#E8B64C',
  },
  tokenColors: [
    rule('markup.heading', '#141413', 'bold'),
    rule('punctuation.definition.heading.markdown', '#7A766F'),
    rule('markup.bold', undefined, 'bold'),
    rule('markup.italic', undefined, 'italic'),
    rule('markup.strikethrough', '#7A766F', 'strikethrough'),
    rule('markup.inline.raw', '#6E4A30'),
    rule('markup.fenced_code.block.markdown', '#2E2D2A'),
    rule('fenced_code.block.language', '#55524D'),
    rule('string.other.link.title.markdown', '#141413'),
    rule('markup.underline.link', '#55524D', 'underline'),
    rule('constant.other.reference.link.markdown', '#55524D'),
    rule('markup.quote', '#55524D', 'italic'),
    rule('punctuation.definition.list.begin.markdown', '#6F6B65'),
    rule('punctuation.definition.quote.begin.markdown', '#7A766F'),
    rule('punctuation.definition.markdown', '#7A766F'),
    rule('meta.separator.markdown', '#7A766F'),
    rule('constant.character.escape', '#B83A2E'),
    rule('comment', '#6F6B65', 'italic'),
  ],
};

const dark: Theme = {
  name: 'Dark',
  type: 'dark',
  colors: {
    'editor.background': '#191918',
    'editor.foreground': '#F2F1EE',
    'descriptionForeground': '#B5B1AA',
    'disabledForeground': '#85817A',
    'panel.border': '#302E2B',
    'sideBar.background': '#141413',
    'list.hoverBackground': '#262422',
    'list.activeSelectionBackground': '#33312D',
    'focusBorder': '#D9D5CE',
    'textLink.foreground': '#F2F1EE',
    'button.background': '#F2F1EE',
    'button.foreground': '#191918',
    'button.hoverBackground': '#FFFFFF',
    'editor.selectionBackground': '#3B3833',
    'editorCursor.foreground': '#F2F1EE',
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
    rule('punctuation.definition.heading.markdown', '#85817A'),
    rule('markup.bold', undefined, 'bold'),
    rule('markup.italic', undefined, 'italic'),
    rule('markup.strikethrough', '#85817A', 'strikethrough'),
    rule('markup.inline.raw', '#D8B79A'),
    rule('markup.fenced_code.block.markdown', '#D9D5CE'),
    rule('fenced_code.block.language', '#B5B1AA'),
    rule('string.other.link.title.markdown', '#F2F1EE'),
    rule('markup.underline.link', '#B5B1AA', 'underline'),
    rule('constant.other.reference.link.markdown', '#B5B1AA'),
    rule('markup.quote', '#B5B1AA', 'italic'),
    rule('punctuation.definition.list.begin.markdown', '#9E9A93'),
    rule('punctuation.definition.quote.begin.markdown', '#85817A'),
    rule('punctuation.definition.markdown', '#85817A'),
    rule('meta.separator.markdown', '#85817A'),
    rule('constant.character.escape', '#E8705F'),
    rule('comment', '#9E9A93', 'italic'),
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
