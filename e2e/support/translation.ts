import type { ElectronApplication, Locator, Page } from '@playwright/test';
import {
  type LanguageFiles,
  type LanguagesState,
  NO_TRANSLATION,
  type TabTranslation,
  type TranslationPhase,
} from '@oriel/contract';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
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
 * tells), or at 4 KiB a second.
 */
export type PackRun = 'whole' | 'wrong' | 'slow';

/** An id that keeps one test's requests for language files apart from every other's. */
export const newPackRun = (how: PackRun = 'whole'): string =>
  how === 'whole' ? newRun() : `${how}-${newRun()}`;

const KINDS = ['model', 'lex', 'vocab'] as const;

/**
 * Writes the tests' catalogue of languages into the profile, German and Japanese into English, each file pinned
 * to the fixture's bytes, packed and unpacked, and fetched from run `run`. Returns the environment that names it.
 */
export async function languageCatalogueFor(
  profile: string,
  run: string,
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
        url: `${SITE}/packs/${run}/${id}.zst`,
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

/** A request the fixture site's pack routes got: the file's name, and its `Range`. */
export interface PackRequest {
  readonly path: string;
  readonly range: string | null;
}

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
  return (
    (tab as unknown as { readonly translation?: TabTranslation } | undefined)?.translation ??
    NO_TRANSLATION
  );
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
export async function languagesOf(ui: Page): Promise<LanguagesState> {
  const state = (await invoke(ui, 'state:get')) as unknown as {
    readonly languages?: { readonly value: LanguagesState };
  };
  return state.languages?.value ?? { pairs: [], canChange: false };
}

/** Where a language's files stand. `undefined`: this computer is not offered the language. */
export async function filesOf(ui: Page, from: string): Promise<LanguageFiles | undefined> {
  return (await languagesOf(ui)).pairs.find((pair) => pair.from === from)?.files;
}

/** The requests of page translation, and the two settings, as `contract/translation.ts` names them. */
interface TranslationRequests {
  readonly 'translation:translate': { readonly id: string; readonly from: string };
  readonly 'translation:show-original': { readonly id: string };
  readonly 'languages:download': { readonly from: string };
  readonly 'languages:cancel': { readonly from: string };
  readonly 'languages:remove': { readonly from: string };
  readonly 'languages:always': { readonly from: string; readonly always: boolean };
  readonly 'settings:set': {
    readonly translationOffer?: boolean;
    readonly translationCheck?: boolean;
    readonly onDeviceAi?: boolean;
  };
}

/** Asks the main process over the window UI's own bridge, as `invoke` does, for the requests of translation. */
export function request<K extends keyof TranslationRequests>(
  ui: Page,
  channel: K,
  arg: TranslationRequests[K],
): Promise<unknown> {
  return ui.evaluate(
    ([name, value]) => {
      const bridge = (
        globalThis as unknown as {
          oriel: { invoke(channel: string, arg: unknown): Promise<unknown> };
        }
      ).oriel;
      return bridge.invoke(name, value);
    },
    [channel, arg] as const,
  );
}

/** Fetches a language's files, as Download in Settings does, and waits until they are on the computer. */
export async function download(ui: Page, from: string): Promise<void> {
  await request(ui, 'languages:download', { from });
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

/** Opens a private window and returns its window UI, once it has rendered. */
export async function openPrivateWindow(app: ElectronApplication, ui: Page): Promise<Page> {
  await invoke(ui, 'command:run', { id: 'window.newPrivate' });
  const windowUis = (): Page[] => app.windows().filter((each) => UI.test(each.url()));
  await expect.poll(() => windowUis().length).toBe(2);
  const privateUi = windowUis().find((each) => each !== ui);
  if (!privateUi) {
    throw new Error('The private window did not open.');
  }
  await privateUi.waitForSelector('ori-root [role="tab"]');
  return privateUi;
}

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
 * The engine view's address. It belongs to no window, and whether Playwright lists such a page is not known: so
 * the tests reach it from the main process, through its web contents, and never as a Playwright page.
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

/** Ends the engine view's process from the main process, as a crash would: at once, with nothing said. */
export async function endEngine(app: ElectronApplication): Promise<void> {
  const pid = await enginePid(app);
  expect(pid, 'the engine view runs').not.toBeNull();
  await app.evaluate((_electron, id) => {
    process.kill(id, 'SIGKILL');
  }, pid ?? 0);
}

/**
 * Run in the engine's page: notes each `data-state` the page takes from now on in a list of the page's own, and
 * answers what the list holds.
 */
const NOTE_STATES = `(() => {
  const seen = (globalThis.orielSeenStates ??= []);
  const look = () => {
    const state = document.querySelector('[data-state]')?.getAttribute('data-state');
    if (state && !seen.includes(state)) seen.push(state);
  };
  if (!globalThis.orielWatching) {
    globalThis.orielWatching = true;
    new MutationObserver(look).observe(document.documentElement, {
      attributes: true, attributeFilter: ['data-state'], subtree: true,
    });
  }
  look();
  return [...seen];
})()`;

/** What the engine view's page has said of itself so far, asked from the main process. `null`: no view runs. */
function engineStates(app: ElectronApplication): Promise<readonly string[] | null> {
  return app
    .evaluate(
      async ({ webContents }, [pattern, code]) => {
        const engine = webContents
          .getAllWebContents()
          .find((each) => !each.isDestroyed() && new RegExp(pattern).test(each.getURL()));
        return engine ? ((await engine.executeJavaScript(code)) as string[]) : null;
      },
      [ENGINE.source, NOTE_STATES] as const,
    )
    .catch(() => null);
}

/**
 * Watches the engine view's `data-state` (`starting`, then `ready` or `failed`) from the moment the view runs, and
 * returns a look at every state it has taken. What it said is kept here as well, so it is still there when the
 * view has gone.
 */
export async function watchEngine(
  app: ElectronApplication,
): Promise<() => Promise<readonly string[]>> {
  const seen = new Set<string>();
  const note = (states: readonly string[] | null): boolean => {
    states?.forEach((state) => seen.add(state));
    return states !== null;
  };
  await expect.poll(async () => note(await engineStates(app)), FETCH).toBe(true);
  let watching = true;
  const watch = (async (): Promise<void> => {
    while (watching) {
      note(await engineStates(app));
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  })();
  return async () => {
    watching = false;
    await watch;
    note(await engineStates(app));
    return [...seen];
  };
}
