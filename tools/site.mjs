// The local preview site, built from the bundle that tools/bundle.mjs writes:
// tokens.css compiled from design-system/tokens.json (all four themes), the fonts, one page per preview and theme
// (what tools/a11y.mjs tests) and a gallery page with every preview and a theme switch.
//
//   npm run gallery      builds the bundle, then serves the gallery at http://127.0.0.1:4300 (PORT=… to change)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const SITE = 'dist/preview-site';
export const THEMES = ['light', 'dark', 'light-hc', 'dark-hc'];
const BUNDLE = 'dist/design-system/components';

/** Writes the site into dist/preview-site and returns the preview cards it covers. */
export function buildSite() {
  if (!fs.existsSync(`${BUNDLE}/bundle.js`)) {
    throw new Error('No preview bundle. Run `node tools/bundle.mjs` first (npm run gallery and npm run check:a11y do).');
  }
  const tokens = JSON.parse(fs.readFileSync('design-system/tokens.json', 'utf8'));
  const cards = JSON.parse(fs.readFileSync('tools/cards.json', 'utf8')).filter((c) => c.bundle);
  fs.rmSync(SITE, { recursive: true, force: true });
  fs.mkdirSync(`${SITE}/harness`, { recursive: true });
  fs.cpSync(BUNDLE, `${SITE}/components`, { recursive: true });
  fs.cpSync('design-system/fonts', `${SITE}/fonts`, { recursive: true });
  fs.writeFileSync(`${SITE}/tokens.css`, tokensCss(tokens));
  for (const c of cards) for (const theme of THEMES) fs.writeFileSync(`${SITE}/harness/${c.name}-${theme}.html`, previewPage(c.name, theme));
  fs.writeFileSync(`${SITE}/index.html`, galleryPage(cards));
  return cards;
}

/** Serves a folder on 127.0.0.1. Port 0 picks a free port. `types` adds content types by extension: { '.svg': 'image/svg+xml' }. */
export function serve(root = SITE, port = 0, { types = {} } = {}) {
  const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2', ...types };
  const base = path.resolve(root);
  const server = http.createServer((req, res) => {
    let file = path.join(base, decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname));
    if (!file.startsWith(base)) return void res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    fs.readFile(file, (err, data) => {
      if (err) return void res.writeHead(404).end();
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(data);
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

// A local stand-in for the design-system page's tokens.css compiler: every token, per theme, plus fonts and type.
function tokensCss(T) {
  const themes = T.color.themes.map((t) => t.id), first = themes[0];
  const val = (tok, theme) => (typeof tok.value === 'string' ? tok.value : (tok.value[theme] ?? tok.value[first]));
  const alias = (v) => v.replace(/^\{(.+)\}$/, 'var(--$1)');
  let out = `/* Oriel — compiled from design-system/tokens.json */\n:root, [data-theme="${first}"] {\n`;
  for (const t of T.color.tokens) out += `  --${t.name}: ${alias(val(t, first))};\n`;
  for (const t of T.shadow.tokens) out += `  --${t.name}: ${val(t, first)};\n`;
  out += '}\n';
  for (const th of themes.slice(1)) {
    out += `[data-theme="${th}"] {\n`;
    for (const t of T.color.tokens) out += `  --${t.name}: ${alias(val(t, th))};\n`;
    out += '}\n';
  }
  out += ':root {\n';
  for (const fam of ['spacing', 'radius', 'opacity', 'size']) for (const t of T[fam].tokens) out += `  --${t.name}: ${t.value};\n`;
  for (const [k, v] of Object.entries(T.type.families)) out += `  --font-${k}: ${v};\n`;
  out += '}\n';
  for (const g of T.type.groups) for (const s of g.styles) out += `.${s.name} { font-family: var(--font-${s.family ?? g.family}); font-size: ${s.fontSize}; line-height: ${s.lineHeight}; font-weight: ${s.fontWeight}; letter-spacing: ${s.letterSpacing}; }\n`;
  for (const f of T.type.fonts) out += `@font-face { font-family: "${f.family}"; src: url("${f.file}") format("woff2"); font-weight: ${f.weight}; font-style: ${f.style}; font-display: swap; unicode-range: ${f.unicodeRange}; }\n`;
  return out;
}

function previewPage(name, theme) {
  return `<!doctype html>
<html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><title>${name} — ${theme}</title><link rel="icon" href="data:,">
<link rel="stylesheet" href="../tokens.css"><link rel="stylesheet" href="../components/bundle.css">
<script src="../components/bundle.js"></script></head>
<body><main><div id="root"></div></main>
<script>Oriel.mount('#root', '${name}').then(() => document.body.dataset.ready = '1', (e) => { document.body.dataset.ready = 'error'; console.error(e); });</script>
</body></html>
`;
}

function galleryPage(cards) {
  const sections = cards
    .map((c) => `  <section aria-labelledby="title-${c.name}">
    <h2 id="title-${c.name}">${c.name}</h2>
    <div class="stage" id="preview-${c.name}" style="min-height: ${c.height}px"></div>
  </section>`)
    .join('\n');
  return `<!doctype html>
<html lang="en" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Oriel previews</title><link rel="icon" href="data:,">
<link rel="stylesheet" href="tokens.css"><link rel="stylesheet" href="components/bundle.css">
<style>
  .gallery { max-width: 1040px; margin: 0 auto; padding: 24px; }
  .gallery > header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; }
  .gallery h1 { margin: 0; font: var(--mat-sys-headline-small); }
  .gallery h2 { margin: 0 0 8px; font: var(--mat-sys-title-medium); }
  .gallery section { margin-block: 32px; }
  .gallery .stage { position: relative; border: 1px solid var(--mat-sys-outline-variant); border-radius: 12px; padding: 16px; }
  .gallery select { min-height: 44px; font: inherit; }
</style>
<script src="components/bundle.js"></script></head>
<body>
<main class="gallery">
  <header>
    <h1>Oriel previews</h1>
    <label>Theme <select id="theme">${THEMES.map((t) => `<option>${t}</option>`).join('')}</select></label>
  </header>
${sections}
</main>
<script>
  const select = document.getElementById('theme');
  const wanted = new URLSearchParams(location.search).get('theme');
  if (wanted) select.value = wanted;
  document.documentElement.dataset.theme = select.value;
  select.addEventListener('change', () => {
    document.documentElement.dataset.theme = select.value;
    history.replaceState(null, '', '?theme=' + select.value);
  });
  for (const name of ${JSON.stringify(cards.map((c) => c.name))}) Oriel.mount('#preview-' + name, name);
</script>
</body></html>
`;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  buildSite();
  const server = await serve(SITE, Number(process.env.PORT ?? 4300));
  console.log(`Oriel previews: http://127.0.0.1:${server.address().port}/  (Ctrl+C to stop)`);
}
