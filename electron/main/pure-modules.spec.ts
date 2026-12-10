import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '..', '..');

function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter(
      (entry) => entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts'),
    )
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/**
 * The modules a source asks for, as written: `from '…'`, a bare `import '…'`, `import('…')` and `require('…')`,
 * in any of the three kinds of quotation mark (`import()` and `require()` take a name in backticks). A type-only
 * import counts: it is an import all the same.
 */
function modulesAskedFor(text: string): string[] {
  return [
    ...text.matchAll(
      /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)(['"`])([^'"`\n]+)\1/g,
    ),
  ].map((match) => match[2] ?? '');
}
/** Electron under any of its names: `electron`, `electron/main`, `electron/common`, `electron/utility`, … */
const isElectron = (module: string): boolean =>
  module === 'electron' || module.startsWith('electron/');
const asksForElectron = (text: string): boolean => modulesAskedFor(text).some(isElectron);
const relative = (file: string): string => path.relative(ROOT, file);

/**
 * The modules a source imports, read by TypeScript's own parser, so that a comment or a string that reads like
 * an import is not taken for one: `import`, `export … from`, `import x = require()`, `import()`, `require()` and
 * an import type (`import('…').Name`). `typeOnly` marks what the build erases: `import type`, `export type`, an
 * import whose every name is a type, and an import type.
 */
function importsIn(text: string): { module: string; typeOnly: boolean }[] {
  const found: { module: string; typeOnly: boolean }[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
      const names = ts.isImportDeclaration(node) ? clause?.namedBindings : node.exportClause;
      const everyNameAType =
        names !== undefined &&
        (ts.isNamedImports(names) || ts.isNamedExports(names)) &&
        names.elements.length > 0 &&
        names.elements.every((element) => element.isTypeOnly) &&
        clause?.name === undefined;
      const typeOnly = ts.isImportDeclaration(node)
        ? clause !== undefined && (clause.isTypeOnly || everyNameAType)
        : node.isTypeOnly || everyNameAType;
      found.push({ module: node.moduleSpecifier.text, typeOnly });
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      found.push({ module: node.moduleReference.expression.text, typeOnly: node.isTypeOnly });
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteralLike(node.argument.literal)
    ) {
      found.push({ module: node.argument.literal.text, typeOnly: true });
    } else if (ts.isCallExpression(node)) {
      const called = node.expression;
      const first = node.arguments[0];
      const loads =
        called.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(called) && called.text === 'require');
      if (loads && first !== undefined && ts.isStringLiteralLike(first)) {
        found.push({ module: first.text, typeOnly: false });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile('source.ts', text, ts.ScriptTarget.Latest));
  return found;
}
const importsOf = (file: string): { module: string; typeOnly: boolean }[] =>
  importsIn(readFileSync(file, 'utf8'));
const modulesOf = (file: string): string[] => importsOf(file).map(({ module }) => module);

/**
 * The source file a relative module names, from the file that asks for it, or `null` when it names none. A name
 * written with `.js` at its end, as Node's own resolution wants it, names the `.ts` file of that name.
 */
function sourceOf(file: string, module: string): string | null {
  if (!module.startsWith('.')) {
    return null;
  }
  const base = path.resolve(path.dirname(file), module);
  return (
    [`${base}.ts`, path.join(base, 'index.ts'), base, base.replace(/\.js$/, '.ts')].find(
      (candidate) => candidate.endsWith('.ts') && existsSync(candidate),
    ) ?? null
  );
}

/**
 * Whether one import, as `importsIn` reads it, asks for Electron in a way that counts. In the file itself every
 * import of Electron counts, a type-only one too: it is an import all the same. In a module that file imports,
 * only an import that brings code counts, since a type-only import is erased by the build.
 */
const countsAsElectron = (
  { module, typeOnly }: { module: string; typeOnly: boolean },
  inTheFileItself: boolean,
): boolean => isElectron(module) && (inTheFileItself || !typeOnly);

/**
 * How a source file brings Electron with it, as the chain of files from it to the one that asks for Electron, or
 * `null` when it brings none: it asks for Electron itself (a type-only import counts there), or a module it
 * imports for its values asks for Electron's code, at any depth. Type-only imports are not followed (the build
 * erases them): pure modules take `JsonFile` and the like as types from `services.ts`, which names Electron's
 * types.
 */
function electronVia(
  file: string,
  seen = new Set<string>(),
  inTheFileItself = true,
): string[] | null {
  if (seen.has(file)) {
    return null;
  }
  seen.add(file);
  for (const found of importsOf(file)) {
    const { module, typeOnly } = found;
    if (countsAsElectron(found, inTheFileItself)) {
      return [relative(file), module];
    }
    if (typeOnly) {
      continue;
    }
    const source = sourceOf(file, module);
    const via = source === null ? null : electronVia(source, seen, false);
    if (via !== null) {
      return [relative(file), ...via];
    }
  }
  return null;
}
const bringsElectron = (file: string): boolean => electronVia(file) !== null;

/**
 * The files of the page folders that main may take, each folder's by name: the engine's and the reader's
 * protocols and a picture's header (`electron/engines/`), the page script's shapes (`electron/page-script/`),
 * and the extension host's protocol, plain JSON and API table (`electron/extension-host/`). Each is plain data
 * and guards, built into the page's script and into main alike.
 */
const MAIN_TAKES: Readonly<Record<string, readonly string[]>> = {
  engines: ['engine-protocol', 'reader-protocol', 'picture-header'],
  'page-script': ['page-shapes', 'picture-shapes'],
  'extension-host': [
    'ext-protocol',
    'json-value',
    'api-types',
    'api-core',
    'api-endpoint',
    'api-automation',
    'api-storage',
    'api-table',
  ],
};

/**
 * What a module that a file of main asks for takes from a page folder: `null` when it lies in none, else whether
 * main may take it (one of `MAIN_TAKES`, at the folder's top, with or without `.ts` or `.js`).
 */
function takenFromPage(file: string, module: string): { at: string; allowed: boolean } | null {
  if (!module.startsWith('.')) {
    return null;
  }
  const at = path.relative(path.join(ROOT, 'electron'), path.resolve(path.dirname(file), module));
  const [folder, ...rest] = at.split(path.sep);
  const names = folder === undefined ? undefined : MAIN_TAKES[folder];
  if (names === undefined) {
    return null;
  }
  const name = rest.join('/').replace(/\.(?:ts|js)$/, '');
  return { at, allowed: rest.length === 1 && names.includes(name) };
}

describe('module boundaries', () => {
  // The checks below read sources with a pattern. This is the pattern's own test: what it must see, and what
  // it must not take for Electron.
  it('knows every way a source can ask for Electron', () => {
    for (const source of [
      "import { app } from 'electron';",
      "import type { Session } from 'electron';",
      "import { app } from 'electron/main';",
      "import { nativeImage } from 'electron/common';",
      "import { net } from 'electron/utility';",
      "import { ipcRenderer } from 'electron/renderer';",
      'import { app } from "electron";',
      "import {\n  app,\n  session,\n} from 'electron';",
      "export { app } from 'electron';",
      "import 'electron';",
      "const { app } = require('electron');",
      "const main = require( 'electron/main' );",
      "const electron = await import('electron');",
      "let parts: typeof import('electron/main');",
      'const electron = await import(`electron`);',
      'const { app } = require(`electron/main`);',
    ]) {
      expect(asksForElectron(source), source).toBe(true);
    }
    for (const source of [
      "import { packager } from '@electron/packager';",
      "import { flipFuses } from '@electron/fuses';",
      "import { build } from 'electron-builder';",
      "import { stub } from '../testing/electron.stub';",
      "import { paths } from './electron';",
      "import { resistor } from 'electronics/parts';",
      "const runtime: 'electron' | 'node' = 'electron';",
      "import path from 'node:path';",
      "import { isCommandId } from '@oriel/contract';",
      'const parts = await import(`./electron`);',
      'const note = `import from electron`;',
    ]) {
      expect(asksForElectron(source), source).toBe(false);
    }
  });

  it('keeps the contract free of Electron, of Angular and of Node', () => {
    for (const file of sources(path.join(ROOT, 'contract'))) {
      const outside = modulesAskedFor(readFileSync(file, 'utf8')).filter(
        (module) =>
          isElectron(module) || module.startsWith('@angular/') || module.startsWith('node:'),
      );
      expect(outside, relative(file)).toEqual([]);
    }
  });

  // Pure modules hold the rules (what may load, where views go, what a permission gets). They take plain data
  // so they can be tested without Electron; this list is the promise that they stay that way.
  it('keeps the pure main-process modules free of Electron', () => {
    const pure = [
      'electron/main/permissions/policy.ts',
      'electron/main/sessions/csp.ts',
      'electron/main/sessions/placeholder-protocol.ts',
      'electron/main/sessions/ui-protocol.ts',
      'electron/main/sessions/url-policy.ts',
      'electron/main/sessions/user-agent.ts',
      'electron/main/windows/app-icon.ts',
      'electron/main/windows/fullscreen-notice.ts',
      'electron/main/windows/layout.ts',
      'electron/main/windows/page-area.ts',
      'electron/main/windows/ui-wait.ts',
      'electron/main/ipc/publisher.ts',
      'electron/main/store.ts',
      'electron/main/app/quit-hold.ts',
      'electron/main/settings/settings-store.ts',
      'electron/main/bookmarks/bookmarks-store.ts',
      'electron/main/history/history-store.ts',
      'electron/main/prompts/prompt-queue.ts',
      'electron/main/prompts/sign-in-rules.ts',
      'electron/main/persistence/memory-storage.ts',
      'electron/main/commands/accelerator.ts',
      'electron/main/commands/key-match.ts',
      'electron/main/commands/menu-template.ts',
      'electron/main/commands/shortcuts.ts',
      'electron/main/downloads/file-name.ts',
      'electron/main/downloads/open-question.ts',
      'electron/main/downloads/quarantine.ts',
      'electron/main/history/frecency.ts',
      'electron/main/ipc/throttle.ts',
      'electron/main/permissions/origin.ts',
      'electron/main/tabs/arrivals.ts',
      'electron/main/tabs/tab-order.ts',
      'electron/main/tabs/keyboard.ts',
      'electron/main/tabs/leave-question.ts',
      'electron/main/tabs/certificate-rules.ts',
      'electron/main/favicons/favicon-rules.ts',
      'electron/main/favicons/favicons.ts',
      'electron/main/favicons/bookmark-icons.ts',
      'electron/main/persistence/document-file.ts',
      'electron/main/persistence/saver.ts',
      'electron/main/persistence/storage.ts',
      'electron/main/history/history-rules.ts',
      'electron/main/history/history-database.ts',
      'electron/main/history/open-history.ts',
      'electron/main/browsing-data/clear-data.ts',
      'electron/main/session-restore/kept-tabs.ts',
      'electron/main/session-restore/saved-session.ts',
      'electron/main/session-restore/session-keeper.ts',
      'electron/main/downloads/downloads.ts',
      'electron/main/context-menu/page-menu-items.ts',
      'electron/main/permissions/site-permissions.ts',
      'electron/main/sessions/cookie-policy.ts',
      'electron/main/ai/catalogue.ts',
      'electron/main/ai/ai-document.ts',
      'electron/main/ai/ai-state.ts',
      'electron/main/ai/ai.ts',
      'electron/main/ai/ai-policy.ts',
      'electron/main/ai/ai-gate.ts',
      'electron/main/ai/host-supervisor.ts',
      'electron/main/ai/host-options.ts',
      'electron/main/ai/download-rules.ts',
      'electron/main/ai/file-jobs.ts',
      'electron/main/ai/gguf-header.ts',
      'electron/main/ai/gguf-rules.ts',
      'electron/main/ai/hop-identity.ts',
      'electron/main/ai/job-line.ts',
      'electron/main/ai/model-files.ts',
      'electron/main/ai/model-download.ts',
      'electron/main/ai/model-store.ts',
      'electron/main/ai/own-files.ts',
      'electron/main/ai/own-models.ts',
      'electron/main/ai/own-store.ts',
      'electron/main/ai/shipped-store.ts',
      'electron/main/licences/licences.ts',
      'electron/main/licences/credits.ts',
      'electron/main/ai/check-rules.ts',
      'electron/main/ai/check-types.ts',
      'electron/main/ai/checks.ts',
      'electron/main/sessions/engine-files.ts',
      'electron/main/windows/languages-slice.ts',
      'electron/main/translation/detect.ts',
      'electron/main/translation/engine-client.ts',
      'electron/main/translation/engine-pin.ts',
      'electron/main/translation/inline-markup.ts',
      'electron/main/translation/language-catalogue.ts',
      'electron/main/translation/pack-state.ts',
      'electron/main/translation/pack-store.ts',
      'electron/main/translation/page-answers.ts',
      'electron/main/translation/page-runner.ts',
      'electron/main/translation/page-source.ts',
      'electron/main/translation/pictures/picture-fetch.ts',
      'electron/main/translation/pictures/picture-job.ts',
      'electron/main/translation/pictures/picture-rules.ts',
      'electron/main/translation/pictures/pictures-document.ts',
      'electron/main/translation/pictures/pictures.ts',
      'electron/main/translation/pictures/reader-catalogue.ts',
      'electron/main/translation/pictures/reader-client.ts',
      'electron/main/translation/pictures/reader-pin.ts',
      'electron/main/translation/pictures/reader-store.ts',
      'electron/main/translation/pictures/types.ts',
      'electron/main/translation/tab-job.ts',
      'electron/main/translation/translation-document.ts',
      'electron/main/translation/translation-smoke.ts',
      'electron/main/translation/translation.ts',
      'electron/main/translation/types.ts',
      'electron/main/translation/unpack.ts',
      // Extensions, automation and the endpoint: the modules that hold their rules.
      'electron/main/automation/automation-ops.ts',
      'electron/main/automation/automation.ts',
      'electron/main/automation/capture.ts',
      'electron/main/automation/chords.ts',
      'electron/main/automation/control-state.ts',
      'electron/main/automation/doors.ts',
      'electron/main/automation/form-value.ts',
      'electron/main/automation/hit.ts',
      'electron/main/automation/input.ts',
      'electron/main/automation/outline.ts',
      'electron/main/automation/page-text.ts',
      'electron/main/automation/picture.ts',
      'electron/main/automation/refs.ts',
      'electron/main/automation/site-grants.ts',
      'electron/main/endpoint/endpoint-protocol.ts',
      'electron/main/extensions/api-action.ts',
      'electron/main/extensions/api-calls.ts',
      'electron/main/extensions/built-ins.ts',
      'electron/main/extensions/extension-smoke.ts',
      'electron/main/extensions/extensions-document.ts',
      'electron/main/extensions/extensions.ts',
      'electron/main/extensions/host-client.ts',
      'electron/main/extensions/host-watch.ts',
      'electron/main/extensions/manifest.ts',
      'electron/main/extensions/questions.ts',
      'electron/main/extensions/types.ts',
      'electron/main/sessions/extension-files.ts',
      'electron/main/windows/extensions-slice.ts',
      // Part C: loading extensions from a folder
      'electron/main/extensions/api-storage.ts',
      'electron/main/extensions/folder-extensions.ts',
      'electron/main/extensions/folder-read.ts',
      'electron/main/extensions/folder-types.ts',
      'electron/main/extensions/installed-store.ts',
      'electron/main/extensions/load-questions.ts',
    ];
    for (const file of pure) {
      expect(asksForElectron(readFileSync(path.join(ROOT, file), 'utf8')), file).toBe(false);
    }
  });

  // Extensions, automation and the endpoint are whole folders of main, and a new file in them is a rule module
  // unless it says otherwise: every file there brings no Electron, directly or through what it imports for its
  // values, but the few of `ELECTRON_SIDE`, each with the reason it needs Electron. The list is held true as well:
  // each of its files is there and does bring Electron, so that it cannot keep a name that no longer needs it.
  it('keeps the extensions, automation and endpoint folders free of Electron, but for their Electron side', () => {
    const ELECTRON_SIDE: Readonly<Record<string, string>> = {
      // It opens an extension's host: a WebContentsView in no window, through the engine view's openHiddenView,
      // in a session of its own (createExtensionSession in sessions.ts).
      'electron/main/extensions/host-view.ts': 'opens the host view',
    };
    const folders = ['extensions', 'automation', 'endpoint'].map((folder) =>
      path.join(ROOT, 'electron', 'main', folder),
    );
    for (const [file, why] of Object.entries(ELECTRON_SIDE)) {
      const at = path.join(ROOT, file);
      expect(existsSync(at), file).toBe(true);
      expect(
        folders.some((folder) => at.startsWith(folder + path.sep)),
        file,
      ).toBe(true);
      expect(bringsElectron(at), `${file} ${why}, so it must bring Electron`).toBe(true);
    }
    const electronSide = Object.keys(ELECTRON_SIDE).map((file) => path.join(ROOT, file));
    for (const folder of folders) {
      const files = sources(folder);
      expect(files.length, relative(folder)).toBeGreaterThan(0);
      for (const file of files) {
        if (!electronSide.includes(file)) {
          expect(electronVia(file)?.join(' -> ') ?? null, relative(file)).toBeNull();
        }
      }
    }
  });

  // The rule above and those below read imports with TypeScript's parser, and the rule above follows them. This
  // is their own test: what is an import and what only reads like one, and which imports bring code.
  it('reads imports as TypeScript does, and follows those that bring code', () => {
    const typeOnly = (text: string): boolean[] => importsIn(text).map((found) => found.typeOnly);
    for (const source of [
      "import type { JsonFile } from '../services';",
      "import type {\n  JsonFile,\n  Storage,\n} from '../services';",
      "import { type JsonFile, type Storage } from '../services';",
      "export type { Session } from 'electron';",
      "import type Electron from 'electron';",
      "let error: import('./ext-protocol').ApiError;",
    ]) {
      expect(typeOnly(source), source).toEqual([true]);
    }
    for (const source of [
      "import { type JsonFile, saver } from '../services';",
      "import { app } from 'electron';",
      "import '../sessions/sessions';",
      "export { openHiddenView } from '../translation/engine-view';",
      "export * from './y';",
      "import ts from 'typescript';",
      "import * as ts from 'typescript';",
      "const electron = await import('electron');",
      "const { app } = require('electron');",
      "import fs = require('node:fs');",
    ]) {
      expect(typeOnly(source), source).toEqual([false]);
    }
    for (const source of [
      '/** The profile from `--profile` on the command line. */',
      '// import { app } from "electron";',
      "const note = 'import { app } from electron';",
      'const from = 1;',
    ]) {
      expect(importsIn(source), source).toEqual([]);
    }
    // In the file itself, an import of Electron counts whether it brings code or not; in a module the file
    // imports, only one that brings code does.
    for (const source of [
      "import type { WebContents } from 'electron';",
      "import { type WebContents } from 'electron';",
      "export type { Session } from 'electron';",
      "import { app } from 'electron';",
      "const { app } = require('electron/main');",
    ]) {
      expect(
        importsIn(source).some((found) => countsAsElectron(found, true)),
        source,
      ).toBe(true);
    }
    for (const [source, counts] of [
      ["import type { WebContents } from 'electron';", false],
      ["import { type WebContents } from 'electron';", false],
      ["import { app } from 'electron';", true],
      ["import { type WebContents, app } from 'electron';", true],
      ["import type { JsonFile } from '../services';", false],
    ] as const) {
      expect(
        importsIn(source).some((found) => countsAsElectron(found, false)),
        source,
      ).toBe(counts);
    }
    // `services.ts` names Electron's types: it asks for Electron itself, and brings none of its code into a
    // module that imports it.
    const services = path.join(ROOT, 'electron', 'main', 'services.ts');
    expect(asksForElectron(readFileSync(services, 'utf8'))).toBe(true);
    expect(bringsElectron(services)).toBe(true);
    expect(electronVia(services, new Set(), false)).toBeNull();
    expect(bringsElectron(path.join(ROOT, 'electron', 'main', 'sessions', 'sessions.ts'))).toBe(
      true,
    );
    // A relative name written with `.js` at its end is followed to its `.ts` file.
    const hostClient = path.join(ROOT, 'electron', 'main', 'extensions', 'host-client.ts');
    for (const module of [
      '../../extension-host/ext-protocol',
      '../../extension-host/ext-protocol.js',
      '../../extension-host/ext-protocol.ts',
    ]) {
      expect(sourceOf(hostClient, module), module).toBe(
        path.join(ROOT, 'electron', 'extension-host', 'ext-protocol.ts'),
      );
    }
    expect(sourceOf(hostClient, '../../extension-host/no-such-file.js')).toBeNull();
    expect(sourceOf(hostClient, 'electron')).toBeNull();
  });

  it('lets the preload import nothing but Electron and the contract', () => {
    for (const file of sources(path.join(ROOT, 'electron', 'preload'))) {
      const imports = modulesAskedFor(readFileSync(file, 'utf8'));
      expect(
        imports.filter((name) => name !== 'electron' && name !== '@oriel/contract'),
        relative(file),
      ).toEqual([]);
    }
  });

  // The engine's page runs in the engine view, the page script in a web page's own document, and an
  // extension's host in its page and its worker. None of them has Electron or Node, and none may pull in a
  // module of the main process: each is built to scripts out of its own folder. Main takes files of theirs:
  // the engine's and the reader's protocols, the page's shapes, and the host's protocol and API table.
  // The pattern also takes a property named `from` for an import. What it finds after one begins like no
  // module's name, and is left out here.
  // One allowance: the reader's page imports ONNX Runtime's own file, copied beside it and never bundled, as
  // `./ort.js`, and one file of declarations gives that address the package's types. It alone may name the
  // package, and it names nothing else.
  it('lets what runs in a page import nothing from outside its own folder', () => {
    const ortTypes = path.join(ROOT, 'electron', 'engines', 'ort.d.ts');
    const allowed = (file: string, name: string): boolean =>
      file === ortTypes && name === 'onnxruntime-web/wasm';
    expect(modulesAskedFor(readFileSync(ortTypes, 'utf8'))).toEqual(['onnxruntime-web/wasm']);
    const outside = (name: string): boolean =>
      /^[@#\w./]/.test(name) && (!name.startsWith('./') || name.includes('..'));
    for (const name of [
      'electron',
      'node:fs',
      'fs',
      '../main/paths',
      './../main/paths',
      '@oriel/contract',
    ]) {
      expect(outside(name), name).toBe(true);
    }
    for (const name of ['./engine-protocol', './text', ', ', '] === ']) {
      expect(outside(name), name).toBe(false);
    }
    for (const folder of ['engines', 'page-script', 'extension-host']) {
      const files = sources(path.join(ROOT, 'electron', folder));
      expect(files.length, folder).toBeGreaterThan(0);
      for (const file of files) {
        expect(
          modulesAskedFor(readFileSync(file, 'utf8')).filter(
            (name) => outside(name) && !allowed(file, name),
          ),
          relative(file),
        ).toEqual([]);
      }
    }
  });
  // A built-in extension is built on Oriel's public API alone, which its worker finds as the global `oriel`,
  // typed by `electron/extension-host/oriel.d.ts` through the worker's tsconfig and never imported. Its sources
  // import nothing from outside their own folder: no `..`, no package, no `node:`, no Electron, no contract. Its
  // own protocol, which the bridge shares, imports nothing at all.
  it('lets a built-in extension import nothing from outside its own folder', () => {
    const outside = (name: string): boolean => !/^\.\/[^/]/.test(name) || name.includes('..');
    for (const name of [
      '../../contract',
      '@oriel/contract',
      'electron',
      'node:fs',
      'zod',
      './../claude/tools',
      './sub/../../x',
      '/abs/path',
    ]) {
      expect(outside(name), name).toBe(true);
    }
    for (const name of ['./claude-protocol', './tools', './manifest.json']) {
      expect(outside(name), name).toBe(false);
    }
    const extensions = readdirSync(path.join(ROOT, 'extensions'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(extensions).toContain('claude');
    for (const id of extensions) {
      const files = sources(path.join(ROOT, 'extensions', id));
      expect(files.length, id).toBeGreaterThan(0);
      for (const file of files) {
        expect(modulesOf(file).filter(outside), relative(file)).toEqual([]);
      }
    }
    const protocol = path.join(ROOT, 'extensions', 'claude', 'claude-protocol.ts');
    expect(modulesOf(protocol), relative(protocol)).toEqual([]);
  });

  // Main takes a page folder's files only from `MAIN_TAKES`: plain data and guards that are built into the page's
  // script and main alike. Anything else of theirs (the host's page, its runtime, an engine) is code for a
  // browser that main must never run.
  it('lets main take from the page folders only their protocols and shapes', () => {
    const at = (...parts: string[]): string => path.join(ROOT, 'electron', 'main', ...parts);
    for (const [file, module] of [
      [at('paths.ts'), '../engines/engine-protocol'],
      [at('extensions', 'host-client.ts'), '../../extension-host/ext-protocol'],
      [at('extensions', 'host-client.ts'), '../../extension-host/json-value.ts'],
      [at('translation', 'pictures', 'types.ts'), '../../../page-script/picture-shapes'],
      [at('translation', 'pictures', 'types.ts'), '../../../engines/picture-header.js'],
    ] as const) {
      expect(takenFromPage(file, module), module).toEqual({
        at: expect.any(String),
        allowed: true,
      });
    }
    for (const [file, module] of [
      [at('extensions', 'host-view.ts'), '../../extension-host/host-page'],
      [at('extensions', 'host-view.ts'), '../../extension-host/runtime'],
      [at('paths.ts'), '../engines/bergamot-engine'],
      [at('paths.ts'), '../page-script/script'],
      [at('paths.ts'), '../engines/sub/engine-protocol'],
    ] as const) {
      expect(takenFromPage(file, module), module).toEqual({
        at: expect.any(String),
        allowed: false,
      });
    }
    for (const [file, module] of [
      [at('paths.ts'), './services'],
      [at('paths.ts'), '@oriel/contract'],
      [at('paths.ts'), 'node:path'],
      [at('extensions', 'types.ts'), '../automation/doors'],
    ] as const) {
      expect(takenFromPage(file, module), module).toBeNull();
    }
    for (const file of sources(path.join(ROOT, 'electron', 'main'))) {
      const refused = modulesOf(file)
        .map((module) => takenFromPage(file, module))
        .filter((taken) => taken !== null && !taken.allowed)
        .map((taken) => taken?.at);
      expect(refused, relative(file)).toEqual([]);
    }
  });

  // The endpoint's protocol is shared with the bridge, so it imports nothing. The bridge is a Node program beside
  // the browser: it takes no Electron, and of this repository only the two protocols it speaks, the endpoint's
  // and the Claude extension's. Of packages, Node's own modules, the MCP server's package and zod.
  it("lets the endpoint's protocol import nothing and the bridge only its protocols and packages", () => {
    const protocol = path.join(ROOT, 'electron', 'main', 'endpoint', 'endpoint-protocol.ts');
    expect(modulesOf(protocol), relative(protocol)).toEqual([]);
    const shared = [
      path.join(ROOT, 'electron', 'main', 'endpoint', 'endpoint-protocol.ts'),
      path.join(ROOT, 'extensions', 'claude', 'claude-protocol.ts'),
    ];
    const bridge = path.join(ROOT, 'bridge');
    const refused = (file: string, module: string): boolean => {
      if (module.startsWith('.')) {
        const source = sourceOf(file, module);
        return (
          source === null || !(source.startsWith(bridge + path.sep) || shared.includes(source))
        );
      }
      return !(
        module.startsWith('node:') ||
        module === 'zod' ||
        module === '@modelcontextprotocol/server' ||
        module.startsWith('@modelcontextprotocol/server/')
      );
    };
    const tool = path.join(bridge, 'tools.ts');
    for (const module of [
      './answers',
      '../extensions/claude/claude-protocol',
      '../electron/main/endpoint/endpoint-protocol',
      'node:net',
      'zod',
      '@modelcontextprotocol/server',
      '@modelcontextprotocol/server/stdio',
    ]) {
      expect(refused(tool, module), module).toBe(false);
    }
    for (const module of [
      'electron',
      'electron/main',
      'net',
      '@oriel/contract',
      '@modelcontextprotocol/server-extra',
      '../electron/main/endpoint/endpoint',
      '../electron/main/services',
      '../extensions/claude/tools',
      './no-such-file',
    ]) {
      expect(refused(tool, module), module).toBe(true);
    }
    const files = sources(bridge);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(
        modulesOf(file).filter((module) => refused(file, module)),
        relative(file),
      ).toEqual([]);
    }
  });
});
