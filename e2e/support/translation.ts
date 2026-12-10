import type { ElectronApplication, Locator, Page } from '@playwright/test';
import {
  type LanguageFiles,
  type LanguagesState,
  NO_TRANSLATION,
  type TabTranslation,
  type TranslationPhase,
} from '@oriel/contract';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { PairSpec, PinnedPart } from '../../electron/main/translation/types';
import { expect, invoke, pageByUrl, SITE, slice, UI } from './app';
import { newRun } from './model';

/**
 * Page translation as the tests drive it. The language files are the fixture site's small ones (`/packs/`), no
 * model, pinned in a catalogue that an unpackaged Oriel reads from the file ORIEL_TRANSLATION_CATALOGUE names: no
 * test fetches a language from anywhere else. Every test but one has the engine that answers by rule
 * (ORIEL_TRANSLATION_ENGINE=scripted), whose table decides what the fixture's pages say once translated
 * (`tools/fixture-server.mjs`, TRANSLATE).
 */

/** The fixture site's pages for translation. */
export const TRANSLATE = {
  /** Declared German, with every kind of text that is left alone. */
  german: `${SITE}/translate/german`,
  english: `${SITE}/translate/english`,
  /** German under `default-src 'none'`. */
  strict: `${SITE}/translate/strict`,
  /** German without `lang`. */
  undeclared: `${SITE}/translate/undeclared`,
  /** Kana without `lang`. */
  japanese: `${SITE}/translate/japanese`,
  /** 49 blocks, each batch of them 1.5 seconds. */
  slow: `${SITE}/translate/slow`,
  /** Two links whose tags come back in reverse order. */
  reversed: `${SITE}/translate/reversed`,
  /** A block whose batch the engine fails. */
  crash: `${SITE}/translate/crash`,
  /** For the model's check: one sentence it corrects, one it finds right. */
  check: `${SITE}/translate/check`,
  /** The sentence it corrects, and one with `<|` that the screen refuses. */
  checkMarker: `${SITE}/translate/check-marker`,
  /** A sentence that tells the tests' model to hang. */
  checkHang: `${SITE}/translate/check-hang`,
  /** Twenty sentences the model would correct: more than one batch, and more than a page is checked for. */
  checkLong: `${SITE}/translate/check-long`,
} as const;

/** The fixture site under its other name: another site. */
export const OTHER_SITE = SITE.replace('127.0.0.1', 'localhost');

/** Long enough for the slowest of the fixture's files, and for a translation of many batches. */
export const FETCH = { timeout: 30_000 };

/** A language file as the fixture site serves it: packed, and unpacked. */
interface PackInfo {
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly rawBytes: number;
  readonly rawSha256: string;
}

/** The sizes and the hashes of the fixture site's six language files, by id (`de-en.model`). */
export async function packInfo(): Promise<Readonly<Record<string, PackInfo>>> {
  return (await (await fetch(`${SITE}/packs/info`)).json()) as Record<string, PackInfo>;
}

/**
 * How a run of the fixture site serves the files: as they are, with one byte of each model changed (only the hash
 * tells), at 4 KiB a second, refused with a 406 to every request (`refused`), or refused with a 406 to every request
 * that does not name itself `Oriel/<version>` alone, as Mozilla's server answers (`mozilla`).
 */
export type PackRun = 'whole' | 'wrong' | 'slow' | 'refused' | 'mozilla';

/** An id that keeps one test's requests for language files apart from every other's. */
export const newPackRun = (how: PackRun = 'whole'): string =>
  how === 'whole' ? newRun() : `${how}-${newRun()}`;

const KINDS = ['model', 'lex', 'vocab'] as const;

/**
 * Writes the tests' catalogue of languages into the profile, German and Japanese into English, each file pinned
 * to the fixture's bytes, packed and unpacked, and fetched from run `run`, or from the run `runs` names for its
 * language. Returns the environment that names it.
 */
export async function languageCatalogueFor(
  profile: string,
  run: string,
  runs: Readonly<Record<string, string>> = {},
): Promise<Record<string, string>> {
  const info = await packInfo();
  const pair = (from: string): PairSpec => ({
    from,
    to: 'en',
    parts: KINDS.map((kind): PinnedPart => {
      const id = `${from}-en.${kind}`;
      const pin = info[id];
      if (!pin) {
        throw new Error(`The fixture site has no language file ${id}.`);
      }
      return {
        kind,
        id,
        url: `${SITE}/packs/${runs[from] ?? run}/${id}.zst`,
        sizeBytes: pin.sizeBytes,
        sha256: pin.sha256,
        rawBytes: pin.rawBytes,
        rawSha256: pin.rawSha256,
      };
    }),
  });
  const file = path.join(profile, 'languages.json');
  writeFileSync(file, JSON.stringify([pair('de'), pair('ja')]));
  return { ORIEL_TRANSLATION_CATALOGUE: file };
}

/** A request the fixture site's pack routes got: the file's name, its `Range` and its `User-Agent`. */
export interface PackRequest {
  readonly path: string;
  readonly range: string | null;
  readonly userAgent: string | null;
}

/** The name language files are asked for under: Oriel's own, with its version, and nothing else. */
export const ORIEL_NAME = /^Oriel\/\S+$/;

/**
 * Whether a user agent names the browser as Chrome does, and names neither Oriel nor Electron: the name models and
 * picture readers are fetched under, and the name Mozilla's server refuses.
 */
export const asChrome = (userAgent: string | null): boolean =>
  userAgent !== null &&
  /^Mozilla\/5\.0 \(/.test(userAgent) &&
  /\bChrome\/\d/.test(userAgent) &&
  !/Oriel|Electron/i.test(userAgent);

/** What the site's pack routes were asked in run `run`, oldest first. */
export async function packRequests(run: string): Promise<PackRequest[]> {
  return (await (await fetch(`${SITE}/packs/${run}/requests`)).json()) as PackRequest[];
}

/** The names of the files run `run` was asked for, each once, in order of name. */
export const packsAskedFor = async (run: string): Promise<string[]> =>
  [...new Set((await packRequests(run)).map((each) => each.path))].sort();

/** Where the browser keeps language files in a test's profile (`ORIEL_USER_DATA_DIR` is `<profile>/data`). */
export const languagesFolder = (profile: string): string =>
  path.join(profile, 'data', 'oriel', 'translation');

/** The document `translation.json` of a test's profile as it is on disk, or `null` while there is none. */
export function translationDocumentOf(profile: string): string | null {
  const file = path.join(profile, 'data', 'oriel', 'translation.json');
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}

/** The packed language files on the disk, in order of name. */
export function packedFilesOf(profile: string): string[] {
  const folder = languagesFolder(profile);
  return existsSync(folder)
    ? readdirSync(folder)
        .filter((name) => name.endsWith('.zst'))
        .sort()
    : [];
}

// -------------------------------------------------------------------------------------------------------------
// What the main process holds.

/** A tab's translation as the main process holds it now: the active tab's when no id is given. */
export async function translationOf(ui: Page, tabId?: string): Promise<TabTranslation> {
  const { tabs, activeId } = await slice(ui, 'tabs');
  const tab = tabs.find((each) => each.id === (tabId ?? activeId));
  return tab?.translation ?? NO_TRANSLATION;
}

/** Where a tab's translation stands: the active tab's when no id is given. */
export const phaseOf = async (ui: Page, tabId?: string): Promise<TranslationPhase> =>
  (await translationOf(ui, tabId)).phase;

/** Waits until the active tab's translation is in `phase`. */
export async function untilPhase(
  ui: Page,
  phase: TranslationPhase,
  timeout = FETCH.timeout,
): Promise<void> {
  await expect.poll(() => phaseOf(ui), { timeout }).toBe(phase);
}

/** The languages and their files, as the main process says them to this window. */
export const languagesOf = (ui: Page): Promise<LanguagesState> => slice(ui, 'languages');

/** Where a language's files stand. `undefined`: this computer is not offered the language. */
export async function filesOf(ui: Page, from: string): Promise<LanguageFiles | undefined> {
  return (await languagesOf(ui)).pairs.find((pair) => pair.from === from)?.files;
}

/** Fetches a language's files, as Download in Settings does, and waits until they are on the computer. */
export async function download(ui: Page, from: string): Promise<void> {
  await invoke(ui, 'languages:download', { from });
  await expect.poll(() => filesOf(ui, from), FETCH).toEqual({ kind: 'ready' });
}

// -------------------------------------------------------------------------------------------------------------
// The window UI.

/** The toolbar's action, shown on a web page that Oriel can translate. */
export const translateAction = (ui: Page): Locator =>
  ui.getByRole('button', { name: 'Translate this page' });

/** The action's popup, wherever it was opened from. */
export const popupOf = (ui: Page): Locator =>
  ui.getByRole('dialog', { name: 'Translate this page' });

/** Opens the popup from the toolbar's action, unless it is open already, and returns it. */
export async function showPopup(ui: Page): Promise<Locator> {
  const popup = popupOf(ui);
  if (!(await popup.isVisible())) {
    await translateAction(ui).click();
  }
  await expect(popup).toBeVisible();
  return popup;
}

/** Closes the popup, as Escape does, if it is open. */
export async function closePopup(ui: Page): Promise<void> {
  const popup = popupOf(ui);
  if (await popup.isVisible()) {
    await ui.keyboard.press('Escape');
  }
  await expect(popup).toBeHidden();
}

/** Presses a button of the popup, opening it first when it is closed. */
export async function pressInPopup(ui: Page, name: string | RegExp): Promise<void> {
  const popup = await showPopup(ui);
  await popup.getByRole('button', { name, exact: typeof name === 'string' }).click();
}

/** Translates the active tab's page from the popup, whose language's files are on the computer, and waits. */
export async function translateFromPopup(ui: Page): Promise<void> {
  await pressInPopup(ui, 'Translate');
  await untilPhase(ui, 'translated');
}

/** The section Translation of Settings, opened in a tab of its own. */
export async function translationSettings(ui: Page): Promise<Locator> {
  await invoke(ui, 'tab:new', { url: 'oriel://settings/translation' });
  const section = ui.getByRole('group', { name: 'Translation', exact: true });
  await expect(section).toBeVisible();
  return section;
}

/** Opens `url` in a new tab, which is then the one on show, and returns its page. */
export async function openInNewTab(app: ElectronApplication, ui: Page, url: string): Promise<Page> {
  await invoke(ui, 'tab:new', { url });
  return pageByUrl(app, url);
}

/** A language's row in Settings' list of languages. */
export const languageRow = (section: Locator, name: string): Locator =>
  section.getByRole('list', { name: 'Languages' }).getByRole('listitem').filter({ hasText: name });

/** Opens a window of the kind `command` opens, from the window of `ui`, and returns its UI once its tabs show. */
async function openWindow(
  app: ElectronApplication,
  ui: Page,
  command: 'window.new' | 'window.newPrivate',
): Promise<Page> {
  const windowUis = (): Page[] => app.windows().filter((each) => UI.test(each.url()));
  const before = windowUis();
  await invoke(ui, 'command:run', { id: command });
  await expect.poll(() => windowUis().length).toBe(before.length + 1);
  const opened = windowUis().find((each) => !before.includes(each));
  if (!opened) {
    throw new Error('The window did not open.');
  }
  await opened.waitForSelector('ori-root [role="tab"]');
  return opened;
}

/** Opens a private window from the window of `ui`, and returns its UI once its tabs show. */
export const openPrivateWindow = (app: ElectronApplication, ui: Page): Promise<Page> =>
  openWindow(app, ui, 'window.newPrivate');

/** Opens another ordinary window from the window of `ui`, and returns its UI once its tabs show. */
export const openOtherWindow = (app: ElectronApplication, ui: Page): Promise<Page> =>
  openWindow(app, ui, 'window.new');

// -------------------------------------------------------------------------------------------------------------
// The page.

/** The whole document's markup as it stands. */
export const markupOf = (page: Page): Promise<string> =>
  page.evaluate(() => document.documentElement.outerHTML);

/** The language the document says it is in. */
export const langOf = (page: Page): Promise<string> =>
  page.evaluate(() => document.documentElement.lang);

/**
 * Keeps every element and text node of the page's body in the page's own script, which Oriel's script, in a world
 * of its own, cannot see. `nodesReplaced` then says whether they are still the same objects.
 */
export function keepNodes(page: Page): Promise<number> {
  return page.evaluate(() => {
    const nodes: Node[] = [];
    const walk = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    );
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      nodes.push(node);
    }
    (globalThis as unknown as { keptNodes: Node[] }).keptNodes = nodes;
    return nodes.length;
  });
}

/** How many of the nodes `keepNodes` kept are not the ones now in their place: 0 when every one is. */
export function nodesReplaced(page: Page): Promise<number> {
  return page.evaluate(() => {
    const kept = (globalThis as unknown as { keptNodes?: Node[] }).keptNodes ?? [];
    const now: Node[] = [];
    const walk = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    );
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      now.push(node);
    }
    const length = Math.max(kept.length, now.length);
    return Array.from({ length }, (_, at) => kept[at] === now[at]).filter((same) => !same).length;
  });
}

// -------------------------------------------------------------------------------------------------------------
// The engine view.

/**
 * The engine view's address. It belongs to no window. Playwright lists it among the app's windows all the same,
 * but the view lives a moment only when it fails, so the tests reach it from the main process, through its web
 * contents, and never as a Playwright page.
 */
export const ENGINE = /^oriel:\/\/engines\/engine\.html/;

/** The process id of the engine view, or `null` while none runs. */
export function enginePid(app: ElectronApplication): Promise<number | null> {
  return app.evaluate(
    ({ webContents }, pattern) =>
      webContents
        .getAllWebContents()
        .find((each) => !each.isDestroyed() && new RegExp(pattern).test(each.getURL()))
        ?.getOSProcessId() ?? null,
    ENGINE.source,
  );
}

/**
 * The process id of the engine view, once one runs. The service opens the view only after the run has begun:
 * the tab says `working` a moment before.
 */
export async function runningEngine(app: ElectronApplication): Promise<number> {
  await expect
    .poll(() => enginePid(app), { ...FETCH, message: 'an engine view runs' })
    .not.toBeNull();
  return (await enginePid(app)) ?? 0;
}

/** Ends the engine view's process from the main process, as a crash would: at once, with nothing said. */
export async function endEngine(app: ElectronApplication): Promise<void> {
  const pid = await runningEngine(app);
  await app.evaluate((_electron, id) => {
    process.kill(id, 'SIGKILL');
  }, pid);
}

/** What the watcher's script writes before each state, in the engine page's console. */
const STATE_NOTE = 'oriel-e2e-engine-state:';

/**
 * Run in the engine's page once its document is there: writes each value the root's `data-state` takes, the
 * one it has now included, to the page's console. Main hears each line as the page writes it, so a view that
 * is gone a moment later has said its states all the same.
 */
const SAY_STATES = `(() => {
  const root = document.documentElement;
  const say = (state) => {
    if (state) console.log(${JSON.stringify(STATE_NOTE)} + state);
  };
  new MutationObserver((records) => {
    for (const record of records) say(record.oldValue);
    say(root.getAttribute('data-state'));
  }).observe(root, { attributes: true, attributeFilter: ['data-state'], attributeOldValue: true });
  say(root.getAttribute('data-state'));
})()`;

interface Watched {
  orielEngineStates?: string[];
}

/**
 * Watches the `data-state` (`starting`, then `ready` or `failed`) of every engine view that opens from now on,
 * and returns a look at every state they have taken. Main keeps the list, so it is there when the views have
 * gone. Call it before the action that opens the view.
 */
export async function watchEngine(
  app: ElectronApplication,
): Promise<() => Promise<readonly string[]>> {
  await app.evaluate(
    ({ app: electronApp }, [pattern, note, code]) => {
      const seen: string[] = [];
      (globalThis as Watched).orielEngineStates = seen;
      electronApp.on('web-contents-created', (_event, contents) => {
        // Only an engine page is given the script, so only an engine page writes such a line.
        contents.on('console-message', ({ message }) => {
          const state = message.startsWith(note) ? message.slice(note.length) : '';
          if (state !== '' && !seen.includes(state)) {
            seen.push(state);
          }
        });
        contents.on('dom-ready', () => {
          if (new RegExp(pattern).test(contents.getURL())) {
            void contents.executeJavaScript(code).catch(() => undefined);
          }
        });
      });
    },
    [ENGINE.source, STATE_NOTE, SAY_STATES] as const,
  );
  return () => app.evaluate(() => [...((globalThis as Watched).orielEngineStates ?? [])]);
}

/** The id of the engine view's web contents, or `null` while none runs. */
export function engineContentsId(app: ElectronApplication): Promise<number | null> {
  return app.evaluate(
    ({ webContents }, pattern) =>
      webContents
        .getAllWebContents()
        .find((each) => !each.isDestroyed() && new RegExp(pattern).test(each.getURL()))?.id ?? null,
    ENGINE.source,
  );
}

/** Runs `code` in the engine view's page, from main, and answers what it gives. */
export function inEngine(app: ElectronApplication, code: string): Promise<unknown> {
  return app.evaluate(
    async ({ webContents }, [pattern, script]) => {
      const engine = webContents
        .getAllWebContents()
        .find((each) => !each.isDestroyed() && new RegExp(pattern).test(each.getURL()));
      if (!engine) {
        throw new Error('No engine view runs.');
      }
      return (await engine.executeJavaScript(script)) as unknown;
    },
    [ENGINE.source, code] as const,
  );
}

/** The engine view's web preferences, as main reports them. */
export interface EnginePreferences {
  readonly sandbox: unknown;
  readonly contextIsolation: unknown;
  readonly nodeIntegration: unknown;
}

/**
 * The web preferences main holds for the engine view's web contents (Electron's `getLastWebPreferences`, which
 * its types leave out), or `null` while no view runs.
 */
export function enginePreferences(app: ElectronApplication): Promise<EnginePreferences | null> {
  return app.evaluate(({ webContents }, pattern) => {
    const engine = webContents
      .getAllWebContents()
      .find((each) => !each.isDestroyed() && new RegExp(pattern).test(each.getURL()));
    if (!engine) {
      return null;
    }
    const read = (engine as unknown as { getLastWebPreferences?: () => Record<string, unknown> })
      .getLastWebPreferences;
    if (typeof read !== 'function') {
      throw new Error('This Electron reports no web preferences.');
    }
    const all = read.call(engine);
    return {
      sandbox: all['sandbox'],
      contextIsolation: all['contextIsolation'],
      nodeIntegration: all['nodeIntegration'],
    };
  }, ENGINE.source);
}

/**
 * Has V8 in the main process collect all its garbage at once, as it does by itself after a large allocation.
 * An unpackaged Oriel's main process is a CommonJS module, so its `require` is there; the flag that exposes
 * `gc` is set at run time, and the app needs no switch of its own.
 */
export async function collectGarbage(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => {
    const main = process.mainModule;
    if (!main) {
      throw new Error('The main process has no CommonJS module to require from.');
    }
    const v8 = main.require('v8') as typeof import('node:v8');
    const vm = main.require('vm') as typeof import('node:vm');
    v8.setFlagsFromString('--expose-gc');
    (vm.runInNewContext('gc') as () => void)();
  });
}
