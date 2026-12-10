// The chunk gate of the window UI's build: Oriel's own pages stay out of the code the app starts with.
//
// The page host draws each of those pages inside `@defer`, so the build gives each a file of its own, which is
// fetched when a tab first shows that page. A `@defer` that is taken away, or a plain import of a page's component
// from code that is loaded at the start, puts the page back into the first load, and nothing else fails when that
// happens. `npm run build:browser` runs this gate after `ng build browser`.
//
//   node tools/check-chunks.mjs               the build in dist/browser
//   node tools/check-chunks.mjs <folder>      another build of the window UI
//
// What the app starts with: the script files that index.html loads or preloads, and every file those import or
// re-export from, however far that goes. `import()` is the lazy kind and is not followed. The scripts are parsed
// with the TypeScript compiler API, so text that only looks like an import counts for nothing. A page is where its
// component is defined: `selectors:[["ori-settings-page"]]`, as Angular's compiler writes it.
//
// The gate fails when it cannot be sure: no index.html, no script in it or a script written into it, a file that
// is missing or cannot be parsed, an import that leaves the build, and a page that is defined in no file at all.
// It prints `check-chunks: …` for each problem and exits 1, or prints
// `Chunks: 6 pages, none in the 1 file the app starts with.`
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const BUILD = 'dist/browser';
const DOCUMENT = 'index.html';
/**
 * Oriel's own pages, each by the selector of the component that draws it. The page host's template
 * (projects/browser/src/app/pages/page-host/page-host.html) defers exactly these: the gate's test holds the two
 * together.
 */
export const PAGES = [
  'ori-new-tab-page',
  'ori-history-page',
  'ori-bookmarks-page',
  'ori-downloads-page',
  'ori-settings-page',
  'ori-licences-page',
  'ori-extensions-page',
];
const SCRIPT_FILE = /\.m?js$/;

/** Matches a component's definition in built code: its selector, in any of the three kinds of quotes. */
function definitionOf(selector) {
  const literal = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\bselectors:\\s*\\[\\s*\\[\\s*(["'\`])${literal}\\1`);
}

/** The attributes of one tag, names in lower case. A value may stand in either kind of quotes or in none. */
function attributesOf(text) {
  const found = new Map();
  for (const match of text.matchAll(
    /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g,
  )) {
    found.set(match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '');
  }
  return found;
}

/**
 * What a document asks for as it opens: `files` are the addresses of its scripts and of the scripts and modules it
 * preloads, and `inline` counts the scripts written into the document itself, which this gate cannot follow.
 */
function scriptsOf(html) {
  const text = html.replace(/<!--[\s\S]*?-->/g, '');
  const files = [];
  let inline = 0;
  for (const [, attributeText, body] of text.matchAll(
    /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi,
  )) {
    const attributes = attributesOf(attributeText);
    if (attributes.has('src')) {
      files.push(attributes.get('src'));
    } else if (body.trim() !== '') {
      inline += 1;
    }
  }
  for (const [, attributeText] of text.matchAll(/<link\b([^>]*)>/gi)) {
    const attributes = attributesOf(attributeText);
    const rel = (attributes.get('rel') ?? '').toLowerCase().split(/\s+/);
    const preloadsCode =
      rel.includes('modulepreload') ||
      (rel.includes('preload') && attributes.get('as')?.toLowerCase() === 'script');
    if (preloadsCode && attributes.has('href')) {
      files.push(attributes.get('href'));
    }
  }
  return { files, inline };
}

/**
 * The file inside the build that an address leads to, as a path from the build's folder with forward slashes, or
 * null for an address that leaves the build: another scheme or host, or a path above the folder. `from` is the
 * file that holds the address.
 */
function fileFor(from, address) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(address) || address.startsWith('//')) {
    return null;
  }
  const [pathname] = address.split(/[?#]/, 1);
  const joined = pathname.startsWith('/')
    ? pathname.slice(1)
    : path.posix.join(path.posix.dirname(from), pathname);
  const file = path.posix.normalize(joined);
  return file === '.' || file === '..' || file.startsWith('../') || file.startsWith('/')
    ? null
    : file;
}

/** The same for a module's import. A bare name (`import 'lodash'`) is no address at all in a browser. */
function importedFile(from, module) {
  return /^\.{0,2}\//.test(module) ? fileFor(from, module) : null;
}

/**
 * The modules a script asks for before it runs (`import … from '…'`, `import '…'` and `export … from '…'`), null
 * standing for one that is not plain text, and whether the parser could read the whole script.
 */
function staticImports(name, text) {
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  // TypeScript keeps the syntax errors of a file it has parsed on the file. The field is not in its typings.
  if (!Array.isArray(source.parseDiagnostics)) {
    throw new Error(`this TypeScript (${ts.version}) does not say whether it could parse a file`);
  }
  const modules = source.statements
    .filter((statement) => ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement))
    .map((statement) => statement.moduleSpecifier)
    .filter((specifier) => specifier !== undefined)
    .map((specifier) => (ts.isStringLiteral(specifier) ? specifier.text : null));
  return { modules, parsed: source.parseDiagnostics.length === 0 };
}

function isFile(file) {
  return fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true;
}

/**
 * Every file the app starts with: the given ones and all that those import. Each is a key, and its value is the
 * file that asked for it.
 */
function startedWith(folder, first, problems) {
  const askedBy = new Map(first.map((file) => [file, DOCUMENT]));
  const queue = [...first];
  // The queue grows while it is walked.
  for (const file of queue) {
    const onDisk = path.join(folder, ...file.split('/'));
    if (!isFile(onDisk)) {
      problems.push(`${askedBy.get(file)} asks for ${file}, which is not in the build`);
      continue;
    }
    if (!SCRIPT_FILE.test(file)) {
      continue;
    }
    const { modules, parsed } = staticImports(file, fs.readFileSync(onDisk, 'utf8'));
    if (!parsed) {
      problems.push(`${file} could not be parsed, so what it imports is not known`);
    }
    for (const module of modules) {
      const next = module === null ? null : importedFile(file, module);
      if (next === null) {
        problems.push(
          `${file} imports ${module ?? 'a module it does not name in plain text'}, which is outside the build`,
        );
      } else if (!askedBy.has(next)) {
        askedBy.set(next, file);
        queue.push(next);
      }
    }
  }
  return askedBy;
}

/** How a file came to be loaded at the start: `index.html → main.js → chunk.js`. */
function trail(file, askedBy) {
  const steps = [file];
  while (steps[0] !== DOCUMENT) {
    steps.unshift(askedBy.get(steps[0]));
  }
  return steps.join(' → ');
}

/** Every script file of a build, as paths from its folder with forward slashes. */
function scriptFiles(folder) {
  return fs
    .readdirSync(folder, { recursive: true })
    .map((file) => file.split(path.sep).join('/'))
    .filter((file) => SCRIPT_FILE.test(file) && isFile(path.join(folder, ...file.split('/'))))
    .sort();
}

/**
 * Checks one build of the window UI. `problems` is empty when none of the pages is in a file the app starts
 * with, and `started` lists those files.
 */
export function checkChunks(folder, pages = PAGES) {
  const document = path.join(folder, DOCUMENT);
  if (!isFile(document)) {
    return {
      problems: [`${document} is missing: build the window UI first (npm run build:browser)`],
      started: [],
    };
  }
  const problems = [];
  const { files, inline } = scriptsOf(fs.readFileSync(document, 'utf8'));
  if (files.length === 0) {
    problems.push(`${DOCUMENT} loads no script file, so what the app starts with is not known`);
  }
  if (inline > 0) {
    problems.push(`${DOCUMENT} holds a script of its own, which this gate cannot follow`);
  }
  const first = new Set();
  for (const address of files) {
    const file = fileFor(DOCUMENT, address);
    if (file === null) {
      problems.push(`${DOCUMENT} loads ${address}, which is outside the build`);
    } else {
      first.add(file);
    }
  }
  const askedBy = startedWith(folder, [...first], problems);

  const scripts = scriptFiles(folder).map((file) => ({
    file,
    text: fs.readFileSync(path.join(folder, ...file.split('/')), 'utf8'),
  }));
  for (const page of pages) {
    const definition = definitionOf(page);
    const homes = scripts.filter(({ text }) => definition.test(text)).map(({ file }) => file);
    if (homes.length === 0) {
      problems.push(
        `${page} is defined in no file of the build, so this gate no longer knows a page when it sees one`,
      );
    }
    for (const home of homes.filter((file) => askedBy.has(file))) {
      problems.push(`${page} is in ${home}, which the app starts with (${trail(home, askedBy)})`);
    }
  }
  return { problems, started: [...askedBy.keys()] };
}

function run() {
  const folder = process.argv[2] ?? BUILD;
  const { problems, started } = checkChunks(folder);
  for (const problem of problems) {
    console.error(`check-chunks: ${problem}`);
  }
  if (problems.length > 0) {
    console.error(
      `check-chunks: ${problems.length} ${problems.length === 1 ? 'problem' : 'problems'} in ${folder}.`,
    );
    process.exitCode = 1;
    return;
  }
  const count = `${started.length} ${started.length === 1 ? 'file' : 'files'}`;
  console.log(`Chunks: ${PAGES.length} pages, none in the ${count} the app starts with.`);
}

// Node says whether a module was imported or is the program it was asked to run. The gate runs unless it was
// imported for certain: a Node that does not say runs it.
if (import.meta.main !== false) {
  run();
}
