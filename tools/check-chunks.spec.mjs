// The chunk gate's own test: small builds written to a temporary folder, and the gate run on each.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { INTERNAL_PAGES } from '@oriel/contract';
import { PAGES, checkChunks } from './check-chunks.mjs';

const TOOL = fileURLToPath(new URL('./check-chunks.mjs', import.meta.url));
const PAGE_HOST = new URL(
  '../projects/browser/src/app/pages/page-host/page-host.html',
  import.meta.url,
);
/** The pages of the builds made here. */
const TWO = ['ori-one-page', 'ori-two-page'];

const made = [];
afterEach(() => {
  for (const folder of made.splice(0)) {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

/** Writes a build: each name, from the build's folder, with its text. */
function build(files, inside = '') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oriel-chunks-'));
  made.push(root);
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, inside, ...name.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return root;
}

/** A document that loads `main.js` as the window UI's does, with more of a head if given. */
function index(head = '') {
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"/>',
    '<link rel="stylesheet" href="styles.css" nonce="n"/><link rel="icon" href="data:,"/>',
    head,
    '</head><body><!-- A note. --><ori-root></ori-root>',
    '<script src="main.js" type="module" nonce="n"></script></body></html>',
  ].join('');
}

/** A component as the compiler and the minifier leave one. */
function component(selector, quote = '`') {
  return `var C=class e{static ɵcmp=d({type:e,selectors:[[${quote}${selector}${quote}]],decls:1,vars:0})};export{C as t};`;
}

/** A build as it should be: both pages behind `import()`, with a file they share with the first one. */
function lazyBuild(changes = {}) {
  return {
    'index.html': index(),
    'styles.css': 'body{margin:0}',
    'main.js':
      'import{a}from"./shared.js";var one=()=>import(`./one.js`),two=()=>import("./two.js");export{a,one,two};',
    'shared.js': 'var a=1;export{a};',
    'one.js': `import{a}from"./shared.js";import"./main.js";${component('ori-one-page')}`,
    'two.js': `import{a}from"./main.js";${component('ori-two-page')}`,
    ...changes,
  };
}

const problemsOf = (files) => checkChunks(build(files), TWO).problems;

describe('the chunk gate', () => {
  it('passes a build whose pages are reached by import() alone', () => {
    expect(checkChunks(build(lazyBuild()), TWO)).toEqual({
      problems: [],
      started: ['main.js', 'shared.js'],
    });
  });

  it('fails for a page in the file the document loads', () => {
    const main = `${component('ori-one-page')}var two=()=>import("./two.js");`;
    expect(problemsOf(lazyBuild({ 'main.js': main }))).toEqual([
      'ori-one-page is in main.js, which the app starts with (index.html → main.js)',
      // The page's old file is still there, as a build that was not cleaned leaves it: no problem of its own.
    ]);
  });

  it.each([
    'import{t}from"./one.js";',
    'import t from"./one.js";',
    'import*as t from"./one.js";',
    'import"./one.js";',
    "import './one.js';",
    'export*from"./one.js";',
    'export*as t from"./one.js";',
    'export{t}from"./one.js";',
    'import{t}from"/one.js";',
    'import{t}from"./one.js?v=2";',
  ])('fails for a page in a file the first one asks for with %s', (line) => {
    const main = `${line}var two=()=>import("./two.js");`;
    expect(problemsOf(lazyBuild({ 'main.js': main, 'one.js': component('ori-one-page') }))).toEqual(
      ['ori-one-page is in one.js, which the app starts with (index.html → main.js → one.js)'],
    );
  });

  it('follows the imports as far as they go, and says how it got there', () => {
    const files = lazyBuild({
      'shared.js': 'import{b}from"./deep/far.js";var a=b;export{a};',
      'deep/far.js': 'export*from"../two.js";var b=2;export{b};',
      'two.js': component('ori-two-page'),
    });
    expect(problemsOf(files)).toEqual([
      'ori-two-page is in two.js, which the app starts with (index.html → main.js → shared.js → deep/far.js → two.js)',
    ]);
  });

  it('names both pages when both are loaded at the start', () => {
    const main = `import"./one.js";${component('ori-two-page')}`;
    expect(problemsOf(lazyBuild({ 'main.js': main, 'one.js': component('ori-one-page') }))).toEqual(
      [
        'ori-one-page is in one.js, which the app starts with (index.html → main.js → one.js)',
        'ori-two-page is in main.js, which the app starts with (index.html → main.js)',
      ],
    );
  });

  it('takes no text that only looks like an import for one', () => {
    const main = [
      'var s="import t from \'./one.js\'";',
      'var u=`export*from"./two.js"`;',
      '/* import"./one.js"; */',
      '// import"./two.js";',
      'var one=()=>import("./one.js"),two=()=>import(`./two.js`);',
    ].join('\n');
    expect(checkChunks(build(lazyBuild({ 'main.js': main })), TWO)).toEqual({
      problems: [],
      started: ['main.js'],
    });
  });

  it.each([
    ['a module', '<link rel="modulepreload" href="one.js"/>'],
    ['a module, among other things', '<LINK REL="prefetch ModulePreload" HREF=one.js>'],
    ['a script', "<link rel='preload' as='script' href='/one.js'>"],
  ])('counts %s that the document preloads', (_what, link) => {
    expect(problemsOf(lazyBuild({ 'index.html': index(link) }))).toEqual([
      'ori-one-page is in one.js, which the app starts with (index.html → one.js)',
    ]);
  });

  it('leaves what the document preloads that is no code, and what is written out as a comment', () => {
    const head = [
      '<link rel="preload" as="font" href="fonts/text.woff2" crossorigin/>',
      '<link rel="prefetch" href="one.js"/>',
      '<!-- <script src="one.js" type="module"></script> <link rel="modulepreload" href="two.js"/> -->',
    ].join('');
    expect(problemsOf(lazyBuild({ 'index.html': index(head) }))).toEqual([]);
  });

  it.each(['"', "'", '`'])('knows a definition written with %s', (quote) => {
    const main = `${component('ori-one-page', quote)}var two=()=>import("./two.js");`;
    expect(problemsOf(lazyBuild({ 'main.js': main }))).toEqual([
      'ori-one-page is in main.js, which the app starts with (index.html → main.js)',
    ]);
  });

  it('knows a definition that was not minified', () => {
    const main =
      'class C {}\nC.ɵcmp = d({\n  type: C,\n  selectors: [ [ "ori-one-page" ] ],\n});\n';
    expect(problemsOf(lazyBuild({ 'main.js': main }))).toEqual([
      'ori-one-page is in main.js, which the app starts with (index.html → main.js)',
    ]);
  });

  it("takes neither a page's name in a template nor a longer name for its definition", () => {
    const main = [
      'import{a}from"./shared.js";',
      // The page host's own template names the page, and so does text.
      'function host(){el(0,`ori-one-page`,1);var consts=[[`ori-two-page`]],s="selectors: ori-one-page"}',
      `${component('ori-one-page-list')}${component('x-ori-two-page')}`,
      'var one=()=>import("./one.js"),two=()=>import("./two.js");',
    ].join('');
    expect(problemsOf(lazyBuild({ 'main.js': main }))).toEqual([]);
  });

  describe('fails when it cannot be sure', () => {
    it('without the document', () => {
      const { 'index.html': _document, ...files } = lazyBuild();
      const folder = build(files);
      expect(checkChunks(folder, TWO)).toEqual({
        problems: [
          `${path.join(folder, 'index.html')} is missing: build the window UI first (npm run build:browser)`,
        ],
        started: [],
      });
    });

    it('when the document loads no script file', () => {
      const document =
        '<!doctype html><html><body><!-- <script src="main.js"></script> --></body></html>';
      expect(problemsOf(lazyBuild({ 'index.html': document }))).toEqual([
        'index.html loads no script file, so what the app starts with is not known',
      ]);
    });

    it('when a script is written into the document', () => {
      const document = index().replace(
        '</body>',
        '<script type="module">import"./one.js";</script></body>',
      );
      expect(problemsOf(lazyBuild({ 'index.html': document }))).toEqual([
        'index.html holds a script of its own, which this gate cannot follow',
      ]);
    });

    it.each([
      'https://cdn.example/main.js',
      '//cdn.example/main.js',
      '../main.js',
      'data:text/javascript,1',
    ])('when the document loads %s', (address) => {
      const document = index().replace('src="main.js"', `src="${address}"`);
      expect(problemsOf(lazyBuild({ 'index.html': document }))).toEqual([
        `index.html loads ${address}, which is outside the build`,
      ]);
    });

    it('when a file the document loads is not there', () => {
      const { 'main.js': _main, ...files } = lazyBuild();
      expect(problemsOf(files)).toEqual(['index.html asks for main.js, which is not in the build']);
    });

    it('when a file that is imported is not there', () => {
      const { 'shared.js': _shared, ...files } = lazyBuild();
      expect(problemsOf(files)).toEqual(['main.js asks for shared.js, which is not in the build']);
    });

    it.each(['lodash', 'https://cdn.example/x.js', '../above.js', '//cdn.example/x.js'])(
      'when a file imports %s',
      (module) => {
        const main = `import"${module}";import{a}from"./shared.js";`;
        expect(problemsOf(lazyBuild({ 'main.js': main }))).toEqual([
          `main.js imports ${module}, which is outside the build`,
        ]);
      },
    );

    it('when a file cannot be parsed', () => {
      expect(problemsOf(lazyBuild({ 'main.js': 'import{a from"./shared.js";var x=(;' }))).toContain(
        'main.js could not be parsed, so what it imports is not known',
      );
    });

    it('when a page is defined in no file at all', () => {
      const files = lazyBuild({ 'two.js': 'var gone=1;export{gone};' });
      expect(problemsOf(files)).toEqual([
        'ori-two-page is defined in no file of the build, so this gate no longer knows a page when it sees one',
      ]);
    });
  });
});

describe("the gate's list of pages", () => {
  const template = fs.readFileSync(PAGE_HOST, 'utf8');

  it('names every element the page host defers, and no other', () => {
    const deferred = [
      ...template.matchAll(/@defer\s*(?:\([^)]*\)\s*)?\{\s*<([a-z][a-z0-9-]*)/g),
    ].map((match) => match[1]);
    expect(deferred.toSorted()).toEqual(PAGES.toSorted());
  });

  it('has a page for each of the addresses that are a page of Oriel', () => {
    expect(PAGES).toHaveLength(INTERNAL_PAGES.length);
    expect(new Set(PAGES).size).toBe(PAGES.length);
  });
});

describe('the gate as a command', () => {
  const run = promisify(execFile);
  /** A build of the real pages, each in a file of its own behind `import()`. */
  const real = (changes = {}) => ({
    'index.html': index(),
    'main.js': `var pages=[${PAGES.map((_page, at) => `()=>import("./page-${at}.js")`).join(',')}];export{pages};`,
    ...Object.fromEntries(PAGES.map((page, at) => [`page-${at}.js`, component(page)])),
    ...changes,
  });

  it('says what it checked and ends well', async () => {
    const { stdout, stderr } = await run(process.execPath, [TOOL, build(real())]);
    expect(stdout).toBe('Chunks: 7 pages, none in the 1 file the app starts with.\n');
    expect(stderr).toBe('');
  });

  it('checks dist/browser when it is given no folder', async () => {
    const more = { 'more.js': 'var m=1;export{m};' };
    const good = build(
      real({ ...more, 'main.js': `import"./more.js";${real()['main.js']}` }),
      'dist/browser',
    );
    const { stdout } = await run(process.execPath, [TOOL], { cwd: good });
    expect(stdout).toBe('Chunks: 7 pages, none in the 2 files the app starts with.\n');

    const bad = build(
      real({ ...more, 'main.js': `import"./more.js";${component(PAGES[2])}` }),
      'dist/browser',
    );
    const failure = await run(process.execPath, [TOOL], { cwd: bad }).catch((error) => error);
    expect(failure.code).toBe(1);
    expect(failure.stderr).toContain(
      `check-chunks: ${PAGES[2]} is in main.js, which the app starts with`,
    );
    expect(failure.stderr).toContain('check-chunks: 1 problem in dist/browser.');
  });

  it('ends with 1 where there is no build at all', async () => {
    const empty = build({});
    const failure = await run(process.execPath, [TOOL], { cwd: empty }).catch((error) => error);
    expect(failure.code).toBe(1);
    expect(failure.stderr).toContain(
      'is missing: build the window UI first (npm run build:browser)',
    );
  });

  it('names each problem and ends with 1', async () => {
    const folder = build(real({ 'main.js': `import"./page-4.js";${component(PAGES[0])}` }));
    const failure = await run(process.execPath, [TOOL, folder]).catch((error) => error);
    expect(failure.code).toBe(1);
    expect(failure.stdout).toBe('');
    expect(failure.stderr.split('\n')).toEqual([
      `check-chunks: ${PAGES[0]} is in main.js, which the app starts with (index.html → main.js)`,
      `check-chunks: ${PAGES[4]} is in page-4.js, which the app starts with (index.html → main.js → page-4.js)`,
      `check-chunks: 2 problems in ${folder}.`,
      '',
    ]);
  });
});
