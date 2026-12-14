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

const light: Theme = {
  name: 'Light',
  type: 'light',
  colors: {
    'editor.background': '#FFFFFF',
    'editor.foreground': '#1F2328',
    'descriptionForeground': '#57606A',
    'disabledForeground': '#8C959F',
    'panel.border': '#E3E6EA',
    'sideBar.background': '#F6F7F9',
    'list.hoverBackground': '#ECEEF2',
    'list.activeSelectionBackground': '#DCE6FB',
    'focusBorder': '#2563EB',
    'textLink.foreground': '#2563EB',
    'button.background': '#2563EB',
    'button.foreground': '#FFFFFF',
    'button.hoverBackground': '#1D4ED8',
    'editor.selectionBackground': '#CFE0FB',
    'editorCursor.foreground': '#1F2328',
    'input.background': '#F6F7F9',
    'input.border': '#D0D4DA',
    'textCodeBlock.background': '#F1F3F5',
    'textBlockQuote.border': '#D0D4DA',
    'editorWidget.background': '#FFFFFF',
    'widget.shadow': '#0F172A40',
    'testing.iconPassed': '#1A7F37',
    'editorWarning.foreground': '#BF8700',
    'errorForeground': '#CF222E',
    'editor.findMatchHighlightBackground': '#FFD33D66',
    'editor.findMatchBackground': '#FFAB2E',
  },
  tokenColors: [
    rule('markup.heading', '#0550AE', 'bold'),
    rule('punctuation.definition.heading.markdown', '#6E9BD8'),
    rule('markup.bold', undefined, 'bold'),
    rule('markup.italic', undefined, 'italic'),
    rule('markup.strikethrough', '#8C959F', 'strikethrough'),
    rule('markup.inline.raw', '#953800'),
    rule('markup.fenced_code.block.markdown', '#3D444D'),
    rule('fenced_code.block.language', '#8250DF'),
    rule('string.other.link.title.markdown', '#0550AE'),
    rule('markup.underline.link', '#0969DA', 'underline'),
    rule('constant.other.reference.link.markdown', '#8250DF'),
    rule('markup.quote', '#57606A', 'italic'),
    rule('punctuation.definition.list.begin.markdown', '#BC4C00'),
    rule('punctuation.definition.quote.begin.markdown', '#8C959F'),
    rule('punctuation.definition.markdown', '#8C959F'),
    rule('meta.separator.markdown', '#8C959F'),
    rule('constant.character.escape', '#CF222E'),
    rule('comment', '#6E7781', 'italic'),
  ],
};

const dark: Theme = {
  name: 'Dark',
  type: 'dark',
  colors: {
    'editor.background': '#1E1F22',
    'editor.foreground': '#E3E5E8',
    'descriptionForeground': '#9DA3AB',
    'disabledForeground': '#6B7280',
    'panel.border': '#2E3035',
    'sideBar.background': '#18191C',
    'list.hoverBackground': '#2A2C31',
    'list.activeSelectionBackground': '#24365C',
    'focusBorder': '#5B8DEF',
    'textLink.foreground': '#7AA5F5',
    'button.background': '#3B6FE0',
    'button.foreground': '#FFFFFF',
    'button.hoverBackground': '#4C7EEB',
    'editor.selectionBackground': '#2F4A7A',
    'editorCursor.foreground': '#E3E5E8',
    'input.background': '#25272B',
    'input.border': '#3A3D43',
    'textCodeBlock.background': '#2A2C31',
    'textBlockQuote.border': '#3F434A',
    'editorWidget.background': '#232428',
    'widget.shadow': '#00000080',
    'testing.iconPassed': '#3FB950',
    'editorWarning.foreground': '#D29922',
    'errorForeground': '#F85149',
    'editor.findMatchHighlightBackground': '#D2992266',
    'editor.findMatchBackground': '#9E6A03',
  },
  tokenColors: [
    rule('markup.heading', '#79A8FF', 'bold'),
    rule('punctuation.definition.heading.markdown', '#5574A8'),
    rule('markup.bold', undefined, 'bold'),
    rule('markup.italic', undefined, 'italic'),
    rule('markup.strikethrough', '#6B7280', 'strikethrough'),
    rule('markup.inline.raw', '#F0A37A'),
    rule('markup.fenced_code.block.markdown', '#C5CBD3'),
    rule('fenced_code.block.language', '#C49CFF'),
    rule('string.other.link.title.markdown', '#79A8FF'),
    rule('markup.underline.link', '#7AA5F5', 'underline'),
    rule('constant.other.reference.link.markdown', '#C49CFF'),
    rule('markup.quote', '#9DA3AB', 'italic'),
    rule('punctuation.definition.list.begin.markdown', '#E3A86B'),
    rule('punctuation.definition.quote.begin.markdown', '#6B7280'),
    rule('punctuation.definition.markdown', '#6B7280'),
    rule('meta.separator.markdown', '#6B7280'),
    rule('constant.character.escape', '#F85149'),
    rule('comment', '#7D8590', 'italic'),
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
