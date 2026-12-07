// Regenerates Oriel's colour theme from two seed colours and re-tunes it for WCAG AAA.
//
//   npm run theme                          the seeds recorded in projects/oriel-ui/styles/_theme-colors.scss
//   npm run theme -- '#2E7D6B' '#B5651D'   new primary and tertiary seeds
//
// 1. Angular Material's theme-color schematic writes the palettes (_theme-colors.scss, high contrast included).
// 2. std.mjs records what mat.theme() emits for them (tools/std.json).
// 3. tune.mjs moves each text role along its own palette until it reaches 7:1 (tools/tuned.json).
// 4. emit-scss.mjs writes projects/oriel-ui/styles/_aaa-overrides.scss.
// 5. contrast.mjs checks all four themes and stops the run if a pair falls short.
// 6. tokens.mjs rewrites design-system/tokens.json.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';

const COLORS = 'projects/oriel-ui/styles/_theme-colors.scss';
let [primary, tertiary] = process.argv.slice(2);
if (!primary) {
  const seeds = fs.readFileSync(COLORS, 'utf8').match(/generated from primary: (#[0-9a-fA-F]{6}), tertiary: (#[0-9a-fA-F]{6})/);
  if (!seeds) throw new Error(`No seed colours recorded in ${COLORS}. Pass them: npm run theme -- '#primary' '#tertiary'`);
  [, primary, tertiary] = seeds;
}
if (![primary, tertiary].every((c) => /^#[0-9a-fA-F]{6}$/.test(c ?? ''))) {
  throw new Error(`Seeds must be two 6-digit hex colours, e.g. npm run theme -- '#2E7D6B' '#B5651D'`);
}

const node = (...args) =>
  execFileSync(process.execPath, args, { stdio: 'inherit', env: { ...process.env, NG_CLI_ANALYTICS: 'false' } });

node(
  'node_modules/@angular/cli/bin/ng.js', 'generate', '@angular/material:theme-color',
  `--primary-color=${primary}`, `--tertiary-color=${tertiary}`, '--include-high-contrast',
  '--directory=projects/oriel-ui/styles/', '--force', '--interactive=false',
);
node('tools/std.mjs');

// @material/material-color-utilities ships ESM with extensionless imports, which Node can't resolve; esbuild bundles it.
const tune = 'node_modules/.cache/oriel-tools/tune.mjs';
await build({ entryPoints: ['tools/tune.mjs'], bundle: true, platform: 'node', format: 'esm', outfile: tune, logLevel: 'warning' });
node(tune, primary, tertiary);

node('tools/emit-scss.mjs');
node('tools/contrast.mjs');
node('tools/tokens.mjs');
console.log(`\nTheme regenerated from ${primary} and ${tertiary}. Next: npm run build:lib && npm run check:a11y`);
