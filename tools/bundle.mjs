// Builds the design system's preview bundle from the production build of the previews app (src/):
// dist/design-system/components/bundle.js — one classic script that assigns window.Oriel — and bundle.css.
// These are the files the Claude Design System artifact loads, and what tools/a11y.mjs tests.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';

const DIST = 'dist/oriel/browser';
const OUT = 'dist/design-system/components';
fs.mkdirSync(OUT, { recursive: true });

// 1) Angular build (AOT, production, zoneless)
execFileSync(process.execPath, ['node_modules/@angular/cli/bin/ng.js', 'build', 'oriel'], {
  stdio: 'inherit',
  env: { ...process.env, NG_CLI_ANALYTICS: 'false' },
});

// 2) One classic script: esbuild wraps the ESM output in an IIFE (strict mode kept, no globals leak)
const { outputFiles } = await build({
  entryPoints: [`${DIST}/main.js`], format: 'iife', minify: true, target: 'es2022', legalComments: 'none', write: false,
});
let js = outputFiles[0].text;

// 3) Guards: zoneless and inline-safe
if (/__zone_symbol__|Zone\.__symbol__/.test(js)) throw new Error('zone.js found in bundle — zoneless is enforced');
js = js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '\\x3C!--');
if (/<\/script|<!--/i.test(js)) throw new Error('bundle still contains </script or <!--');

const components = JSON.parse(fs.readFileSync('tools/cards.json', 'utf8')).filter(c => c.bundle).map(c => ({ name: c.name }));
const header = `/* @ds-bundle: ${JSON.stringify({ format: 4, namespace: 'Oriel', components })} */\n`;
fs.writeFileSync(`${OUT}/bundle.js`, header + js);

// 4) bundle.css: drop every variable tokens.json declares (tokens.css owns them), point fonts at --font-*.
const tokens = JSON.parse(fs.readFileSync('design-system/tokens.json', 'utf8'));
const owned = new Set();
for (const [family, def] of Object.entries(tokens)) if (def && Array.isArray(def.tokens)) for (const t of def.tokens) owned.add(t.name);
let css = fs.readFileSync(`${DIST}/styles.css`, 'utf8');
let removed = 0;
css = css.replace(/--([a-zA-Z0-9-]+):\s*([^;}]*)(;?)/g, (m, name, value, semi) => {
  if (owned.has(name)) { removed++; return ''; }
  return m;
});
css = css.replace(/Google Sans Flex, system-ui, sans-serif/g, 'var(--font-sans)');
css = css.replace(/--ori-font-mono:\s*Google Sans Code, ui-monospace, monospace/g, '--ori-font-mono: var(--font-mono)');
css = css.replace(/;;+/g, ';').replace(/\{;/g, '{').replace(/;\}/g, '}');
if (/<\/style/i.test(css)) throw new Error('bundle.css contains </style');
fs.writeFileSync(`${OUT}/bundle.css`, `/* Oriel preview stylesheet — Angular Material 22.3.2 theme (non-token parts) + global rules. Tokens live in tokens.json. */\n${css}`);
console.log(`bundle.js ${(js.length / 1024).toFixed(0)} KiB · bundle.css ${(css.length / 1024).toFixed(1)} KiB · ${removed} token declarations left to tokens.css`);
