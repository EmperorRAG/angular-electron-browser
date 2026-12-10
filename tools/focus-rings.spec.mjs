// Every element of the window UI that a script puts focus on (`tabindex="-1"`: a heading that focus waits on when
// a control under it went, a note that replaced a list) draws Oriel's own focus ring, as
// design-system/accessibility.md asks of every focusable element (2.4.13): 3px solid `mat-sys-primary` when focus
// is visible. Without a rule of its own such an element shows Chromium's default ring, thin and in no theme's
// colour. Each template's stylesheet, beside it with the same name, is compiled as the build compiles it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as sass from 'sass';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const APP = path.join(ROOT, 'projects/browser/src/app');
const GLOBAL = path.join(ROOT, 'projects/browser/src/styles.scss');
const RING = /outline:\s*3px solid var\(--mat-sys-primary\)/;

function templates(folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const at = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      return templates(at);
    }
    return entry.name.endsWith('.html') ? [at] : [];
  });
}

/** The static classes of each element whose start tag says `tabindex="-1"`. */
function focusTargets(html) {
  const tags = html.match(/<[a-z][\w-]*\b[^<>]*\btabindex="-1"[^<>]*>/g) ?? [];
  return tags.map((tag) => {
    const classes = /\sclass="([^"]+)"/.exec(tag);
    const classNames = classes ? classes[1].trim().split(/\s+/) : [];
    return { tag, classNames, className: classNames.join('.') };
  });
}

function compiled(file) {
  return sass.compile(file, {
    loadPaths: [path.join(ROOT, 'projects'), path.join(ROOT, 'node_modules')],
  }).css;
}

/** The CSS holds a rule for `.{className}:focus-visible` that draws the ring. */
function drawsRing(css, className) {
  const escaped = className.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
  const selector = new RegExp(`\\.${escaped}:focus-visible(?![\\w-])`);
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].some(
    ([, selectors, body]) =>
      selectors.split(',').some((each) => selector.test(each.trim())) && RING.test(body),
  );
}

describe("Oriel's focus ring on what a script focuses", () => {
  const globalCss = compiled(GLOBAL);
  const cases = templates(APP).flatMap((file) =>
    focusTargets(fs.readFileSync(file, 'utf8')).map((target) => ({
      file: path.relative(ROOT, file),
      ...target,
    })),
  );

  it("finds such elements, the Extensions popup's section heading among them", () => {
    expect(cases.flatMap((each) => each.classNames)).toContain('extensions__name');
  });

  it.each(cases)('$file: .$className draws the ring', ({ file, tag, classNames }) => {
    expect(classNames.length, `${file}: ${tag} has no class for a rule to name`).toBeGreaterThan(0);
    const own = path.join(ROOT, file.replace(/\.html$/, '.scss'));
    const css = (fs.existsSync(own) ? compiled(own) : '') + globalCss;
    expect(
      classNames.some((className) => drawsRing(css, className)),
      `${file}: no :focus-visible with the 3px ring on any of .${classNames.join(', .')}`,
    ).toBe(true);
  });
});
