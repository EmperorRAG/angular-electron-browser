import type { ElectronApplication, Locator, Page } from '@playwright/test';
import {
  NO_PICTURES,
  type PictureReader,
  type PicturesPhase,
  type TabPictures,
} from '@oriel/contract';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ReaderPart, ReaderSpec } from '../../electron/main/translation/pictures/types';
import { load } from './ai';
import { expect, invoke, SITE, slice } from './app';
import { newRun } from './model';
import { download, FETCH, pressInPopup } from './translation';

/**
 * Picture translation as the tests drive it. The fixture site draws its own pictures (`/pictures/`), white with
 * rectangles of the colours that the reader that answers by rule reads (`electron/engines/reader-scripted.ts`):
 * red `こんにちは`, green `世界`, blue `猫`, yellow `<b>猫</b>`, cyan `猫` after 1.5 seconds, magenta a read that
 * fails. The tests' engine makes those "hello", "world" and "cat". The reader's files are the fixture site's small
 * ones (`/readers/`), no model, pinned in a catalogue that an unpackaged Oriel reads from the file
 * ORIEL_PICTURE_CATALOGUE names, beside the languages' (`languageCatalogueFor`).
 */

/** The fixture site's pages of pictures (`tools/fixture-server.mjs`, PICTURE_PAGES). */
export type PicturePage =
  | 'own'
  | 'cross'
  | 'cookie'
  | 'canvas'
  | 'strict'
  | 'markup'
  | 'slow'
  | 'crash'
  | 'many'
  | 'empty'
  | 'layout'
  | 'guarded'
  | 'shared'
  | 'crowded';

/**
 * A page of pictures, whose pictures carry `run` in their addresses so that the site notes their requests under
 * it. `site`: the fixture site under one of its two names.
 */
export const picturesPage = (name: PicturePage, run: string, site = SITE): string =>
  `${site}/pictures/${name}?run=${run}`;

/** One rectangle of key colour in a drawing, in the drawing's pixels. */
export interface Region {
  readonly colour: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** A picture the fixture site draws: its own size, and its rectangles. */
export interface Drawing {
  readonly width: number;
  readonly height: number;
  readonly regions: readonly Region[];
}

/** One of the fixture site's drawings, by name (`three`, `green`, …). */
export async function drawingOf(name: string): Promise<Drawing> {
  const all = (await (await fetch(`${SITE}/pictures/info`)).json()) as Record<string, Drawing>;
  const found = all[name];
  if (!found) {
    throw new Error(`The fixture site draws no ${name}.`);
  }
  return found;
}

/** A request for a picture that the fixture site noted: each header `null` when the request had none. */
export interface PictureRequest {
  /** `three.png`. */
  readonly name: string;
  readonly host: string | null;
  readonly cookie: string | null;
  readonly referer: string | null;
  readonly accept: string | null;
  readonly acceptEncoding: string | null;
  readonly userAgent: string | null;
  /** `Sec-Fetch-Site`, `Sec-Fetch-Mode` and `Sec-Fetch-Dest`: Chromium's, and main's own fetch sends them too. */
  readonly fetchSite: string | null;
  readonly fetchMode: string | null;
  readonly fetchDest: string | null;
}

/** The requests for pictures of run `run`, oldest first. */
export async function pictureRequests(run: string): Promise<PictureRequest[]> {
  return (await (await fetch(`${SITE}/pictures/requests?run=${run}`)).json()) as PictureRequest[];
}

/**
 * Whether a request for a picture came from main's own fetch, which is not Chromium's: it takes the bytes as they
 * are (`Accept-Encoding: identity`, where Chromium offers its compressions) and carries no cookie.
 */
export const byMain = (request: PictureRequest): boolean =>
  request.acceptEncoding === 'identity' && request.cookie === null;

// -------------------------------------------------------------------------------------------------------------
// The reader's files.

/** A file of the fixture's reader: its name on the disk, its size and its hash. */
interface ReaderFileInfo {
  readonly file: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

/** The fixture site's four files of the reader for Japanese, by id (`ja.detector`). */
export async function readerInfo(): Promise<Readonly<Record<string, ReaderFileInfo>>> {
  return (await (await fetch(`${SITE}/readers/info`)).json()) as Record<string, ReaderFileInfo>;
}

/**
 * How a run of the fixture site serves the reader's files: as they are, with one byte of the detector changed (only
 * the hash tells), at 4 KiB a second, or refused with a 406 to every request (`refused`).
 */
export type ReaderRun = 'whole' | 'wrong' | 'slow' | 'refused';

/** An id that keeps one test's requests for the reader's files apart from every other's. */
export const newReaderRun = (how: ReaderRun = 'whole'): string =>
  how === 'whole' ? newRun() : `${how}-${newRun()}`;

const PARTS = ['detector', 'encoder', 'decoder', 'vocab'] as const;

/**
 * Writes the tests' catalogue of picture readers into the profile: Japanese, each of its four files pinned to the
 * fixture's bytes and fetched from run `run`. Returns the environment that names it.
 */
export async function readerCatalogueFor(
  profile: string,
  run: string,
): Promise<Record<string, string>> {
  const info = await readerInfo();
  const reader: ReaderSpec = {
    from: 'ja',
    parts: PARTS.map((kind): ReaderPart => {
      const id = `ja.${kind}`;
      const pin = info[id];
      if (!pin) {
        throw new Error(`The fixture site has no reader's file ${id}.`);
      }
      return {
        kind,
        id,
        file: pin.file,
        url: `${SITE}/readers/${run}/${pin.file}`,
        sizeBytes: pin.sizeBytes,
        sha256: pin.sha256,
      };
    }),
  };
  const file = path.join(profile, 'readers.json');
  writeFileSync(file, JSON.stringify([reader]));
  return { ORIEL_PICTURE_CATALOGUE: file };
}

/** A request the fixture site's reader routes got: the file's name, its `Range` and its `User-Agent`. */
export interface ReaderRequest {
  readonly path: string;
  readonly range: string | null;
  readonly userAgent: string | null;
}

/** What the site's reader routes were asked in run `run`, oldest first. */
export async function readerRequests(run: string): Promise<ReaderRequest[]> {
  return (await (await fetch(`${SITE}/readers/${run}/requests`)).json()) as ReaderRequest[];
}

/** The names of the files run `run` was asked for, each once, in order of name. */
export const readerFilesAskedFor = async (run: string): Promise<string[]> =>
  [...new Set((await readerRequests(run)).map((each) => each.path))].sort();

/** Where the browser keeps the readers' files in a test's profile (`ORIEL_USER_DATA_DIR` is `<profile>/data`). */
export const picturesFolder = (profile: string): string =>
  path.join(profile, 'data', 'oriel', 'pictures');

/** The document `pictures.json` of a test's profile as it is on disk, or `null` while there is none. */
export function picturesDocumentOf(profile: string): string | null {
  const file = path.join(profile, 'data', 'oriel', 'pictures.json');
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}

/** The readers' whole files on the disk, in order of name: not what is still on its way (`.part`). */
export function readerFilesOf(profile: string): string[] {
  const folder = picturesFolder(profile);
  return existsSync(folder)
    ? readdirSync(folder)
        .filter((name) => !name.endsWith('.part') && name !== '.DS_Store')
        .sort()
    : [];
}

// -------------------------------------------------------------------------------------------------------------
// What the main process holds.

/** A tab's pictures as the main process holds them now: the active tab's when no id is given. */
export async function picturesOf(ui: Page, tabId?: string): Promise<TabPictures> {
  const { tabs, activeId } = await slice(ui, 'tabs');
  const tab = tabs.find((each) => each.id === (tabId ?? activeId));
  return tab?.pictures ?? NO_PICTURES;
}

/** Waits until the active tab's pictures are in `phase`. */
export async function untilPictures(
  ui: Page,
  phase: PicturesPhase,
  timeout = FETCH.timeout,
): Promise<void> {
  await expect.poll(async () => (await picturesOf(ui)).phase, { timeout }).toBe(phase);
}

/** The reader for a language as the main process says it to this window. `undefined`: none is offered. */
export async function readerOf(ui: Page, from = 'ja'): Promise<PictureReader | undefined> {
  return (await slice(ui, 'languages')).readers.find((reader) => reader.from === from);
}

/** Fetches a reader's files, as Download in Settings does, and waits until they are on the computer. */
export async function downloadReader(ui: Page, from = 'ja'): Promise<void> {
  await invoke(ui, 'readers:download', { from });
  await expect
    .poll(async () => (await readerOf(ui, from))?.files, FETCH)
    .toEqual({ kind: 'ready' });
}

/** Puts the reader for Japanese and the language's own files on the computer. */
export async function downloadJapanese(ui: Page): Promise<void> {
  await downloadReader(ui, 'ja');
  await download(ui, 'ja');
}

// -------------------------------------------------------------------------------------------------------------
// The window UI.

/** The popup's button that reads the pictures, when the reader and the language are here. */
export const TRANSLATE_PICTURES = 'Translate pictures from Japanese';

/** The popup's button that fetches the reader first, where the language's files are here. */
export const DOWNLOAD_READER =
  /^Download the picture reader for Japanese \(.+\) and translate pictures$/;

/** The popup's button that fetches the language's files first, where the reader is here. */
export const DOWNLOAD_LANGUAGE = /^Download Japanese \(.+\) and translate pictures$/;

/** The popup's button that fetches the language's files and then the reader's, where neither is here. */
export const DOWNLOAD_BOTH =
  /^Download Japanese and its picture reader \(.+\) and translate pictures$/;

/** Presses "Translate pictures from Japanese" in the popup, and waits until the run is done. */
export async function translatePictures(ui: Page): Promise<void> {
  await pressInPopup(ui, TRANSLATE_PICTURES);
  await untilPictures(ui, 'done');
}

/** Settings' list of picture readers, in the section Translation. */
export const readersList = (section: Locator): Locator =>
  section.getByRole('list', { name: 'Text in pictures' });

/** A reader's row in Settings' list of picture readers. */
export const readerRow = (section: Locator, name: string): Locator =>
  readersList(section).getByRole('listitem').filter({ hasText: name });

// -------------------------------------------------------------------------------------------------------------
// The page.

/** Loads a page of pictures in the tab on show, and returns it once its pictures have loaded. */
export async function loadPictures(app: ElectronApplication, ui: Page, url: string): Promise<Page> {
  const page = await load(app, ui, url);
  await page.waitForLoadState('load');
  return page;
}

/** The overlays Oriel put into a page, each a host with an open shadow root. */
export const overlayHosts = (page: Page): Locator => page.locator('[data-oriel-pictures]');

/** The overlays' groups, as assistive technology finds them. */
export const overlayGroups = (page: Page): Locator =>
  page.getByRole('group', { name: 'Translated text of this picture' });

/** One overlay, as the page holds it. */
export interface Overlay {
  /** The id of the element the overlay comes right after: its picture, or the picture's `<picture>`. */
  readonly after: string;
  /** The language its group says its text is in. */
  readonly lang: string | null;
  /** Its lines' texts, in their order. */
  readonly lines: readonly string[];
}

/** Every overlay of the page, in the document's order. */
export function overlaysOf(page: Page): Promise<Overlay[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-oriel-pictures]')].map((host) => {
      const root = host.shadowRoot;
      const lang = root?.querySelector('[lang]')?.getAttribute('lang') ?? null;
      return {
        after: host.previousElementSibling?.id ?? '',
        lang,
        lines: [...(root?.querySelectorAll('p') ?? [])].map((line) => line.textContent ?? ''),
      };
    }),
  );
}

/** The texts of every overlay of the page, overlay by overlay. */
export const overlayTexts = async (page: Page): Promise<string[][]> =>
  (await overlaysOf(page)).map((overlay) => [...overlay.lines]);

/** A box on the page, in CSS pixels of the viewport. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Where the element `selector` is on the page, and where each line of the overlay right after it is. */
export function placesOf(
  page: Page,
  selector: string,
): Promise<{ picture: Box; host: Box | null; lines: Box[] }> {
  return page.evaluate((target) => {
    const box = (element: Element): Box => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    const picture = document.querySelector(target);
    if (!picture) {
      throw new Error(`The page has no ${target}.`);
    }
    const host = picture.nextElementSibling?.matches('[data-oriel-pictures]')
      ? picture.nextElementSibling
      : null;
    return {
      picture: box(picture),
      host: host ? box(host) : null,
      lines: [...(host?.shadowRoot?.querySelectorAll('p') ?? [])].map(box),
    };
  }, selector);
}

/** Where the element `selector` is on the page. */
export function boxOf(page: Page, selector: string): Promise<Box> {
  return page.evaluate((target) => {
    const element = document.querySelector(target);
    if (!element) {
      throw new Error(`The page has no ${target}.`);
    }
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  }, selector);
}

/** Whether `inner` lies inside `outer`, give or take half a pixel of rounding. */
export const inside = (inner: Box, outer: Box): boolean =>
  inner.x >= outer.x - 0.5 &&
  inner.y >= outer.y - 0.5 &&
  inner.x + inner.width <= outer.x + outer.width + 0.5 &&
  inner.y + inner.height <= outer.y + outer.height + 0.5;

/** Whether two boxes share some of their area. */
export const overlap = (one: Box, other: Box): boolean =>
  one.x < other.x + other.width &&
  other.x < one.x + one.width &&
  one.y < other.y + other.height &&
  other.y < one.y + one.height;

/** A region of a drawing as it lies on the page, for a picture shown at `shown` (the picture's box). */
export const regionOnPage = (region: Region, drawing: Drawing, shown: Box): Box => ({
  x: shown.x + (region.x * shown.width) / drawing.width,
  y: shown.y + (region.y * shown.height) / drawing.height,
  width: (region.w * shown.width) / drawing.width,
  height: (region.h * shown.height) / drawing.height,
});

// -------------------------------------------------------------------------------------------------------------
// The reader view.

/**
 * The reader view's address. It belongs to no window. The tests reach it from the main process, through its web
 * contents, and never as a Playwright page, as they reach the engine view.
 */
export const READER_VIEW = /^oriel:\/\/reader\/reader\.html/;
export const READER_PAGE = 'oriel://reader/reader.html';

/** The process id of the reader view, or `null` while none runs. */
export function readerPid(app: ElectronApplication): Promise<number | null> {
  return app.evaluate(
    ({ webContents }, pattern) =>
      webContents
        .getAllWebContents()
        .find((each) => !each.isDestroyed() && new RegExp(pattern).test(each.getURL()))
        ?.getOSProcessId() ?? null,
    READER_VIEW.source,
  );
}

/** The process id of the reader view, once one runs. */
export async function runningReader(app: ElectronApplication): Promise<number> {
  await expect
    .poll(() => readerPid(app), { ...FETCH, message: 'a reader view runs' })
    .not.toBeNull();
  return (await readerPid(app)) ?? 0;
}

/** Ends the reader view's process from the main process, as a crash would: at once, with nothing said. */
export async function endReader(app: ElectronApplication): Promise<void> {
  const pid = await runningReader(app);
  await app.evaluate((_electron, id) => {
    process.kill(id, 'SIGKILL');
  }, pid);
}

/** How many of the app's web contents are at an address that `pattern` matches: a view, a tab, anything. */
export function contentsAt(app: ElectronApplication, pattern: RegExp): Promise<number> {
  return app.evaluate(
    ({ webContents }, source) =>
      webContents
        .getAllWebContents()
        .filter((each) => !each.isDestroyed() && new RegExp(source).test(each.getURL())).length,
    pattern.source,
  );
}

/** What the watcher's script writes before each state, in the reader page's console. */
const STATE_NOTE = 'oriel-e2e-reader-state:';

/** Run in the reader's page once its document is there: as `watchEngine`'s script, for the reader. */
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
  orielReaderStates?: string[];
}

/**
 * Watches the `data-state` (`starting`, then `ready` or `failed`) of every reader view that opens from now on, and
 * returns a look at every state they have taken. Main keeps the list, so it is there when the views have gone.
 * Call it before the action that opens the view.
 */
export async function watchReader(
  app: ElectronApplication,
): Promise<() => Promise<readonly string[]>> {
  await app.evaluate(
    ({ app: electronApp }, [pattern, note, code]) => {
      const seen: string[] = [];
      (globalThis as Watched).orielReaderStates = seen;
      electronApp.on('web-contents-created', (_event, contents) => {
        // Only a reader page is given the script, so only a reader page writes such a line.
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
    [READER_VIEW.source, STATE_NOTE, SAY_STATES] as const,
  );
  return () => app.evaluate(() => [...((globalThis as Watched).orielReaderStates ?? [])]);
}

/** The id of the reader view's web contents, or `null` while none runs. */
export function readerContentsId(app: ElectronApplication): Promise<number | null> {
  return app.evaluate(
    ({ webContents }, pattern) =>
      webContents
        .getAllWebContents()
        .find((each) => !each.isDestroyed() && new RegExp(pattern).test(each.getURL()))?.id ?? null,
    READER_VIEW.source,
  );
}

/** Runs `code` in the reader view's page, from main, and answers what it gives. */
export function inReader(app: ElectronApplication, code: string): Promise<unknown> {
  return app.evaluate(
    async ({ webContents }, [pattern, script]) => {
      const reader = webContents
        .getAllWebContents()
        .find((each) => !each.isDestroyed() && new RegExp(pattern).test(each.getURL()));
      if (!reader) {
        throw new Error('No reader view runs.');
      }
      return (await reader.executeJavaScript(script)) as unknown;
    },
    [READER_VIEW.source, code] as const,
  );
}

/** The reader view's web preferences, as main reports them. */
export interface ReaderPreferences {
  readonly sandbox: unknown;
  readonly contextIsolation: unknown;
  readonly nodeIntegration: unknown;
}

/** The web preferences main holds for the reader view's web contents, or `null` while no view runs. */
export function readerPreferences(app: ElectronApplication): Promise<ReaderPreferences | null> {
  return app.evaluate(({ webContents }, pattern) => {
    const reader = webContents
      .getAllWebContents()
      .find((each) => !each.isDestroyed() && new RegExp(pattern).test(each.getURL()));
    if (!reader) {
      return null;
    }
    const read = (reader as unknown as { getLastWebPreferences?: () => Record<string, unknown> })
      .getLastWebPreferences;
    if (typeof read !== 'function') {
      throw new Error('This Electron reports no web preferences.');
    }
    const all = read.call(reader);
    return {
      sandbox: all['sandbox'],
      contextIsolation: all['contextIsolation'],
      nodeIntegration: all['nodeIntegration'],
    };
  }, READER_VIEW.source);
}

/** How the reader view's session stands beside the engine view's, as main sees both. */
export interface SessionsApart {
  /** The two views have sessions of their own. */
  readonly apart: boolean;
  /** The reader's session is neither the browsing one of the tabs nor the default one. */
  readonly ownSession: boolean;
  /** The reader's session keeps nothing on disk. */
  readonly inMemory: boolean;
  /** The two views run in processes of their own. */
  readonly ownProcess: boolean;
}

/**
 * Compares the reader view with the engine view (`engine`, the engine view's address) and with the tab whose web
 * contents is at `tab`. Both views must run.
 */
export function sessionsApart(
  app: ElectronApplication,
  engine: RegExp,
  tab: string,
): Promise<SessionsApart> {
  return app.evaluate(
    ({ session, webContents }, [readerPattern, enginePattern, tabUrl]) => {
      const all = webContents.getAllWebContents().filter((each) => !each.isDestroyed());
      const reader = all.find((each) => new RegExp(readerPattern).test(each.getURL()));
      const engineView = all.find((each) => new RegExp(enginePattern).test(each.getURL()));
      const page = all.find((each) => each.getURL() === tabUrl);
      if (!reader || !engineView || !page) {
        throw new Error('The reader view, the engine view and the tab must all be there.');
      }
      return {
        apart: reader.session !== engineView.session,
        ownSession: reader.session !== page.session && reader.session !== session.defaultSession,
        inMemory: !reader.session.isPersistent(),
        ownProcess: reader.getOSProcessId() !== engineView.getOSProcessId(),
      };
    },
    [READER_VIEW.source, engine.source, tab] as const,
  );
}

/** What a view's session answers for an address: its status, and its policy; or the error's name. */
export interface Served {
  readonly status: number | string;
  readonly policy: string | null;
}

/** Asks the session of the view at `view` for each address, from main, as the view's own page would load it. */
export function servedBy(
  app: ElectronApplication,
  view: RegExp,
  urls: readonly string[],
): Promise<Served[]> {
  return app.evaluate(
    async ({ webContents }, [pattern, addresses]) => {
      const contents = webContents
        .getAllWebContents()
        .find((each) => !each.isDestroyed() && new RegExp(pattern).test(each.getURL()));
      if (!contents) {
        throw new Error(`No view at ${pattern}.`);
      }
      const answers: Served[] = [];
      for (const address of addresses) {
        try {
          const answer = await contents.session.fetch(address);
          answers.push({
            status: answer.status,
            policy: answer.headers.get('content-security-policy'),
          });
        } catch (error) {
          answers.push({ status: error instanceof Error ? error.name : 'thrown', policy: null });
        }
      }
      return answers;
    },
    [view.source, [...urls]] as const,
  );
}
