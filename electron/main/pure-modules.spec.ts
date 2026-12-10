import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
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
      // The extensions run's lead commit: its pure modules, and the stand-ins its builders replace.
      'electron/main/automation/automation.ts',
      'electron/main/automation/capture.ts',
      'electron/main/automation/chords.ts',
      'electron/main/automation/doors.ts',
      'electron/main/automation/form-value.ts',
      'electron/main/automation/hit.ts',
      'electron/main/automation/input.ts',
      'electron/main/automation/outline.ts',
      'electron/main/automation/page-text.ts',
      'electron/main/automation/picture.ts',
      'electron/main/automation/refs.ts',
      'electron/main/endpoint/endpoint-protocol.ts',
      'electron/main/extensions/api-action.ts',
      'electron/main/extensions/api-calls.ts',
      'electron/main/extensions/built-ins.ts',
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
});
