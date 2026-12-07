// Checks every text and non-text colour pair of the four themes in tools/tuned.json:
// text ≥ 7:1 (WCAG 2.2 SC 1.4.6, AAA) and non-text ≥ 3:1 (SC 1.4.11). Exits 1 if any pair falls short.
import fs from 'node:fs';
const S = JSON.parse(fs.readFileSync('tools/tuned.json', 'utf8'));
const L = (hex) => { const n = parseInt(hex.slice(1, 7), 16); const c = [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const cr = (a, b) => { const [x, y] = [L(a), L(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const G = ['background','surface','surface-container-lowest','surface-container-low','surface-container','surface-container-high','surface-container-highest'];
const NG = [...G, 'surface-variant','surface-dim','surface-bright'];
const TEXT = [
  ...['on-surface','on-surface-variant','primary','secondary','tertiary','error'].flatMap(t => G.map(s => [t, s])),
  ['on-primary','primary'],['on-primary-container','primary-container'],['on-secondary','secondary'],['on-secondary-container','secondary-container'],
  ['on-tertiary','tertiary'],['on-tertiary-container','tertiary-container'],['on-error','error'],['on-error-container','error-container'],
  ['inverse-on-surface','inverse-surface'],['inverse-primary','inverse-surface'],
  ...['primary','secondary','tertiary'].flatMap(k => [[`on-${k}-fixed`,`${k}-fixed`],[`on-${k}-fixed`,`${k}-fixed-dim`],[`on-${k}-fixed-variant`,`${k}-fixed`],[`on-${k}-fixed-variant`,`${k}-fixed-dim`]]),
];
const NONTEXT = [...['outline','primary'].flatMap(t => NG.map(s => [t, s])), ['primary','surface-variant'], ['outline','surface-variant']];
const report = {};
for (const name of ['light','dark','light-hc','dark-hc']) {
  const r = S[name]; let minT = 99, minN = 99, fails = [];
  for (const [f, b] of TEXT) { const v = cr(r[f], r[b]); minT = Math.min(minT, v); if (v < 7) fails.push(`TEXT ${f}/${b}=${v.toFixed(2)}`); }
  for (const [f, b] of NONTEXT) { const v = cr(r[f], r[b]); minN = Math.min(minN, v); if (v < 3) fails.push(`NONTEXT ${f}/${b}=${v.toFixed(2)}`); }
  report[name] = { pairs: TEXT.length + NONTEXT.length, minText: +minT.toFixed(2), minNonText: +minN.toFixed(2), fails };
}
console.log(JSON.stringify(report, null, 1));
if (Object.values(report).some((r) => r.fails.length)) {
  console.error('Contrast check failed: a pair above is below its WCAG target.');
  process.exit(1);
}
