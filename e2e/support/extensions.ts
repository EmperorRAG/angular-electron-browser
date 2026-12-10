import type { ElectronApplication, Locator, Page } from '@playwright/test';
import type { ExtensionItem, ExtensionsState, OrielBridge, StateEvent } from '@oriel/contract';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, invoke, launchApp, SITE, slice, test as base } from './app';

export { expect };

/**
 * The tests' extensions (`e2e/fixtures/extensions/`), and how a test meets them as a person does. Only an
 * unpackaged Oriel reads further built-ins from the folder `ORIEL_EXTENSION_FIXTURES` names, through the same
 * reader and index as its own (`electron/main/extensions/built-ins.ts`): an `index.json` that pins every file of
 * every extension by its size and SHA-256. The index is written at run time, for the test's own copy of the
 * fixtures, so that no committed index goes stale when a fixture is edited, and a test can add a file of its own
 * (Escaper's `aim.js`) before Oriel starts.
 */

/** The fixtures as they are committed: one folder for each test extension, named by its id. */
export const FIXTURES = path.resolve(__dirname, '../fixtures/extensions');

/** The index's own name (`INDEX_FILE` in `built-ins.ts`). */
const INDEX_FILE = 'index.json';

/** What Finder drops into folders on macOS: never a file of an extension's. */
const FINDER_FILE = '.DS_Store';

/** The names in `folder`, sorted as the build sorts them, without Finder's. */
function namesIn(folder: string, kind: 'file' | 'directory'): string[] {
  return readdirSync(folder, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.name !== FINDER_FILE && (kind === 'file' ? entry.isFile() : entry.isDirectory()),
    )
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** One file as the index pins it. */
interface Pin {
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
}

/**
 * The index of the extensions in `folder`, in exactly the build's shape (`builtInIndex` in
 * `tools/electron-build.mjs`, which `readBuiltInIndex` reads): `{ oriel: 1, extensions: [{ id, files: [{ name,
 * size, sha256 }] }] }`, the extensions sorted by id and each one's files by name, `manifest.json` among them.
 */
export function indexOf(folder: string): {
  readonly oriel: 1;
  readonly extensions: readonly { readonly id: string; readonly files: readonly Pin[] }[];
} {
  return {
    oriel: 1,
    extensions: namesIn(folder, 'directory').map((id) => ({
      id,
      files: namesIn(path.join(folder, id), 'file').map((name) => {
        const bytes = readFileSync(path.join(folder, id, name));
        return {
          name,
          size: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        };
      }),
    })),
  };
}

/**
 * Copies the fixtures into the test's profile folder, writes the files of `extra` there (`<id>/<file>` to its
 * text, such as `escaper/aim.js`), writes the index of that copy, and answers the folder to pass as
 * `ORIEL_EXTENSION_FIXTURES`.
 */
export function fixturesFor(profile: string, extra: Readonly<Record<string, string>> = {}): string {
  const folder = path.join(profile, 'extensions');
  mkdirSync(folder, { recursive: true });
  cpSync(FIXTURES, folder, {
    recursive: true,
    filter: (source) => path.basename(source) !== FINDER_FILE,
  });
  for (const [name, text] of Object.entries(extra)) {
    writeFileSync(path.join(folder, name), text);
  }
  writeFileSync(path.join(folder, INDEX_FILE), `${JSON.stringify(indexOf(folder), null, 2)}\n`);
  return folder;
}

/**
 * Starts Oriel with the tests' extensions as further built-ins, its windows opened behind the others so that a
 * run takes no keyboard from anyone (`ORIEL_START_BEHIND`). Never seeded: the platform is tested as a person meets
 * it, and every extension starts off.
 */
export function launchWithFixtures(
  profile: string,
  folder: string,
  env: Readonly<Record<string, string>> = {},
): Promise<ElectronApplication> {
  return launchApp(profile, {
    ORIEL_EXTENSION_FIXTURES: folder,
    ORIEL_START_BEHIND: '1',
    ...env,
  });
}

/**
 * The repository's fixtures, with the app started on the tests' extensions (`launchWithFixtures`) and closed after
 * the test. The `ui` fixture's check of Trusted Types holds as for every other spec.
 */
export const test = base.extend<{ fixtures: string }>({
  fixtures: async ({ profile }, use) => {
    await use(fixturesFor(profile));
  },
  app: async ({ profile, fixtures }, use) => {
    const app = await launchWithFixtures(profile, fixtures);
    await use(app);
    await app.close();
  },
});

// -------------------------------------------------------------------------------------------------------------
// Main's questions, which are boxes of the system's that a test cannot press.

/** One question main put, as `dialog.showMessageBox` was given it. */
export interface Asked {
  readonly type: string;
  readonly message: string;
  readonly detail: string;
  readonly buttons: readonly string[];
  readonly defaultId: number;
  readonly cancelId: number;
  readonly checkboxLabel: string | null;
  /** It was asked with a parent window, as main's questions must be (a signal works on macOS only so). */
  readonly parent: boolean;
}

/** How a test answers: the first button (`yes`), the second (`no`), or when `answerHeld` says so. */
export type Answer = 'yes' | 'no' | 'later';

/** What the main process keeps of the questions it put. */
interface QuestionScope {
  extensionsAsked?: Asked[];
  extensionsHeld?: ((answer: { response: number; checkboxChecked: boolean }) => void)[];
}

/**
 * Stands in for `dialog.showMessageBox` in the main process, as `downloads.spec.ts` does: it notes every question
 * and answers each with the button the test chose, at once, or (`'later'`) when `answerHeld` says so. It stays
 * until the app ends or another call replaces it.
 */
export async function answerQuestions(app: ElectronApplication, answer: Answer): Promise<void> {
  await app.evaluate(({ BaseWindow, dialog }, choice) => {
    const scope = globalThis as unknown as QuestionScope;
    const asked = (scope.extensionsAsked ??= []);
    const held = (scope.extensionsHeld ??= []);
    (
      dialog as unknown as { showMessageBox: (...args: unknown[]) => Promise<unknown> }
    ).showMessageBox = (...args) => {
      const options = args.at(-1) as {
        readonly type?: string;
        readonly message?: string;
        readonly detail?: string;
        readonly buttons?: readonly string[];
        readonly defaultId?: number;
        readonly cancelId?: number;
        readonly checkboxLabel?: string;
      };
      const owner = args.length === 2 ? args[0] : null;
      asked.push({
        type: options.type ?? '',
        message: options.message ?? '',
        detail: options.detail ?? '',
        buttons: [...(options.buttons ?? [])],
        defaultId: options.defaultId ?? -1,
        cancelId: options.cancelId ?? -1,
        checkboxLabel: options.checkboxLabel ?? null,
        // A window of Electron's that still lives, given before the options: `undefined` or `null` there is none.
        parent: owner instanceof BaseWindow && !owner.isDestroyed(),
      });
      return choice === 'later'
        ? new Promise((resolve) => held.push(resolve))
        : Promise.resolve({ response: choice === 'yes' ? 0 : 1, checkboxChecked: false });
    };
  }, answer);
}

/** Answers the questions held back (`'later'`) with the first button (`yes`) or the second (`no`). */
export function answerHeld(app: ElectronApplication, answer: 'yes' | 'no'): Promise<void> {
  return app.evaluate(
    (_electron, response) => {
      for (const settle of ((globalThis as unknown as QuestionScope).extensionsHeld ?? []).splice(
        0,
      )) {
        settle({ response, checkboxChecked: false });
      }
    },
    Number(answer === 'no'),
  );
}

/** The questions put so far, in order. */
export function questionsAsked(app: ElectronApplication): Promise<Asked[]> {
  return app.evaluate(() => [...((globalThis as unknown as QuestionScope).extensionsAsked ?? [])]);
}

// -------------------------------------------------------------------------------------------------------------
// The slice, the host's views, and the Extensions page.

/** The extensions slice, as main holds it now. */
export function extensionsOf(ui: Page): Promise<ExtensionsState> {
  return slice(ui, 'extensions');
}

/** One extension's item, as main holds it now. */
export async function itemOf(ui: Page, id: string): Promise<ExtensionItem> {
  const item = (await extensionsOf(ui)).items.find((each) => each.id === id);
  if (!item) {
    throw new Error(`The extensions slice lists no ${id}.`);
  }
  return item;
}

/** One extension's status kind now: poll it with `expect.poll`. */
export async function statusOf(ui: Page, id: string): Promise<ExtensionItem['status']> {
  return (await itemOf(ui, id)).status;
}

/** The view an extension shows now, as lines of text, or `null` when it shows none. */
export async function viewLines(ui: Page, id: string): Promise<string[] | null> {
  const view = (await itemOf(ui, id)).action?.view;
  return view ? view.lines.map((line) => line.text) : null;
}

/** An extension host's address: `oriel://ext-host/host.html` for every extension, each in a session of its own. */
export const HOST_VIEW = /^oriel:\/\/ext-host\//;

/** How many web contents are at `oriel://ext-host/` now: one for each extension host alive. */
export function hostViews(app: ElectronApplication): Promise<number> {
  return app.evaluate(
    ({ webContents }, pattern) =>
      webContents
        .getAllWebContents()
        .filter((each) => !each.isDestroyed() && new RegExp(pattern).test(each.getURL())).length,
    HOST_VIEW.source,
  );
}

/** What the main process keeps of the statuses an extension went through. */
interface StatusScope {
  oriel: OrielBridge;
  orielStatuses?: Record<string, string[]>;
}

/**
 * Notes, from now on, each status kind an extension goes through, in the window UI, from the state main pushes:
 * a status that lasts a moment (`starting`) is seen even when no poll would catch it.
 */
export async function watchStatuses(ui: Page, id: string): Promise<void> {
  await ui.evaluate((extensionId) => {
    const scope = globalThis as unknown as StatusScope;
    const seen = (scope.orielStatuses ??= {});
    const kinds: string[] = [];
    seen[extensionId] = kinds;
    scope.oriel.on('state', (event: StateEvent) => {
      if (event.slice !== 'extensions') {
        return;
      }
      const kind = event.value.items.find((item) => item.id === extensionId)?.status.kind;
      if (kind !== undefined && kinds.at(-1) !== kind) {
        kinds.push(kind);
      }
    });
  }, id);
}

/** The status kinds an extension went through since `watchStatuses`, each change once. */
export function statusesSeen(ui: Page, id: string): Promise<string[]> {
  return ui.evaluate(
    (extensionId) => [
      ...((globalThis as unknown as StatusScope).orielStatuses?.[extensionId] ?? []),
    ],
    id,
  );
}

/** Opens Oriel's Extensions page in a new tab of this window, as its menu item does, and waits for it. */
export async function openExtensionsPage(ui: Page): Promise<void> {
  await invoke(ui, 'command:run', { id: 'open.extensions' });
  await expect(ui.getByRole('heading', { level: 1, name: 'Extensions' })).toBeVisible();
}

/** An extension's row on the Extensions page. */
export const rowOf = (ui: Page, id: string): Locator =>
  ui.locator(`ori-extension-row[data-ori-entry="${id}"]`);

/** The switch that turns an extension on, by its name as the page labels it ("Turn on {name}"). */
export const toggleOf = (ui: Page, name: string): Locator =>
  ui.getByRole('switch', { name: `Turn on ${name}`, exact: true });

/** An extension's status line on the Extensions page. */
export const statusLineOf = (ui: Page, id: string): Locator =>
  rowOf(ui, id).locator('.extension__status');

/**
 * Turns extension `id` on as a person does: the Extensions page, the switch the page labels with its name (as the
 * slice gives it), and a yes to main's question (the next question main puts is answered yes). Waits until main
 * says it is on.
 */
export async function turnOn(app: ElectronApplication, ui: Page, id: string): Promise<void> {
  const { name } = await itemOf(ui, id);
  await answerQuestions(app, 'yes');
  if ((await ui.getByRole('heading', { level: 1, name: 'Extensions' }).count()) === 0) {
    await openExtensionsPage(ui);
  }
  await toggleOf(ui, name).click();
  await expect.poll(async () => (await itemOf(ui, id)).enabled).toBe(true);
  await expect(toggleOf(ui, name)).toBeChecked();
}

/**
 * Turns extension `id` on through the window UI's own bridge, with main's question answered yes: for tests whose
 * subject is not the page.
 */
export async function enable(app: ElectronApplication, ui: Page, id: string): Promise<void> {
  await answerQuestions(app, 'yes');
  expect(await invoke(ui, 'extensions:enable', { id, on: true })).toBe('done');
}

/** Sends extension `id` its command `command`, as its button in the popup does. */
export function command(ui: Page, id: string, name: string): Promise<void> {
  return invoke(ui, 'extensions:command', { id, command: name });
}

/**
 * Main still answers and still browses: the state comes, a new tab loads the fixture site's `/hello` and takes its
 * title, and no extension host is left but those of the extensions main says are starting or running.
 */
export async function mainLives(app: ElectronApplication, ui: Page): Promise<void> {
  await invoke(ui, 'state:get');
  const tab = await invoke(ui, 'tab:new', { url: `${SITE}/hello` });
  await expect
    .poll(async () => (await slice(ui, 'tabs')).tabs.find((each) => each.id === tab)?.title)
    .toBe('Hello fixture');
  await expect
    .poll(async () => {
      const alive = (await extensionsOf(ui)).items.filter(
        (item) => item.status.kind === 'starting' || item.status.kind === 'running',
      ).length;
      return (await hostViews(app)) - alive;
    })
    .toBe(0);
}
