import type { Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { load } from '../support/ai';
import {
  chooseMenuItem,
  expect,
  invoke,
  launchApp,
  SITE,
  slice,
  test as base,
} from '../support/app';
import { runApp } from '../support/model';
import {
  asChrome,
  closePopup,
  collectGarbage,
  download,
  engineContentsId,
  enginePreferences,
  endEngine,
  FETCH,
  filesOf,
  inEngine,
  keepNodes,
  langOf,
  languageCatalogueFor,
  languageRow,
  languagesFolder,
  languagesOf,
  markupOf,
  newPackRun,
  nodesReplaced,
  openInNewTab,
  openOtherWindow,
  openPrivateWindow,
  ORIEL_NAME,
  OTHER_SITE,
  packedFilesOf,
  packInfo,
  packRequests,
  packsAskedFor,
  type PackRun,
  phaseOf,
  popupOf,
  pressInPopup,
  runningEngine,
  showPopup,
  translateAction,
  translateFromPopup,
  TRANSLATE,
  translationOf,
  translationDocumentOf,
  translationSettings,
  untilPhase,
  watchEngine,
} from '../support/translation';

/**
 * Page translation as a person meets it: the toolbar's action and its popup, the menus, Settings, and the page's
 * own text, which Oriel's script rewrites where it stands. The engine is the one that answers by rule
 * (ORIEL_TRANSLATION_ENGINE=scripted, which only an unpackaged Oriel takes), so what each fixture page says once
 * translated is known word for word; the language files are the fixture site's small ones, pinned like Mozilla's
 * and fetched only when the person asks. The last test runs the real engine.
 */

const test = base.extend<{
  /** How the fixture site serves this test's language files. */
  packs: PackRun;
  /** `real`: the engine that ships, without ORIEL_TRANSLATION_ENGINE. */
  engine: 'scripted' | 'real';
  /** The run of the fixture site this test's language files are fetched in. */
  run: string;
}>({
  packs: ['whole', { option: true }],
  engine: ['scripted', { option: true }],
  run: async ({ packs }, use) => {
    await use(newPackRun(packs));
  },
  app: async ({ profile, run, engine }, use) => {
    const app = await launchApp(profile, {
      ...(await languageCatalogueFor(profile, run)),
      ...(engine === 'scripted' ? { ORIEL_TRANSLATION_ENGINE: 'scripted' } : {}),
    });
    await use(app);
    await app.close();
  },
});

/** The German page once translated, block by block. */
const GERMAN_TRANSLATED = {
  h1: 'hello world',
  '#plain': 'the house is small.',
  '#sentence': 'today is the house small and the is a dog.',
  '#link': 'house',
};

/** The German page as it is: the blocks above, and every block that translation leaves alone. */
const GERMAN_AS_IT_IS = {
  h1: 'Hallo Welt',
  '#plain': 'Das Haus ist klein.',
  '#sentence': 'Heute ist das Haus klein und das ist ein Hund.',
  '#link': 'Haus',
};
const LEFT_ALONE = {
  '#editable': 'Das ist ein Hund.',
  '#code': 'Hallo Welt',
  '#kept': 'Das ist eine Katze.',
  '#marked': 'Das ist ein Haus.',
  '#hidden': 'Das ist ein Hund.',
  '#invisible': 'Das ist ein Haus.',
};

/** What each selector's element of `page` says, as text. */
async function textsOf(
  page: Page,
  selectors: Readonly<Record<string, string>>,
): Promise<Record<string, string>> {
  const texts: Record<string, string> = {};
  for (const selector of Object.keys(selectors)) {
    texts[selector] = (await page.locator(selector).textContent()) ?? '';
  }
  return texts;
}

const sha256Of = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex');

/** How long a refusal may take to be said, from the press: one request a file, and no waiting between. */
const REFUSED_WITHIN_MS = 5_000;

test.describe('page translation', () => {
  test('a German page is offered, and an English one and one of an unknown language are not', async ({
    app,
    ui,
    run,
  }) => {
    await load(app, ui, TRANSLATE.german);
    await expect(translateAction(ui)).toBeVisible();
    await expect.poll(() => translationOf(ui)).toMatchObject({ phase: 'offered', from: 'de' });
    const popup = await showPopup(ui);
    await expect(popup).toContainText('This page is in German.');
    await expect(
      popup.getByRole('button', { name: /^Download German \(.+\) and translate$/ }),
    ).toBeVisible();
    await expect(
      popup.getByRole('checkbox', { name: 'Always translate German' }),
    ).not.toBeChecked();
    await closePopup(ui);
    // Looking at a page's language fetches nothing.
    expect(await packRequests(run)).toEqual([]);

    await load(app, ui, TRANSLATE.english);
    await expect.poll(() => phaseOf(ui)).toBe('none');
    await expect(translateAction(ui)).toHaveCount(0);

    // German, but nothing says so, and a guess is not made.
    await load(app, ui, TRANSLATE.undeclared);
    await expect.poll(() => phaseOf(ui)).toBe('none');
    await expect(translateAction(ui)).toHaveCount(0);

    // Japanese is told by its kana, without a word from the page.
    await load(app, ui, TRANSLATE.japanese);
    await expect.poll(() => translationOf(ui)).toMatchObject({ phase: 'offered', from: 'ja' });
    await expect(await showPopup(ui)).toContainText('This page is in Japanese.');
    expect(await packRequests(run)).toEqual([]);
  });

  test('"Download German and translate" fetches the pinned files, then writes the text where it stands', async ({
    app,
    ui,
    profile,
    run,
  }) => {
    const page = await load(app, ui, TRANSLATE.german);
    await expect.poll(() => phaseOf(ui)).toBe('offered');
    expect(await keepNodes(page)).toBeGreaterThan(10);

    await pressInPopup(ui, /^Download German \(.+\) and translate$/);
    await untilPhase(ui, 'translated');
    expect(await textsOf(page, GERMAN_TRANSLATED)).toEqual(GERMAN_TRANSLATED);
    // Text is written into the nodes it was read from: every element, the link too, and every text node is the
    // object it was. The page says that it is in English now.
    expect(await nodesReplaced(page)).toBe(0);
    expect(await langOf(page)).toBe('en');
    const popup = await showPopup(ui);
    await expect(popup).toContainText('Translated from German.');
    await expect(popup.getByRole('button', { name: 'Show original' })).toBeVisible();
    await expect(popup.getByRole('checkbox', { name: 'Always translate German' })).toBeVisible();

    // The three files of German, each once, and nothing of Japanese.
    expect(await packsAskedFor(run)).toEqual([
      'de-en.lex.zst',
      'de-en.model.zst',
      'de-en.vocab.zst',
    ]);
    // Asked for under Oriel's own name and version, and nothing else: no other browser's name.
    for (const request of await packRequests(run)) {
      expect(request.userAgent, request.path).toMatch(ORIEL_NAME);
    }
    expect(await filesOf(ui, 'de')).toEqual({ kind: 'ready' });
    expect(await filesOf(ui, 'ja')).toEqual({ kind: 'absent' });
    // Kept packed, as they were fetched, under their pins.
    const info = await packInfo();
    expect(packedFilesOf(profile)).toEqual(['de-en.lex.zst', 'de-en.model.zst', 'de-en.vocab.zst']);
    for (const name of packedFilesOf(profile)) {
      expect(sha256Of(path.join(languagesFolder(profile), name)), name).toBe(
        info[name.replace(/\.zst$/, '')]?.sha256,
      );
    }
  });

  test('form fields, editable text, code and what a page marks as not to be translated are left as they are', async ({
    app,
    ui,
  }) => {
    await download(ui, 'de');
    const page = await load(app, ui, TRANSLATE.german);
    await translateFromPopup(ui);
    expect(await textsOf(page, GERMAN_TRANSLATED)).toEqual(GERMAN_TRANSLATED);
    expect(await textsOf(page, LEFT_ALONE)).toEqual(LEFT_ALONE);
    await expect(page.getByLabel('Name')).toHaveValue('Hallo Welt');
    await expect(page.getByLabel('Notiz')).toHaveValue('Das Haus ist klein.');
    await expect(page.locator('#note')).toHaveText('Das Haus ist klein.');
  });

  test('"Show original" puts back exactly the markup there was, from the popup and from the menu', async ({
    app,
    ui,
  }) => {
    await download(ui, 'de');
    const page = await load(app, ui, TRANSLATE.german);
    await expect.poll(() => phaseOf(ui)).toBe('offered');
    const original = await markupOf(page);

    await translateFromPopup(ui);
    expect(await markupOf(page)).not.toBe(original);
    await pressInPopup(ui, 'Show original');
    await untilPhase(ui, 'offered');
    // The state changes at once, and the page is put back right after.
    await expect.poll(() => markupOf(page)).toBe(original);
    expect(await langOf(page)).toBe('de');
    await expect(await showPopup(ui)).toContainText('This page is in German.');
    await closePopup(ui);

    // Again, and back through the application menu this time.
    await translateFromPopup(ui);
    await closePopup(ui);
    await chooseMenuItem(app, 'page.showOriginal');
    await untilPhase(ui, 'offered');
    await expect.poll(() => markupOf(page)).toBe(original);
  });

  test('a page under the strictest policy is translated all the same', async ({ app, ui }) => {
    await download(ui, 'de');
    const page = await load(app, ui, TRANSLATE.strict);
    await keepNodes(page);
    await translateFromPopup(ui);
    const translated = {
      h1: 'hello world',
      '#plain': 'the house is small.',
      '#sentence': 'the is a dog.',
      '#link': 'dog',
    };
    expect(await textsOf(page, translated)).toEqual(translated);
    expect(await nodesReplaced(page)).toBe(0);
  });

  test('a sentence with links keeps its links where they stand, also when the engine moves them', async ({
    app,
    ui,
  }) => {
    await download(ui, 'de');
    // The engine keeps the link's tag where it was: the sentence goes as one, around its link.
    const german = await load(app, ui, TRANSLATE.german);
    await keepNodes(german);
    await translateFromPopup(ui);
    expect(await textsOf(german, GERMAN_TRANSLATED)).toEqual(GERMAN_TRANSLATED);
    expect(await nodesReplaced(german)).toBe(0);
    await expect(german.locator('#sentence a')).toHaveAttribute('href', '/translate/english');

    // The engine sends the two links back the other way round. Oriel moves no element: the sentence is
    // translated text by text, and each link stays the element it was, where it was, with its own word.
    const reversed = await load(app, ui, TRANSLATE.reversed);
    await keepNodes(reversed);
    await translateFromPopup(ui);
    const translated = {
      '#sentence': 'the house and die cat sind umgekehrt.',
      '#first': 'house',
      '#second': 'cat',
    };
    expect(await textsOf(reversed, translated)).toEqual(translated);
    expect(await nodesReplaced(reversed)).toBe(0);
    await expect(reversed.locator('#sentence a')).toHaveCount(2);
    await expect(reversed.locator('#sentence a').first()).toHaveAttribute('id', 'first');
  });

  test('going to another page in the middle of a translation writes nothing into the next page', async ({
    app,
    ui,
  }) => {
    test.setTimeout(90_000);
    await download(ui, 'de');
    await load(app, ui, TRANSLATE.slow);
    await pressInPopup(ui, 'Translate');
    // Some blocks are written, and more are on their way: each batch takes 1.5 seconds.
    await expect
      .poll(async () => {
        const now = await translationOf(ui);
        return now.phase === 'working' && now.done > 0 && now.done < now.total;
      }, FETCH)
      .toBe(true);
    await expect(await showPopup(ui)).toContainText(/Translating… \d+ of \d+/);
    await expect(popupOf(ui).getByRole('button', { name: 'Show original' })).toBeVisible();
    await closePopup(ui);

    const next = await load(app, ui, TRANSLATE.german);
    // Longer than the batches left of the page before would take.
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    expect(await textsOf(next, GERMAN_AS_IT_IS)).toEqual(GERMAN_AS_IT_IS);
    expect(await langOf(next)).toBe('de');
    expect(await translationOf(ui)).toMatchObject({ phase: 'offered', from: 'de', done: 0 });
  });

  test('"Always translate German" translates German pages by itself, also after a new start', async ({
    profile,
    run,
  }) => {
    test.setTimeout(90_000);
    const env = {
      ...(await languageCatalogueFor(profile, run)),
      ORIEL_TRANSLATION_ENGINE: 'scripted',
    };
    await runApp(profile, env, async (app, ui) => {
      await download(ui, 'de');
      await load(app, ui, TRANSLATE.german);
      const popup = await showPopup(ui);
      await popup.getByRole('checkbox', { name: 'Always translate German' }).click();
      await expect
        .poll(async () => (await languagesOf(ui)).pairs.find((pair) => pair.from === 'de')?.always)
        .toBe(true);
      await closePopup(ui);

      // The next German page is translated without a press.
      const strict = await load(app, ui, TRANSLATE.strict);
      await expect(strict.locator('h1')).toHaveText('hello world', FETCH);
      expect(await phaseOf(ui)).toBe('translated');
      // Japanese is not German.
      await load(app, ui, TRANSLATE.japanese);
      await expect.poll(() => phaseOf(ui)).toBe('offered');
    });

    await runApp(profile, env, async (app, ui) => {
      const german = await load(app, ui, TRANSLATE.german);
      const { activeId: germanTab } = await slice(ui, 'tabs');
      await expect(german.locator('h1')).toHaveText('hello world', FETCH);

      // Settings shows it, and takes it back.
      const section = await translationSettings(ui);
      const always = languageRow(section, 'German').getByRole('checkbox', {
        name: 'Always translate German',
      });
      await expect(always).toBeChecked();
      await always.click();
      await expect
        .poll(async () => (await languagesOf(ui)).pairs.find((pair) => pair.from === 'de')?.always)
        .toBe(false);
      await invoke(ui, 'tab:activate', { id: germanTab ?? '' });
      await load(app, ui, TRANSLATE.reversed);
      await expect.poll(() => phaseOf(ui)).toBe('offered');
    });
  });

  test('Settings lists the languages, downloads one and removes it', async ({
    app,
    ui,
    profile,
    run,
  }) => {
    const section = await translationSettings(ui);
    await expect(section.getByRole('switch', { name: 'Offer to translate pages' })).toBeChecked();
    const german = languageRow(section, 'German');
    await expect(german).toContainText('Not downloaded');
    await expect(languageRow(section, 'Japanese')).toContainText('Not downloaded');
    expect(await packRequests(run)).toEqual([]);

    await german.getByRole('button', { name: 'Download German' }).click();
    await expect(german).toContainText('On this computer', FETCH);
    expect(await packsAskedFor(run)).toEqual([
      'de-en.lex.zst',
      'de-en.model.zst',
      'de-en.vocab.zst',
    ]);
    expect(packedFilesOf(profile)).toHaveLength(3);

    // Remove asks first.
    await german.getByRole('button', { name: 'Remove German' }).click();
    const sure = ui.getByRole('alertdialog');
    await sure.getByRole('button', { name: 'Remove' }).click();
    await expect(german).toContainText('Not downloaded');
    expect(await filesOf(ui, 'de')).toEqual({ kind: 'absent' });
    await expect.poll(() => packedFilesOf(profile)).toEqual([]);

    // A German page offers the download again.
    await openInNewTab(app, ui, TRANSLATE.german);
    await expect(
      (await showPopup(ui)).getByRole('button', { name: /^Download German \(.+\) and translate$/ }),
    ).toBeVisible();
  });

  test('"Offer to translate pages" off: a German page gets no action', async ({ app, ui }) => {
    const section = await translationSettings(ui);
    await section.getByRole('switch', { name: 'Offer to translate pages' }).click();
    await expect.poll(async () => (await slice(ui, 'settings')).translationOffer).toBe(false);
    await openInNewTab(app, ui, TRANSLATE.german);
    await expect.poll(() => phaseOf(ui)).toBe('none');
    await expect(translateAction(ui)).toHaveCount(0);
  });

  test('"Translate page…" offers both languages for a page whose language Oriel cannot tell', async ({
    app,
    ui,
    run,
  }) => {
    const page = await load(app, ui, TRANSLATE.undeclared);
    await expect.poll(() => phaseOf(ui)).toBe('none');
    await expect(translateAction(ui)).toHaveCount(0);

    // From the application menu.
    await chooseMenuItem(app, 'page.translate');
    const popup = popupOf(ui);
    await expect(popup).toContainText('Oriel cannot tell which language this page is in.');
    await expect(popup.getByRole('button', { name: 'Translate from Japanese' })).toBeVisible();
    // The files are not here: the language chosen is fetched first, and the page is translated then.
    await popup.getByRole('button', { name: 'Translate from German' }).click();
    await untilPhase(ui, 'translated');
    const translated = {
      h1: 'hello world',
      '#plain': 'the house is small.',
      '#more': 'today is die cat a dog.',
    };
    expect(await textsOf(page, translated)).toEqual(translated);
    expect(await packsAskedFor(run)).toEqual([
      'de-en.lex.zst',
      'de-en.model.zst',
      'de-en.vocab.zst',
    ]);
    await closePopup(ui);

    // From the Oriel menu, on another page Oriel cannot tell.
    await load(app, ui, `${TRANSLATE.undeclared}?again=1`);
    await expect.poll(() => phaseOf(ui)).toBe('none');
    await ui.getByRole('button', { name: 'Oriel menu' }).click();
    await ui.getByRole('menuitem', { name: 'Translate page…' }).click();
    await expect(popupOf(ui)).toContainText('Oriel cannot tell which language this page is in.');
  });

  test('a Japanese page is fetched for and translated', async ({ app, ui, run }) => {
    const page = await load(app, ui, TRANSLATE.japanese);
    await pressInPopup(ui, /^Download Japanese \(.+\) and translate$/);
    await untilPhase(ui, 'translated');
    const translated = {
      h1: 'hello、world。',
      '#cat': 'cat、hello、world。',
      '#again': 'hello、hello、cat。',
      '#more': 'world、cat、hello。',
    };
    expect(await textsOf(page, translated)).toEqual(translated);
    expect(await langOf(page)).toBe('en');
    await expect(await showPopup(ui)).toContainText('Translated from Japanese.');
    expect(await packsAskedFor(run)).toEqual([
      'ja-en.lex.zst',
      'ja-en.model.zst',
      'ja-en.vocab.zst',
    ]);
  });

  test('a private window offers no download and fetches nothing, and uses the files that are there', async ({
    app,
    ui,
    run,
  }) => {
    const privateUi = await openPrivateWindow(app, ui);
    expect((await languagesOf(privateUi)).canChange).toBe(false);
    await load(app, privateUi, `${TRANSLATE.german}?window=private`);
    await expect.poll(() => phaseOf(privateUi)).toBe('offered');
    const popup = await showPopup(privateUi);
    await expect(popup).toContainText(
      'German is not on this computer. A private window downloads nothing.',
    );
    await expect(popup.getByRole('button')).toHaveCount(0);
    await closePopup(privateUi);
    expect(await packRequests(run)).toEqual([]);

    // Fetched in the other window, the files are there for this one too.
    await download(ui, 'de');
    const page = await load(app, privateUi, `${TRANSLATE.german}?window=private&again=1`);
    await translateFromPopup(privateUi);
    expect(await textsOf(page, GERMAN_TRANSLATED)).toEqual(GERMAN_TRANSLATED);
  });

  test('an engine view that is ended in the middle stops the translation, and the next one works', async ({
    app,
    ui,
  }) => {
    test.setTimeout(90_000);
    await download(ui, 'de');
    const page = await load(app, ui, TRANSLATE.slow);
    await pressInPopup(ui, 'Translate');
    await untilPhase(ui, 'working');
    const first = await runningEngine(app);

    await endEngine(app);
    await expect
      .poll(() => translationOf(ui), FETCH)
      .toMatchObject({
        phase: 'failed',
        problem: 'engine',
      });
    // What was written is taken back: the page is as it was.
    await expect(page.locator('h1')).toHaveText('Hallo Welt, langsam');
    await expect(page.locator('#p-24')).toHaveText('Seite 24: das Haus ist langsam.');
    expect(await langOf(page)).toBe('de');
    const popup = await showPopup(ui);
    await expect(popup).toContainText('The translation stopped.');

    // Once is no reason to leave the site alone: a new view takes the work, from the top of the page.
    await popup.getByRole('button', { name: 'Try again' }).click();
    await untilPhase(ui, 'translated', 60_000);
    await expect(page.locator('h1')).toHaveText('hello world, langsam');
    await expect(page.locator('#p-24')).toHaveText('page 24: the house is langsam.');
    await expect(page.locator('#p-48')).toHaveText('page 48: the house is langsam.');
    expect(await translationOf(ui)).toMatchObject({ done: 49, total: 49 });
    expect(await runningEngine(app)).not.toBe(first);
  });

  test('an engine that fails twice on a site leaves that site alone until the next start', async ({
    app,
    ui,
  }) => {
    await download(ui, 'de');
    const crash = await load(app, ui, TRANSLATE.crash);
    await pressInPopup(ui, 'Translate');
    await expect
      .poll(() => translationOf(ui), FETCH)
      .toMatchObject({
        phase: 'failed',
        problem: 'engine',
      });
    const popup = await showPopup(ui);
    await expect(popup).toContainText('The translation stopped.');

    await popup.getByRole('button', { name: 'Try again' }).click();
    await expect
      .poll(() => translationOf(ui), FETCH)
      .toMatchObject({
        phase: 'failed',
        problem: 'site',
      });
    await expect(crash.locator('#plain')).toHaveText('Das Haus ist absturz.');
    expect(await langOf(crash)).toBe('de');
    const twice = await showPopup(ui);
    await expect(twice).toContainText(
      'Translation stopped twice on this site. It stays off here until Oriel is started again.',
    );
    await expect(twice.getByRole('button')).toHaveCount(0);
    await closePopup(ui);

    // A new document of the site starts that way, without a word sent to the engine.
    await load(app, ui, TRANSLATE.german);
    await expect
      .poll(() => translationOf(ui), FETCH)
      .toMatchObject({
        phase: 'failed',
        from: 'de',
        problem: 'site',
      });

    // Another site is translated as ever.
    const other = await load(app, ui, `${OTHER_SITE}/translate/german`);
    await translateFromPopup(ui);
    await expect(other.locator('h1')).toHaveText('hello world');
  });

  test('German, then Japanese, then German again in one run: one engine view does them all', async ({
    app,
    ui,
    run,
  }) => {
    test.setTimeout(90_000);
    // Only its link holds the view, which is never shown: a view held by nothing is ended at main's next
    // collection of garbage, as the real files of a second language once brought about. The fixture's files are
    // small, and no collection need come by itself, so the test asks main for one after each language. That the
    // view is held, it shows only as far as these collections reach.
    const german = await load(app, ui, TRANSLATE.german);
    await pressInPopup(ui, /^Download German \(.+\) and translate$/);
    await untilPhase(ui, 'translated');
    expect(await textsOf(german, GERMAN_TRANSLATED)).toEqual(GERMAN_TRANSLATED);
    const engine = await engineContentsId(app);
    expect(engine).not.toBeNull();
    await collectGarbage(app);
    expect(await engineContentsId(app)).toBe(engine);

    const japanese = await load(app, ui, TRANSLATE.japanese);
    await pressInPopup(ui, /^Download Japanese \(.+\) and translate$/);
    await untilPhase(ui, 'translated');
    await expect(japanese.locator('h1')).toHaveText('hello、world。');
    await expect(japanese.locator('#cat')).toHaveText('cat、hello、world。');
    await collectGarbage(app);
    expect(await engineContentsId(app)).toBe(engine);

    const again = await load(app, ui, `${TRANSLATE.german}?again=1`);
    await translateFromPopup(ui);
    expect(await textsOf(again, GERMAN_TRANSLATED)).toEqual(GERMAN_TRANSLATED);
    expect(await engineContentsId(app)).toBe(engine);
    expect(await packsAskedFor(run)).toEqual([
      'de-en.lex.zst',
      'de-en.model.zst',
      'de-en.vocab.zst',
      'ja-en.lex.zst',
      'ja-en.model.zst',
      'ja-en.vocab.zst',
    ]);
  });

  test('the engine view keeps its rules: sandboxed, without Node, under its policy, and going nowhere', async ({
    app,
    ui,
  }) => {
    await download(ui, 'de');
    await load(app, ui, TRANSLATE.german);
    await translateFromPopup(ui);
    const engine = await engineContentsId(app);
    expect(engine).not.toBeNull();
    expect(await enginePreferences(app)).toEqual({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    });

    // Addresses on the fixture site in a run of their own, which the site records and nothing else asks for.
    const elsewhere = newPackRun();
    const at = (id: string): string => JSON.stringify(`${SITE}/packs/${elsewhere}/${id}.zst`);
    expect(await inEngine(app, '[typeof process, typeof require]')).toEqual([
      'undefined',
      'undefined',
    ]);
    expect(
      await inEngine(
        app,
        `(() => { try { eval('1'); return 'ran'; } catch (error) { return error.name; } })()`,
      ),
    ).toBe('EvalError');
    expect(
      await inEngine(app, `fetch(${at('de-en.lex')}).then(() => 'fetched', (error) => error.name)`),
    ).toBe('TypeError');
    expect(
      await inEngine(
        app,
        `navigator.permissions.query({ name: 'geolocation' }).then((status) => status.state)`,
      ),
    ).toBe('denied');
    expect(
      await inEngine(
        app,
        `Promise.race([Notification.requestPermission(), new Promise((answer) => setTimeout(() => answer('no answer'), 5000))])`,
      ),
    ).toBe('denied');
    const allContents = (): Promise<number> =>
      app.evaluate(({ webContents }) => webContents.getAllWebContents().length);
    const before = await allContents();
    expect(await inEngine(app, `String(window.open(${at('de-en.model')}))`)).toBe('null');

    // Sent elsewhere, the page stays the same document at the same address.
    await inEngine(
      app,
      `globalThis.orielStayed = true; location.href = ${at('de-en.vocab')}; 'sent'`,
    );
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(
      await inEngine(
        app,
        '[location.href, globalThis.orielStayed === true, document.documentElement.dataset.state]',
      ),
    ).toEqual(['oriel://engines/engine.html', true, 'ready']);
    expect(await allContents()).toBe(before);
    expect(await engineContentsId(app)).toBe(engine);
    expect(await packRequests(elsewhere)).toEqual([]);

    // And it still translates.
    const again = await load(app, ui, `${TRANSLATE.german}?again=1`);
    await translateFromPopup(ui);
    expect(await textsOf(again, GERMAN_TRANSLATED)).toEqual(GERMAN_TRANSLATED);
  });

  test('a private window fetches, cancels, removes and marks nothing, even when its UI asks main itself', async ({
    profile,
  }) => {
    test.setTimeout(120_000);
    // Japanese comes at once and German slowly, so that there is a download to cancel.
    const quick = newPackRun();
    const slow = newPackRun('slow');
    const env = {
      ...(await languageCatalogueFor(profile, quick, { de: slow })),
      ORIEL_TRANSLATION_ENGINE: 'scripted',
    };
    await runApp(profile, env, async (app, ui) => {
      const privateUi = await openPrivateWindow(app, ui);
      const asked = async (): Promise<number> =>
        (await packRequests(quick)).length + (await packRequests(slow)).length;
      const asItIs = async (): Promise<unknown> => ({
        languages: await languagesOf(ui),
        document: translationDocumentOf(profile),
        files: packedFilesOf(profile),
        asked: await asked(),
      });
      /** Every change of the languages' files, asked through the private window's own bridge. */
      const askEverything = async (): Promise<void> => {
        await invoke(privateUi, 'languages:download', { from: 'de' });
        await invoke(privateUi, 'languages:download', { from: 'ja' });
        await invoke(privateUi, 'languages:cancel', { from: 'de' });
        await invoke(privateUi, 'languages:remove', { from: 'ja' });
        await invoke(privateUi, 'languages:always', { from: 'de', always: true });
        await invoke(privateUi, 'languages:always', { from: 'ja', always: true });
        // Long enough for a download to ask the site, a file to go or the document to be written.
        await new Promise((resolve) => setTimeout(resolve, 1_500));
      };

      // Nothing on the computer: nothing is fetched or marked.
      const empty = await asItIs();
      await askEverything();
      expect(await asItIs()).toEqual(empty);
      expect(await asked()).toBe(0);

      // Japanese on the computer: it stays. Main writes what its files hashed to a moment after the download.
      await download(ui, 'ja');
      await expect
        .poll(async () => {
          const first = translationDocumentOf(profile);
          await new Promise((resolve) => setTimeout(resolve, 500));
          return (
            first?.includes('ja-en.vocab') === true && first === translationDocumentOf(profile)
          );
        }, FETCH)
        .toBe(true);
      const withJapanese = await asItIs();
      await askEverything();
      expect(await asItIs()).toEqual(withJapanese);

      // German on its way, from the ordinary window: the private window does not stop it.
      await invoke(ui, 'languages:download', { from: 'de' });
      await expect.poll(async () => (await filesOf(ui, 'de'))?.kind).toBe('downloading');
      await invoke(privateUi, 'languages:cancel', { from: 'de' });
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect((await filesOf(ui, 'de'))?.kind).toBe('downloading');
      await expect.poll(() => filesOf(ui, 'de'), { timeout: 60_000 }).toEqual({ kind: 'ready' });
      expect(await packsAskedFor(slow)).toEqual([
        'de-en.lex.zst',
        'de-en.model.zst',
        'de-en.vocab.zst',
      ]);
      // Marked "Always translate" by nobody.
      const written = JSON.parse(translationDocumentOf(profile) ?? '{}') as { always?: unknown };
      expect(written.always ?? []).toEqual([]);
    });
  });

  test("a window's UI cannot translate a tab of another window, or show its original", async ({
    app,
    ui,
  }) => {
    await download(ui, 'de');
    const other = await openOtherWindow(app, ui);
    const page = await load(app, other, `${TRANSLATE.german}?window=other`);
    await expect.poll(() => phaseOf(other)).toBe('offered');
    const tab = (await slice(other, 'tabs')).activeId ?? '';

    // Asked by the first window's UI, straight through its bridge.
    await invoke(ui, 'translation:translate', { id: tab, from: 'de' });
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(await phaseOf(other)).toBe('offered');
    expect(await textsOf(page, GERMAN_AS_IT_IS)).toEqual(GERMAN_AS_IT_IS);

    // Translated in its own window, it stays so when the first window asks for the original.
    await translateFromPopup(other);
    await invoke(ui, 'translation:show-original', { id: tab });
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(await phaseOf(other)).toBe('translated');
    expect(await textsOf(page, GERMAN_TRANSLATED)).toEqual(GERMAN_TRANSLATED);
  });

  test.describe('a file with a wrong byte', () => {
    test.use({ packs: 'wrong' });

    test('is refused, and kept nowhere', async ({ app, ui, profile }) => {
      await load(app, ui, TRANSLATE.german);
      await pressInPopup(ui, /^Download German \(.+\) and translate$/);
      await expect
        .poll(() => translationOf(ui), FETCH)
        .toMatchObject({
          phase: 'failed',
          problem: 'files',
        });
      const popup = await showPopup(ui);
      await expect(popup).toContainText(
        'German could not be downloaded. The files that arrived were not the right ones, so they were deleted.',
      );
      await expect(popup.getByRole('button', { name: 'Try again' })).toBeVisible();
      await closePopup(ui);
      expect(await filesOf(ui, 'de')).toEqual({ kind: 'failed', reason: 'mismatch' });
      expect(packedFilesOf(profile)).not.toContain('de-en.model.zst');

      const section = await translationSettings(ui);
      await expect(languageRow(section, 'German')).toContainText('Download failed');
    });
  });

  test.describe('files the server refuses', () => {
    test.use({ packs: 'refused' });

    test('are asked for once each, and the popup and Settings say why within seconds', async ({
      app,
      ui,
      profile,
      run,
    }) => {
      await load(app, ui, TRANSLATE.german);
      await expect.poll(() => phaseOf(ui)).toBe('offered');
      const started = Date.now();
      await pressInPopup(ui, /^Download German \(.+\) and translate$/);
      await expect
        .poll(() => translationOf(ui), { timeout: REFUSED_WITHIN_MS })
        .toMatchObject({ phase: 'failed', problem: 'files' });
      const popup = await showPopup(ui);
      await expect(
        popup.getByText('German could not be downloaded. The server would not give the files.', {
          exact: true,
        }),
      ).toBeVisible({ timeout: REFUSED_WITHIN_MS });
      expect(Date.now() - started).toBeLessThan(REFUSED_WITHIN_MS);
      await expect(popup.getByRole('button', { name: 'Try again' })).toBeVisible();
      await closePopup(ui);
      expect(await filesOf(ui, 'de')).toEqual({ kind: 'failed', reason: 'refused' });

      // One request a file at most, under Oriel's own name, and nothing kept.
      const requests = await packRequests(run);
      expect(requests.length).toBeGreaterThan(0);
      const names = requests.map((each) => each.path);
      expect(new Set(names).size).toBe(names.length);
      for (const request of requests) {
        expect(request.userAgent, request.path).toMatch(ORIEL_NAME);
      }
      expect(packedFilesOf(profile)).toEqual([]);

      const section = await translationSettings(ui);
      await expect(languageRow(section, 'German')).toContainText('Download failed');
      await expect(languageRow(section, 'German')).toContainText(
        'The server would not give the files.',
      );
    });
  });

  test.describe("a server that answers only Oriel's own name, as Mozilla's does", () => {
    test.use({ packs: 'mozilla' });

    test('gives the files to the popup and to Settings, and the page is translated', async ({
      app,
      ui,
      run,
    }) => {
      const page = await load(app, ui, TRANSLATE.german);
      await pressInPopup(ui, /^Download German \(.+\) and translate$/);
      await untilPhase(ui, 'translated');
      expect(await textsOf(page, GERMAN_TRANSLATED)).toEqual(GERMAN_TRANSLATED);

      const section = await translationSettings(ui);
      await languageRow(section, 'Japanese')
        .getByRole('button', { name: 'Download Japanese' })
        .click();
      await expect(languageRow(section, 'Japanese')).toContainText('On this computer', FETCH);

      const requests = await packRequests(run);
      expect([...new Set(requests.map((each) => each.path))].sort()).toEqual([
        'de-en.lex.zst',
        'de-en.model.zst',
        'de-en.vocab.zst',
        'ja-en.lex.zst',
        'ja-en.model.zst',
        'ja-en.vocab.zst',
      ]);
      expect(requests.filter((each) => !ORIEL_NAME.test(each.userAgent ?? ''))).toEqual([]);
      expect(requests.filter((each) => asChrome(each.userAgent))).toEqual([]);
    });
  });

  test.describe('a download that takes its time', () => {
    test.use({ packs: 'slow' });

    test('shows its progress, and Cancel offers the page again', async ({ app, ui }) => {
      await load(app, ui, TRANSLATE.german);
      await pressInPopup(ui, /^Download German \(.+\) and translate$/);
      await expect.poll(() => phaseOf(ui)).toBe('fetching');
      const popup = await showPopup(ui);
      await expect(popup).toContainText('Downloading German…');
      await expect(popup.getByRole('progressbar', { name: 'Downloading German' })).toBeVisible();

      await popup.getByRole('button', { name: 'Cancel' }).click();
      await untilPhase(ui, 'offered');
      await expect(await showPopup(ui)).toContainText('This page is in German.');
      expect((await filesOf(ui, 'de'))?.kind).toBe('absent');
      await expect(
        (await showPopup(ui)).getByRole('button', {
          name: /^Download German \(.+\) and translate$/,
        }),
      ).toBeVisible();
    });
  });
});

/**
 * The engine that ships: Mozilla's Bergamot as WebAssembly, in its view and under its policy, with the fixture's
 * small files, which are no model. It must start, refuse the files, and leave Oriel as it was. This is the test
 * of the real engine under its policy on every system CI runs.
 */
test.describe('the real engine', () => {
  test.use({ engine: 'real' });

  test('starts under its policy, stops at files that are no model, and Oriel goes on', async ({
    app,
    ui,
  }) => {
    test.setTimeout(120_000);
    const seen = await watchEngine(app);
    const page = await load(app, ui, TRANSLATE.german);
    await pressInPopup(ui, /^Download German \(.+\) and translate$/);

    await expect
      .poll(() => translationOf(ui), { timeout: 90_000 })
      .toMatchObject({
        phase: 'failed',
        problem: 'engine',
      });
    // The engine started: it was the files that it could not load.
    expect(await seen()).toContain('ready');
    await expect(await showPopup(ui)).toContainText('The translation stopped.');
    await closePopup(ui);
    expect(await textsOf(page, GERMAN_AS_IT_IS)).toEqual(GERMAN_AS_IT_IS);

    // The browser goes on: another page loads and shows, and a new tab opens.
    const english = await load(app, ui, TRANSLATE.english);
    await expect(english.locator('h1')).toHaveText('Hello world');
    await invoke(ui, 'tab:new', { url: `${TRANSLATE.english}?tab=2` });
    await expect.poll(async () => (await slice(ui, 'tabs')).tabs.length).toBe(2);
  });
});
