// Builds design-system/tokens.json from the generated Angular Material theme: colours from tools/tuned.json
// (the AAA-tuned schemes), shape, elevation, state layers and type from what ori.theme(light) compiles to.
import fs from 'node:fs';
import * as sass from 'sass';
const S = JSON.parse(fs.readFileSync('tools/tuned.json', 'utf8'));
const { css } = sass.compileString(`@use 'oriel-ui/styles' as ori;\nhtml { @include ori.theme(light); }\n`, { loadPaths: ['projects', 'node_modules'], quietDeps: true });
const sysVar = (name) => { const m = css.match(new RegExp(`--mat-sys-${name}:\\s*([^;]+);`)); if (!m) throw new Error('missing ' + name); return m[1].trim(); };
const THEMES = ['light', 'dark', 'light-hc', 'dark-hc'];
const L = (hex) => { const n = parseInt(hex.slice(1, 7), 16); const c = [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const cr = (a, b) => { const [x, y] = [L(a), L(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const GROUNDS = ['background','surface','surface-container-lowest','surface-container-low','surface-container','surface-container-high','surface-container-highest'];
const NONTEXT_GROUNDS = [...GROUNDS, 'surface-variant', 'surface-dim', 'surface-bright'];
const minOver = (role, grounds) => {
  let min = 99, where = '';
  for (const t of THEMES) for (const g of grounds) { const v = cr(S[t][role], S[t][g]); if (v < min) { min = v; where = `${g}, ${t}`; } }
  return `${min.toFixed(1)}:1 (worst: ${where})`;
};
const TEXT_ON_GROUNDS = (role) => `Every theme: ≥ 7:1 on background, surface and surface-container-lowest … -highest — lowest ${minOver(role, GROUNDS)}.`;
const PAIR = (fg, bg) => `Text on ${bg}: lowest ${minOver(fg, [bg])} across the four themes.`;
const NOTES = {
  primary: `Brand accent (jade): filled buttons, the active-tab rule, focus rings, progress, links and selected controls. ${TEXT_ON_GROUNDS('primary')}`,
  'on-primary': `Text and icons on primary fills. ${PAIR('on-primary', 'primary')}`,
  'primary-container': 'Quiet brand fill: selected chips, FAB containers. Pair only with on-primary-container.',
  'on-primary-container': `Text and icons on primary-container. ${PAIR('on-primary-container', 'primary-container')}`,
  secondary: `Lower-emphasis accent for text and icons. ${TEXT_ON_GROUNDS('secondary')}`,
  'on-secondary': `Text and icons on secondary fills. ${PAIR('on-secondary', 'secondary')}`,
  'secondary-container': 'Tonal buttons, the active omnibox suggestion, selected list rows. Pair only with on-secondary-container.',
  'on-secondary-container': `Text and icons on secondary-container. ${PAIR('on-secondary-container', 'secondary-container')}`,
  tertiary: `Amber accent for counts and badges (e.g. downloads). Never a status on its own — pair with an icon or word. ${TEXT_ON_GROUNDS('tertiary')}`,
  'on-tertiary': `Text and icons on tertiary fills. ${PAIR('on-tertiary', 'tertiary')}`,
  'tertiary-container': 'Soft amber fill for highlights. Pair only with on-tertiary-container.',
  'on-tertiary-container': `Text and icons on tertiary-container. ${PAIR('on-tertiary-container', 'tertiary-container')}`,
  error: `Errors and “Not secure”, always with an icon or words (WCAG 1.4.1). ${TEXT_ON_GROUNDS('error')}`,
  'on-error': `Text and icons on error fills. ${PAIR('on-error', 'error')}`,
  'error-container': 'Error banners. Pair only with on-error-container.',
  'on-error-container': `Text and icons on error-container. ${PAIR('on-error-container', 'error-container')}`,
  background: 'App background behind every surface; same tone as surface.',
  'on-background': `Text on background. ${PAIR('on-background', 'background')}`,
  surface: 'Toolbar, bookmark bar and the active tab (it lifts out of the strip onto this tone). Body text ground.',
  'surface-dim': 'Dimmed backdrop tone. Never a text ground in Oriel.',
  'surface-bright': 'Brightest surface tone. Never a text ground in Oriel.',
  'surface-container-lowest': 'Page content area, omnibox while editing, the suggestion popup.',
  'surface-container-low': 'Low cards and side panels.',
  'surface-container': 'The tab strip.',
  'surface-container-high': 'Omnibox at rest, find bar, permission prompt, menus and dialogs.',
  'surface-container-highest': 'Highest containers; selected-but-unfocused rows.',
  'on-surface': `Primary text and icons on any surface. ${TEXT_ON_GROUNDS('on-surface')}`,
  'surface-variant': 'Tracks and dividers inside Material components (progress, slider, toggle). Never a text ground: form fields are outline-only.',
  'on-surface-variant': `Secondary text: inactive tab titles, hints, placeholders, URLs in suggestions. ${TEXT_ON_GROUNDS('on-surface-variant')}`,
  'inverse-surface': 'Snack bars and plain tooltips.',
  'inverse-on-surface': `Text on inverse-surface. ${PAIR('inverse-on-surface', 'inverse-surface')}`,
  'inverse-primary': `Action text on inverse-surface (snack-bar “Undo”). ${PAIR('inverse-primary', 'inverse-surface')}`,
  outline: `Boundaries people must see: field outlines, outlined buttons, unselected toggles (WCAG 1.4.11). Every theme: lowest ${minOver('outline', NONTEXT_GROUNDS)} against any surface.`,
  'outline-variant': 'Decorative dividers only (toolbar/bookmark bar rules, table rows). Never the only boundary of a control.',
  'surface-tint': 'Elevation tint; follows primary.',
  shadow: 'Shadow colour for the level tokens.',
  scrim: 'Modal backdrop (applied at reduced opacity by Material).',
  'primary-fixed': 'Same in light and dark: accents that must not flip with the theme. Pair with on-primary-fixed / -variant.',
  'primary-fixed-dim': 'Stronger fixed primary.',
  'on-primary-fixed': `Text on primary-fixed and primary-fixed-dim. Lowest ${minOver('on-primary-fixed', ['primary-fixed','primary-fixed-dim'])}.`,
  'on-primary-fixed-variant': `Lower-emphasis text on the fixed primaries. Lowest ${minOver('on-primary-fixed-variant', ['primary-fixed','primary-fixed-dim'])}.`,
  'secondary-fixed': 'Fixed secondary fill.',
  'secondary-fixed-dim': 'Stronger fixed secondary.',
  'on-secondary-fixed': `Text on the fixed secondaries. Lowest ${minOver('on-secondary-fixed', ['secondary-fixed','secondary-fixed-dim'])}.`,
  'on-secondary-fixed-variant': `Lower-emphasis text on the fixed secondaries. Lowest ${minOver('on-secondary-fixed-variant', ['secondary-fixed','secondary-fixed-dim'])}.`,
  'tertiary-fixed': 'Fixed tertiary fill.',
  'tertiary-fixed-dim': 'Stronger fixed tertiary.',
  'on-tertiary-fixed': `Text on the fixed tertiaries. Lowest ${minOver('on-tertiary-fixed', ['tertiary-fixed','tertiary-fixed-dim'])}.`,
  'on-tertiary-fixed-variant': `Lower-emphasis text on the fixed tertiaries. Lowest ${minOver('on-tertiary-fixed-variant', ['tertiary-fixed','tertiary-fixed-dim'])}.`,
};
const ORDER = ['primary','on-primary','primary-container','on-primary-container','secondary','on-secondary','secondary-container','on-secondary-container','tertiary','on-tertiary','tertiary-container','on-tertiary-container','error','on-error','error-container','on-error-container',
  'background','on-background','surface','surface-dim','surface-bright','surface-container-lowest','surface-container-low','surface-container','surface-container-high','surface-container-highest','on-surface','surface-variant','on-surface-variant',
  'inverse-surface','inverse-on-surface','inverse-primary','outline','outline-variant','surface-tint','shadow','scrim',
  'primary-fixed','primary-fixed-dim','on-primary-fixed','on-primary-fixed-variant','secondary-fixed','secondary-fixed-dim','on-secondary-fixed','on-secondary-fixed-variant','tertiary-fixed','tertiary-fixed-dim','on-tertiary-fixed','on-tertiary-fixed-variant'];
for (const r of ORDER) for (const t of THEMES) if (!/^#[0-9a-f]{6}$/.test(S[t][r] ?? '')) throw new Error(`bad ${t} ${r}`);
const colorTokens = ORDER.map(r => ({ name: `mat-sys-${r}`, value: Object.fromEntries(THEMES.map(t => [t, S[t][r]])), usage: NOTES[r] ?? (() => { throw new Error('no note ' + r); })() }));
// Two palette tones mat.theme() also emits (used inside Material components); identical in every theme.
colorTokens.push({ name: 'mat-sys-neutral10', value: sysVar('neutral10'), usage: 'Neutral tone 10, referenced inside Material components. Not for direct use.' });
colorTokens.push({ name: 'mat-sys-neutral-variant20', value: sysVar('neutral-variant20'), usage: 'Neutral-variant tone 20, referenced inside Material components. Not for direct use.' });

const SCALE = [
  ['Display', ['display-large','display-medium','display-small'], 'Oriel pages only (new-tab page greeting, empty states). Never in the chrome.'],
  ['Headline', ['headline-large','headline-medium','headline-small'], 'Settings and internal page headings.'],
  ['Title', ['title-large','title-medium','title-small'], 'Dialog titles (large), prompt titles (medium), list headings and file names (small).'],
  ['Body', ['body-large','body-medium','body-small'], 'Omnibox and form text (large), tab titles, menus, hints and default UI text (medium), dense metadata (small).'],
  ['Label', ['label-large','label-medium','label-small'], 'Buttons and tabs (large), keyboard hints (medium), badges (small).'],
];
const SAMPLES = { display: 'Good evening', headline: 'Privacy and security', title: 'Clear browsing data', body: 'Tide times, Hout Bay — docs.example/guide/signals', label: 'Allow · Block · New tab' };
const groups = SCALE.map(([name, styles, usage]) => ({
  name, family: 'sans',
  styles: styles.map(s => ({
    name: s, fontSize: sysVar(`${s}-size`), lineHeight: sysVar(`${s}-line-height`), fontWeight: +sysVar(`${s}-weight`),
    letterSpacing: sysVar(`${s}-tracking`) === '0' ? '0' : sysVar(`${s}-tracking`),
    sample: SAMPLES[s.split('-')[0]], usage: `--mat-sys-${s} (font shorthand). ${usage}`,
  })),
}));
groups.push({ name: 'Mono', family: 'mono', styles: [
  { name: 'mono-url', fontSize: '0.875rem', lineHeight: '1.25rem', fontWeight: 400, letterSpacing: '0', sample: 'docs.example/guide/signals?tab=forms', usage: 'URLs in suggestions, find-in-page counts, keyboard hints: anything where 0/O or 1/l must not be confused. var(--ori-font-mono).' },
]});
const fontFace = (family, file, weight, style, unicodeRange) => ({ family, file, weight, style, unicodeRange });
const LATIN = 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';
const LATIN_EXT = 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF';
const tokens = {
  name: 'Oriel',
  version: 1,
  meta: {
    source: 'angular-material',
    generator: 'ng generate @angular/material:theme-color --primary-color=#2E7D6B --tertiary-color=#B5651D --include-high-contrast (Angular Material 22.3.2), mat.theme() + WCAG 1.4.6 tuning',
    angular: '22.3.2',
  },
  color: {
    note: 'Angular Material M3 system roles. Each token IS the CSS variable Angular Material reads (--mat-sys-*). light/dark = mat.theme() with text roles tuned to ≥ 7:1 (AAA); light-hc/dark-hc = the M3 high-contrast scheme (contrast level 1.0) from Angular Material’s theme-color schematic.',
    themes: [{ id: 'light', name: 'Light' }, { id: 'dark', name: 'Dark' }, { id: 'light-hc', name: 'Light · high contrast' }, { id: 'dark-hc', name: 'Dark · high contrast' }],
    tokens: colorTokens,
  },
  type: {
    fonts: [
      fontFace('Google Sans Flex', 'fonts/GoogleSansFlex-latin-wght.woff2', '1 1000', 'normal', LATIN),
      fontFace('Google Sans Flex', 'fonts/GoogleSansFlex-latin-ext-wght.woff2', '1 1000', 'normal', LATIN_EXT),
      fontFace('Google Sans Code', 'fonts/GoogleSansCode-latin-wght.woff2', '300 800', 'normal', LATIN),
      fontFace('Google Sans Code', 'fonts/GoogleSansCode-latin-ext-wght.woff2', '300 800', 'normal', LATIN_EXT),
      fontFace('Google Sans Code', 'fonts/GoogleSansCode-latin-wght-italic.woff2', '300 800', 'italic', LATIN),
    ],
    families: { sans: '"Google Sans Flex", system-ui, sans-serif', mono: '"Google Sans Code", ui-monospace, monospace' },
    groups,
  },
  spacing: {
    note: '4px grid. Components use these steps; toolbar items keep at least space-1 between 40px buttons so each keeps a 44 × 44 target.',
    tokens: [
      ['space-1', '4px', 'Gap between toolbar buttons and between tabs; icon-to-text inside chips.'],
      ['space-2', '8px', 'Gap between related controls; inline padding of the tab strip.'],
      ['space-3', '12px', 'Tab inline padding; gap inside list rows.'],
      ['space-4', '16px', 'Card and dialog padding; omnibox end padding.'],
      ['space-5', '20px', 'Prompt bottom padding.'],
      ['space-6', '24px', 'Dialog inline padding; section gaps.'],
      ['space-8', '32px', 'Space between a menu label and its shortcut hint.'],
      ['space-12', '48px', 'Page-level padding on Oriel pages.'],
    ].map(([name, value, usage]) => ({ name, value, usage })),
  },
  radius: {
    note: 'Angular Material M3 shape scale (--mat-sys-corner-*).',
    tokens: [
      ['mat-sys-corner-none', 'corner-none', 'Square edges: full-bleed bars.'],
      ['mat-sys-corner-extra-small', 'corner-extra-small', 'Field outlines, small badges, keyboard hints.'],
      ['mat-sys-corner-small', 'corner-small', 'Text inputs outside Material fields.'],
      ['mat-sys-corner-medium', 'corner-medium', 'Top corners of tabs.'],
      ['mat-sys-corner-large', 'corner-large', 'Find bar, permission prompt, suggestion popup bottom corners.'],
      ['mat-sys-corner-extra-large', 'corner-extra-large', 'Dialogs.'],
      ['mat-sys-corner-full', 'corner-full', 'Pills and circles: the omnibox, icon buttons, toggles.'],
    ].map(([name, v, usage]) => ({ name, value: sysVar(v), usage })),
  },
  shadow: {
    note: 'M3 elevation levels (--mat-sys-level0 … 5). The chrome is flat; shadows mark what floats above the page.',
    tokens: [0,1,2,3,4,5].map(i => ({ name: `mat-sys-level${i}`, value: sysVar(`level${i}`).replace(/\s+/g, ' '),
      usage: ['Flat: bars and the tab strip.','Raised cards.','Find bar, suggestion popup, menus.','Permission prompt and dialogs.','Dragged tab preview.','Reserved.'][i] })),
  },
  opacity: {
    note: 'M3 state-layer opacities: an on-colour wash over a control.',
    tokens: [
      ['mat-sys-hover-state-layer-opacity', 'hover', 'Hover wash (tabs, options, buttons).'],
      ['mat-sys-focus-state-layer-opacity', 'focus', 'Focus wash — always alongside the 3px focus ring, never instead of it.'],
      ['mat-sys-pressed-state-layer-opacity', 'pressed', 'Pressed wash.'],
      ['mat-sys-dragged-state-layer-opacity', 'dragged', 'A tab being dragged.'],
    ].map(([name, k, usage]) => ({ name, value: sysVar(`${k}-state-layer-opacity`), usage })),
  },
  size: {
    note: 'Fixed dimensions of the browser chrome (density 0). Every interactive target is at least 44 × 44 CSS px (WCAG 2.5.5, AAA).',
    tokens: [
      ['ori-target-min', '44px', 'Smallest hit area of anything interactive at density 0 (WCAG 2.5.5 AAA). Compact density floor is 24px (2.5.8 AA).'],
      ['ori-tab-height', '44px', 'Tab height.'],
      ['ori-tab-max-width', '240px', 'Widest a tab grows.'],
      ['ori-tab-min-width', '96px', 'Narrowest an unpinned tab shrinks before the strip scrolls.'],
      ['ori-tab-pinned-width', '44px', 'Pinned tabs show only their favicon.'],
      ['ori-strip-height', '48px', 'Tab strip height.'],
      ['ori-toolbar-height', '56px', 'Navigation toolbar height.'],
      ['ori-omnibox-height', '44px', 'Omnibox height.'],
      ['ori-focus-ring-width', '3px', 'Focus ring thickness (WCAG 2.4.13 AAA asks for at least 2px).'],
    ].map(([name, value, usage]) => ({ name, value, usage })),
  },
};
fs.writeFileSync('design-system/tokens.json', JSON.stringify(tokens, null, 2) + '\n');
console.log('colors', colorTokens.length, 'type styles', groups.reduce((n, g) => n + g.styles.length, 0));
console.log(NOTES.primary); console.log(NOTES.outline);
