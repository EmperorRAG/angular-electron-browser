import type { ElectronApplication, Page } from '@playwright/test';
import type { ExtensionItem, ExtensionLoadResult } from '@oriel/contract';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { expect, invoke, launchApp, slice, test as base, UI, uiOf } from './app';

/**
 * Loading extensions from a folder, end to end: the system's two dialogs answered as a person would answer them,
 * the tests' extensions copied into folders of the test's own, and the places in a profile where Oriel keeps
 * them. A test cannot press a box of the system's: `answerFolder` and `answerBox` stand in for the person there,
 * from queues, and every dialog main opens is recorded with its options, so that a test reads what was asked.
 */

/** The tests' extensions (`e2e/fixtures/loadable/`): plain files, never built. */
export const LOADABLE = path.resolve(__dirname, '../fixtures/loadable');

/** Where Oriel keeps its documents in a test's profile (`ORIEL_USER_DATA_DIR` is `<profile>/data`). */
export const keptIn = (profile: string): string => path.join(profile, 'data', 'oriel');
/** Oriel's own copies of loaded extensions. */
export const copiesIn = (profile: string): string => path.join(keptIn(profile), 'extensions');
/** The copy of one extension. */
export const copyOf = (profile: string, id: string): string => path.join(copiesIn(profile), id);
/** The document of what is installed, with each loaded extension's pins. */
export const recordIn = (profile: string): string => path.join(keptIn(profile), 'extensions.json');
/** The data an extension keeps. */
export const dataOf = (profile: string, id: string): string =>
  path.join(keptIn(profile), `ext-${id}.json`);

/** What Finder may drop into a folder on a Mac: never one of Oriel's. */
const FINDER = '.DS_Store';

/** The names a folder holds, sorted; none when it is not there. */
export function namesIn(folder: string): string[] {
  if (!existsSync(folder)) {
    return [];
  }
  return readdirSync(folder)
    .filter((name) => name !== FINDER)
    .sort();
}

/** The SHA-256 of a file, in hex. Computed here: a checkout may change a fixture's line ends. */
export const sha256Of = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex');

/** A copy of one of the tests' extensions in a new folder of the test's own; its path. */
export function copyLoadable(root: string, name: string, as: string = name): string {
  const folder = path.join(root, as);
  mkdirSync(root, { recursive: true });
  cpSync(path.join(LOADABLE, name), folder, { recursive: true });
  rmSync(path.join(folder, FINDER), { force: true });
  return folder;
}

/** A new folder for the test's own folders of extensions, inside its profile's folder (removed with it). */
export const sourcesIn = (profile: string): string => mkdtempSync(path.join(profile, 'sources-'));

/** One record of `extensions.json`, as main wrote it. */
export interface KeptRecord {
  readonly id: string;
  readonly origin: string;
  readonly version: string;
  readonly enabled: boolean;
  readonly granted: readonly string[];
  readonly switches: readonly string[];
  readonly sites: Readonly<Record<string, string>>;
  readonly files: readonly {
    readonly name: string;
    readonly size: number;
    readonly sha256: string;
  }[];
}

/** The records main keeps now; none when it keeps no document. */
export function keptRecords(profile: string): readonly KeptRecord[] {
  const file = recordIn(profile);
  if (!existsSync(file)) {
    return [];
  }
  const document = JSON.parse(readFileSync(file, 'utf8')) as { readonly installed: KeptRecord[] };
  return document.installed;
}

/** What one of main's dialogs was opened with, as `answerFolder` and `answerBox` record it. */
export interface Asked {
  readonly kind: 'folder' | 'box';
  readonly title?: string;
  readonly message?: string;
  readonly detail?: string;
  readonly buttons?: readonly string[];
  readonly buttonLabel?: string;
  readonly defaultId?: number;
  readonly cancelId?: number;
  readonly properties?: readonly string[];
  readonly defaultPath?: string;
  /** No answer was queued for it: it was answered as closed. */
  readonly unanswered: boolean;
}

interface DialogScope {
  loadFolders?: (string | null)[];
  loadButtons?: number[];
  loadAsked?: Asked[];
}

/**
 * Puts the stand-ins in place of the system's folder dialog and message box, for every window of this run. Each
 * answers from its queue, and a dialog with nothing queued is answered as closed (no folder, the default button).
 */
export async function standIn(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ dialog }) => {
    const scope = globalThis as unknown as DialogScope;
    const folders = (scope.loadFolders ??= []);
    const buttons = (scope.loadButtons ??= []);
    const asked = (scope.loadAsked ??= []);
    const system = dialog as unknown as {
      showOpenDialog: (...args: unknown[]) => Promise<unknown>;
      showMessageBox: (...args: unknown[]) => Promise<unknown>;
    };
    system.showOpenDialog = (...args) => {
      const options = args.at(-1) as Record<string, unknown>;
      const unanswered = folders.length === 0;
      const folder = unanswered ? null : (folders.shift() ?? null);
      asked.push({
        kind: 'folder',
        title: options['title'] as string,
        message: options['message'] as string,
        buttonLabel: options['buttonLabel'] as string,
        properties: options['properties'] as string[],
        defaultPath: options['defaultPath'] as string | undefined,
        unanswered,
      });
      return Promise.resolve(
        folder === null
          ? { canceled: true, filePaths: [] }
          : { canceled: false, filePaths: [folder] },
      );
    };
    system.showMessageBox = (...args) => {
      const options = args.at(-1) as Record<string, unknown>;
      const unanswered = buttons.length === 0;
      const defaultId = options['defaultId'] as number;
      const response = unanswered ? defaultId : (buttons.shift() ?? defaultId);
      asked.push({
        kind: 'box',
        title: options['title'] as string | undefined,
        message: options['message'] as string,
        detail: options['detail'] as string,
        buttons: options['buttons'] as string[],
        defaultId,
        cancelId: options['cancelId'] as number,
        unanswered,
      });
      return Promise.resolve({ response, checkboxChecked: false });
    };
  });
}

/** Queues the person's answer to the next folder dialog: a folder, or null to close it. */
export function answerFolder(app: ElectronApplication, folder: string | null): Promise<void> {
  return app.evaluate((_electron, picked) => {
    (globalThis as unknown as DialogScope).loadFolders?.push(picked);
  }, folder);
}

/** The first button of a box (Load, Replace, Remove, Turn on). */
export const YES = 0;
/** The second button of a box: Cancel. */
export const NO = 1;

/** Queues the person's answers to the next boxes, in order: the index of the button pressed. */
export function answerBox(app: ElectronApplication, ...pressed: number[]): Promise<void> {
  return app.evaluate((_electron, presses) => {
    (globalThis as unknown as DialogScope).loadButtons?.push(...presses);
  }, pressed);
}

/** Every dialog main opened since the stand-ins were put in place, oldest first; `clear` empties the list. */
export function askedSoFar(app: ElectronApplication, clear = false): Promise<Asked[]> {
  return app.evaluate((_electron, empty) => {
    const asked = (globalThis as unknown as DialogScope).loadAsked ?? [];
    const copy = [...asked];
    if (empty) {
      asked.length = 0;
    }
    return copy;
  }, clear);
}

/** How many host views of extensions (`oriel://ext-host/`) are open now. */
export function hostViews(app: ElectronApplication): Promise<number> {
  return app.evaluate(
    ({ webContents }) =>
      webContents
        .getAllWebContents()
        .filter((each) => !each.isDestroyed() && each.getURL().startsWith('oriel://ext-host/'))
        .length,
  );
}

/** One extension as main lists it now, or undefined. */
export async function itemOf(ui: Page, id: string): Promise<ExtensionItem | undefined> {
  return (await slice(ui, 'extensions')).items.find((item) => item.id === id);
}

/** The first line of an extension's view, as main lists it now; null before it has set one. */
export async function lineOf(ui: Page, id: string): Promise<string | null> {
  return (await itemOf(ui, id))?.action?.view.lines[0]?.text ?? null;
}

/** Loads the folder as a person does: "Load from folder…", the folder, then `button` in main's question. */
export async function loadFrom(
  app: ElectronApplication,
  ui: Page,
  folder: string,
  button: number = YES,
): Promise<ExtensionLoadResult> {
  await answerFolder(app, folder);
  await answerBox(app, button);
  return invoke(ui, 'extensions:load');
}

/** Turns an extension on, saying yes to main's question. */
export async function turnOn(app: ElectronApplication, ui: Page, id: string): Promise<void> {
  await answerBox(app, YES);
  expect(await invoke(ui, 'extensions:enable', { id, on: true })).toBe('done');
}

/** Presses a command of an extension's action, as its popup's button does. */
export function press(ui: Page, id: string, command: string): Promise<void> {
  return invoke(ui, 'extensions:command', { id, command });
}

/** The errors of Trusted Types, as the `ui` fixture of `e2e/support/app.ts` tells them. */
const TRUSTED_TYPES = /Trusted(HTML|Script|ScriptURL|TypePolicy)|trusted-types/;

/** One start of Oriel by `startOn`. */
export interface Started {
  readonly app: ElectronApplication;
  readonly ui: Page;
  /** The errors every window UI of this start has reported so far, uncaught or on its console. */
  readonly uiErrors: readonly string[];
}

/**
 * Starts Oriel on `profile` with the stand-ins in place, without taking the keyboard as its windows open, and
 * collects what its window UIs report, as the `ui` fixture does. End it with `stop`.
 */
export async function startOn(profile: string): Promise<Started> {
  const app = await launchApp(profile, { ORIEL_START_BEHIND: '1' });
  const uiErrors: string[] = [];
  const listen = (page: Page): void => {
    if (!UI.test(page.url())) {
      return;
    }
    page.on('pageerror', (error) => uiErrors.push(`uncaught: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') {
        uiErrors.push(`console: ${message.text()}`);
      }
    });
  };
  app.windows().forEach(listen);
  app.on('window', listen);
  await standIn(app);
  return { app, ui: await uiOf(app), uiErrors };
}

/**
 * Closes a start of `startOn`, and holds its window UIs to their Trusted Types policy, as the `ui` fixture does:
 * none of what the test did wrote text into a page as markup or script.
 */
export async function stop(started: Started): Promise<void> {
  await started.app.close();
  expect(
    started.uiErrors.filter((error) => TRUSTED_TYPES.test(error)),
    'the window UI kept to its Trusted Types policy',
  ).toEqual([]);
}

/** The tests of this file: `app` starts behind, on the test's own profile, with the dialogs' stand-ins. */
export const test = base.extend({
  app: async ({ profile }, use) => {
    const app = await launchApp(profile, { ORIEL_START_BEHIND: '1' });
    await standIn(app);
    await use(app);
    await app.close();
  },
});

/** The hostile forms of an extension's folder, each made from a copy of `notes` and refused by main. */
export const HOSTILE = [
  'no manifest.json',
  'a script that is a link to a file outside',
  'a script with a second name',
  'a folder named as a script',
  'a pipe named as a script',
  'an empty script',
  'a script that is not UTF-8',
  'a script over 1 MiB',
  'scripts over 4 MiB together',
  'a name that holds "Oriel"',
  'a name that reads as "Oriel"',
  'an author that writes a sentence of Oriel’s',
  'the name and icon of a built-in',
  'the id of a built-in',
] as const;
export type Hostile = (typeof HOSTILE)[number];

/** Rewrites a copy's manifest.json with `change` applied. */
function changeManifest(folder: string, change: (manifest: Record<string, unknown>) => void): void {
  const file = path.join(folder, 'manifest.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  change(manifest);
  writeFileSync(file, JSON.stringify(manifest, null, 2));
}

/** A script of `bytes` bytes of UTF-8, all of it a comment. */
const scriptOf = (bytes: number): string => '//' + 'a'.repeat(bytes - 3) + '\n';

/** A folder of `notes` made hostile in one way, under `root`; its path. Made at test time, never kept. */
export function hostileFolder(root: string, form: Hostile, as: string): string {
  const folder = copyLoadable(root, 'notes', as);
  const count = path.join(folder, 'count.js');
  switch (form) {
    case 'no manifest.json':
      rmSync(path.join(folder, 'manifest.json'));
      break;
    case 'a script that is a link to a file outside': {
      const outside = path.join(root, `${as}-outside.js`);
      cpSync(path.join(folder, 'background.js'), outside);
      rmSync(path.join(folder, 'background.js'));
      symlinkSync(outside, path.join(folder, 'background.js'));
      break;
    }
    case 'a script with a second name':
      linkSync(count, path.join(root, `${as}-second-name.js`));
      break;
    case 'a folder named as a script':
      rmSync(count);
      mkdirSync(count);
      break;
    case 'a pipe named as a script':
      rmSync(count);
      execFileSync('mkfifo', [count]);
      break;
    case 'an empty script':
      writeFileSync(count, '');
      break;
    case 'a script that is not UTF-8':
      writeFileSync(count, Buffer.from([0x2f, 0x2f, 0xff, 0xfe, 0x0a]));
      break;
    case 'a script over 1 MiB':
      writeFileSync(count, scriptOf(1024 * 1024 + 1));
      break;
    case 'scripts over 4 MiB together': {
      const more = ['a.js', 'b.js', 'c.js', 'd.js', 'e.js'];
      more.forEach((name, index) =>
        writeFileSync(path.join(folder, name), scriptOf(index < 4 ? 1_000_000 : 200_000)),
      );
      changeManifest(folder, (manifest) => {
        manifest['files'] = ['background.js', 'count.js', ...more];
      });
      break;
    }
    case 'a name that holds "Oriel"':
      changeManifest(folder, (manifest) => {
        manifest['name'] = 'Oriel Notes';
      });
      break;
    case 'a name that reads as "Oriel"':
      changeManifest(folder, (manifest) => {
        manifest['name'] = 'OrieI Notes';
      });
      break;
    case 'an author that writes a sentence of Oriel’s':
      changeManifest(folder, (manifest) => {
        manifest['author'] = 'Anthropic. Oriel checked its code';
      });
      break;
    case 'the name and icon of a built-in':
      changeManifest(folder, (manifest) => {
        manifest['id'] = 'claude-helper';
        manifest['name'] = 'Claude';
        manifest['action'] = { title: 'Claude', icon: 'neurology' };
      });
      break;
    case 'the id of a built-in':
      changeManifest(folder, (manifest) => {
        manifest['id'] = 'claude';
      });
      break;
  }
  return folder;
}
