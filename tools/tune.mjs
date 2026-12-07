// AAA tuning: start from Angular Material's static M3 role→tone mapping (what mat.theme() emits for the
// generated palettes) and move each TEXT role along its own palette until it reaches 7:1 (WCAG 1.4.6, AAA)
// against every ground it may sit on; non-text `outline` to 3:1 (1.4.11). Surfaces/containers keep their tones.
import fs from 'node:fs';
import { palettes, scheme, roles } from './gen-scheme.mjs';
import { hexFromArgb } from '@material/material-color-utilities';
const [,, P, T] = process.argv;
const pal = palettes(P, T);
// error palette exactly as the schematic: from the Fidelity scheme at contrast 0
const errorPal = scheme(pal, false, 0).errorPalette;
const PAL = { p: pal.primary, s: pal.secondary, t: pal.tertiary, e: errorPal, n: pal.neutral, nv: pal.neutralVariant };
const L = (hex) => { const n = parseInt(hex.slice(1, 7), 16); const c = [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const cr = (a, b) => { const [x, y] = [L(a), L(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const STD = {
  light: { primary:['p',40], 'on-primary':['p',100], 'primary-container':['p',90], 'on-primary-container':['p',30], 'inverse-primary':['p',80], 'primary-fixed':['p',90], 'primary-fixed-dim':['p',80], 'on-primary-fixed':['p',10], 'on-primary-fixed-variant':['p',30],
    secondary:['s',40], 'on-secondary':['s',100], 'secondary-container':['s',90], 'on-secondary-container':['s',30], 'secondary-fixed':['s',90], 'secondary-fixed-dim':['s',80], 'on-secondary-fixed':['s',10], 'on-secondary-fixed-variant':['s',30],
    tertiary:['t',40], 'on-tertiary':['t',100], 'tertiary-container':['t',90], 'on-tertiary-container':['t',30], 'tertiary-fixed':['t',90], 'tertiary-fixed-dim':['t',80], 'on-tertiary-fixed':['t',10], 'on-tertiary-fixed-variant':['t',30],
    error:['e',40], 'on-error':['e',100], 'error-container':['e',90], 'on-error-container':['e',30],
    background:['n',98], 'on-background':['n',10], surface:['n',98], 'surface-dim':['n',87], 'surface-bright':['n',98], 'surface-container-lowest':['n',100], 'surface-container-low':['n',96], 'surface-container':['n',94], 'surface-container-high':['n',92], 'surface-container-highest':['n',90],
    'on-surface':['n',10], 'surface-variant':['nv',90], 'on-surface-variant':['nv',30], 'inverse-surface':['n',20], 'inverse-on-surface':['n',95], outline:['nv',50], 'outline-variant':['nv',80], shadow:['n',0], scrim:['n',0], 'surface-tint':['p',40] },
  dark: { primary:['p',80], 'on-primary':['p',20], 'primary-container':['p',30], 'on-primary-container':['p',90], 'inverse-primary':['p',40], 'primary-fixed':['p',90], 'primary-fixed-dim':['p',80], 'on-primary-fixed':['p',10], 'on-primary-fixed-variant':['p',30],
    secondary:['s',80], 'on-secondary':['s',20], 'secondary-container':['s',30], 'on-secondary-container':['s',90], 'secondary-fixed':['s',90], 'secondary-fixed-dim':['s',80], 'on-secondary-fixed':['s',10], 'on-secondary-fixed-variant':['s',30],
    tertiary:['t',80], 'on-tertiary':['t',20], 'tertiary-container':['t',30], 'on-tertiary-container':['t',90], 'tertiary-fixed':['t',90], 'tertiary-fixed-dim':['t',80], 'on-tertiary-fixed':['t',10], 'on-tertiary-fixed-variant':['t',30],
    error:['e',80], 'on-error':['e',20], 'error-container':['e',30], 'on-error-container':['e',90],
    background:['n',6], 'on-background':['n',90], surface:['n',6], 'surface-dim':['n',6], 'surface-bright':['n',24], 'surface-container-lowest':['n',4], 'surface-container-low':['n',10], 'surface-container':['n',12], 'surface-container-high':['n',17], 'surface-container-highest':['n',22],
    'on-surface':['n',90], 'surface-variant':['nv',30], 'on-surface-variant':['nv',80], 'inverse-surface':['n',90], 'inverse-on-surface':['n',20], outline:['nv',60], 'outline-variant':['nv',30], shadow:['n',0], scrim:['n',0], 'surface-tint':['p',80] },
};
// Text grounds. surface-variant / surface-dim / surface-bright never carry text in this system (Material uses
// surface-variant only for tracks/dividers once form fields are outline-only); outline must still read on them.
const SURFACES = ['background','surface','surface-container-lowest','surface-container-low','surface-container','surface-container-high','surface-container-highest'];
const NONTEXT_GROUNDS = [...SURFACES, 'surface-variant','surface-dim','surface-bright'];
// [role, grounds, target]; order matters (grounds first)
const RULES = [
  ...['on-surface','on-background','on-surface-variant','primary','secondary','tertiary','error'].map(r => [r, SURFACES, 7]),
  ['outline', NONTEXT_GROUNDS, 3],
  ['on-primary',['primary'],7],['on-secondary',['secondary'],7],['on-tertiary',['tertiary'],7],['on-error',['error'],7],
  ['on-primary-container',['primary-container'],7],['on-secondary-container',['secondary-container'],7],['on-tertiary-container',['tertiary-container'],7],['on-error-container',['error-container'],7],
  ['inverse-on-surface',['inverse-surface'],7],['inverse-primary',['inverse-surface'],7],
  ['on-primary-fixed',['primary-fixed','primary-fixed-dim'],7],['on-primary-fixed-variant',['primary-fixed','primary-fixed-dim'],7],
  ['on-secondary-fixed',['secondary-fixed','secondary-fixed-dim'],7],['on-secondary-fixed-variant',['secondary-fixed','secondary-fixed-dim'],7],
  ['on-tertiary-fixed',['tertiary-fixed','tertiary-fixed-dim'],7],['on-tertiary-fixed-variant',['tertiary-fixed','tertiary-fixed-dim'],7],
];
const result = {}, changes = {};
for (const mode of ['light', 'dark']) {
  // Start from what mat.theme() ACTUALLY emits (std.json): find each role's tone on its palette.
  const stdHex = JSON.parse(fs.readFileSync('tools/std.json', 'utf8'))[mode];
  const tone = Object.fromEntries(Object.entries(STD[mode]).map(([k, [pk, t]]) => {
    const want = stdHex[k]; if (!want) return [k, t];
    for (let x = 0; x <= 100; x++) if (hexFromArgb(PAL[pk].tone(x)) === want) return [k, x];
    console.warn('no exact tone for', mode, k, want); return [k, t];
  }));
  const hex = (r) => hexFromArgb(PAL[STD[mode][r][0]].tone(tone[r]));
  changes[mode] = [];
  for (const [r, grounds, target] of RULES) {
    const start = tone[r];
    const worst = () => Math.min(...grounds.map(g => cr(hex(r), hex(g))));
    // move away from the grounds: text on light grounds gets darker, on dark grounds lighter
    const groundTone = tone[grounds[0]]; const dir = groundTone >= 50 ? -1 : +1;
    while (worst() < target && tone[r] > 0 && tone[r] < 100) tone[r] += dir;
    if (tone[r] !== start) changes[mode].push(`${r}: T${start}→T${tone[r]} (${worst().toFixed(2)}:1)`);
  }
  tone['surface-tint'] = tone['primary'];
  result[mode] = Object.fromEntries(Object.keys(STD[mode]).map(r => [r, hex(r)]));
  result[mode + '-tones'] = tone;
}
result['light-hc'] = roles(scheme(pal, false, 1)); result['dark-hc'] = roles(scheme(pal, true, 1));
fs.writeFileSync('tools/tuned.json', JSON.stringify(result, null, 1));
console.log(JSON.stringify(changes, null, 1));
