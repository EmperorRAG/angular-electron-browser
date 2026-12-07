// Records what mat.theme() emits for the palettes in projects/oriel-ui/styles/_theme-colors.scss, light and dark,
// as tools/std.json. tune.mjs starts from these values, so the AAA tuning moves Angular Material's real output.
import fs from 'node:fs';
import * as sass from 'sass';

const { css } = sass.compileString(
  `@use '@angular/material' as mat;
@use 'oriel-ui/styles/theme-colors' as colors;
.light { @include mat.theme((color: (primary: colors.$primary-palette, tertiary: colors.$tertiary-palette, theme-type: light))); }
.dark { @include mat.theme((color: (primary: colors.$primary-palette, tertiary: colors.$tertiary-palette, theme-type: dark))); }
`,
  { loadPaths: ['projects', 'node_modules'], quietDeps: true },
);

function roles(selector) {
  const body = css.match(new RegExp(`\\.${selector} \\{([^}]*)\\}`))?.[1];
  if (!body) throw new Error(`No .${selector} block in the compiled theme`);
  return Object.fromEntries([...body.matchAll(/--mat-sys-([a-z0-9-]+):\s*(#[0-9a-f]{6});/g)].map(([, role, hex]) => [role, hex]));
}

const std = { light: roles('light'), dark: roles('dark') };
fs.writeFileSync('tools/std.json', JSON.stringify(std, null, 1));
console.log(`std.json: ${Object.keys(std.light).length} colour roles per scheme`);
