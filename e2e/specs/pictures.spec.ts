import { NO_PICTURES } from '@oriel/contract';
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
import { newRun } from '../support/model';
import {
  boxOf,
  byMain,
  contentsAt,
  DOWNLOAD_BOTH,
  DOWNLOAD_LANGUAGE,
  DOWNLOAD_READER,
  downloadJapanese,
  downloadReader,
  drawingOf,
  endReader,
  inReader,
  inside,
  loadPictures,
  newReaderRun,
  overlap,
  overlayGroups,
  overlayHosts,
  overlaysOf,
  overlayTexts,
  pictureRequests,
  picturesDocumentOf,
  picturesFolder,
  picturesOf,
  picturesPage,
  placesOf,
  READER_PAGE,
  READER_VIEW,
  readerCatalogueFor,
  readerContentsId,
  readerFilesAskedFor,
  readerFilesOf,
  readerInfo,
  readerOf,
  readerPid,
  readerPreferences,
  readerRequests,
  readerRow,
  type ReaderRun,
  regionOnPage,
  runningReader,
  servedBy,
  sessionsApart,
  TRANSLATE_PICTURES,
  translatePictures,
  untilPictures,
  watchReader,
} from '../support/pictures';
import {
  asChrome,
  closePopup,
  download,
  ENGINE,
  FETCH,
  languageCatalogueFor,
  newPackRun,
  openInNewTab,
  openOtherWindow,
  openPrivateWindow,
  ORIEL_NAME,
  OTHER_SITE,
  packRequests,
  type PackRun,
  packsAskedFor,
  phaseOf,
  popupOf,
  pressInPopup,
  showPopup,
  TRANSLATE,
  translateAction,
  translationOf,
  translationSettings,
  untilPhase,
} from '../support/translation';

/**
 * Text in pictures as a person meets it: the translate popup's part for pictures, Settings' list of readers, and
 * the boxes of English text that Oriel puts over a page's pictures. The reader is the one that answers by rule
 * (ORIEL_TRANSLATION_ENGINE=scripted, which only an unpackaged Oriel takes, and which also makes the text engine the
 * tests' own), so what each of the fixture site's pictures reads is known before it is read; the reader's files
 * and the language's are the fixture site's small ones, pinned and fetched only when the person asks. No test here
 * takes the keyboard's focus. The last test starts the real ONNX Runtime.
 */

const test = base.extend<{
  /** How the fixture site serves this test's language files. */
  packs: PackRun;
  /** How the fixture site serves this test's reader's files. */
  readers: ReaderRun;
  /** `real`: the reader and the engine that ship, without ORIEL_TRANSLATION_ENGINE. */
  engine: 'scripted' | 'real';
  /** The run of the fixture site this test's language files are fetched in. */
  packRun: string;
  /** The run of the fixture site this test's reader's files are fetched in. */
  readerRun: string;
  /** The run this test's pictures are asked for in. */
  run: string;
}>({
  packs: ['whole', { option: true }],
  readers: ['whole', { option: true }],
  engine: ['scripted', { option: true }],
  packRun: async ({ packs }, use) => {
    await use(newPackRun(packs));
  },
  readerRun: async ({ readers }, use) => {
    await use(newReaderRun(readers));
  },
  run: async ({}, use) => {
    await use(newRun());
  },
  app: async ({ profile, packRun, readerRun, engine }, use) => {
    const app = await launchApp(profile, {
      ...(await languageCatalogueFor(profile, packRun)),
      ...(await readerCatalogueFor(profile, readerRun)),
      ...(engine === 'scripted' ? { ORIEL_TRANSLATION_ENGINE: 'scripted' } : {}),
    });
    await use(app);
    await app.close();
  },
});

/** What the page `own` shows once read: `three` ("hello", "world", "cat"), then `green` in its <picture>. */
const OWN_READ = [['hello', 'world', 'cat'], ['world']];

/** The four files of the fixture's reader, by their names on the disk, in order of name. */
const READER_FILES = ['ja.decoder.onnx', 'ja.detector.onnx', 'ja.encoder.onnx', 'ja.vocab.txt'];

const sha256Of = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex');

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The names that were asked for more than once: a refusal is believed after one request. */
const askedTwice = (requests: readonly { path: string }[]): string[] =>
  requests.map((each) => each.path).filter((name, at, all) => all.indexOf(name) !== at);

/** How long a refusal may take to be said, from the press: one request a file, and no waiting between. */
const REFUSED_WITHIN_MS = 5_000;

/**
 * What is wrong with how the lines of the overlay after `selector` lie: a line outside the picture's left or right
 * side, or two lines that cover each other. Nothing, when they lie well.
 */
async function faultsOf(page: Page, selector: string): Promise<string[]> {
  const { picture, lines } = await placesOf(page, selector);
  return lines.flatMap((line, at) => [
    ...(line.x < picture.x - 0.5 || line.x + line.width > picture.x + picture.width + 0.5
      ? [`line ${at + 1} is outside the picture's sides`]
      : []),
    ...lines
      .slice(at + 1)
      .flatMap((other, after) =>
        overlap(line, other) ? [`lines ${at + 1} and ${at + after + 2} cover each other`] : [],
      ),
  ]);
}

/** Two of the page's frames: what a `ResizeObserver` had to do is done. */
const twoFrames = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );

test.describe('picture translation', () => {
  test("pictures of the page's own site are read, and each line is shown over its region as text", async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    const page = await loadPictures(app, ui, picturesPage('own', run));
    const popup = await showPopup(ui);
    await expect(popup).toContainText('This page is in Japanese.');
    await popup.getByRole('button', { name: TRANSLATE_PICTURES, exact: true }).click();
    await untilPictures(ui, 'done');

    // The two pictures that are large enough, the one in a <picture> too; not the small one, not the strip.
    expect(await picturesOf(ui)).toEqual({
      phase: 'done',
      from: 'ja',
      done: 2,
      total: 2,
      lines: 4,
      skipped: 0,
      more: false,
      problem: null,
      part: null,
    });
    expect(await overlaysOf(page)).toEqual([
      { after: 'first', lang: 'en', lines: ['hello', 'world', 'cat'] },
      { after: 'framed', lang: 'en', lines: ['world'] },
    ]);
    await expect(overlayGroups(page)).toHaveCount(2);

    // Each line lies over the region it was read from, and a press there reaches the picture.
    const three = await drawingOf('three');
    const places = await placesOf(page, '#first');
    expect(places.lines).toHaveLength(3);
    for (const [at, region] of three.regions.entries()) {
      const where = regionOnPage(region, three, places.picture);
      const line = places.lines[at];
      expect(line && overlap(line, where), `the ${region.colour} line`).toBe(true);
      const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id ?? null, [
        where.x + where.width / 2,
        where.y + where.height / 2,
      ] as const);
      expect(hit, `a press on the ${region.colour} line`).toBe('first');
    }

    await expect(await showPopup(ui)).toContainText(
      '2 pictures read. 4 lines are translated on this page.',
    );
    await expect(popupOf(ui).getByRole('button', { name: 'Show original' })).toBeVisible();
    // Pictures the page may read are read where they are: main fetched none of them.
    expect((await pictureRequests(run)).filter(byMain)).toEqual([]);
  });

  test('a picture of another site is fetched again by main, without cookies and without a referrer', async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    // The other site has a cookie of its own, which Chromium would send it.
    await load(app, ui, `${OTHER_SITE}/pictures/cookie-set`);
    const page = await loadPictures(app, ui, picturesPage('cross', run));
    await translatePictures(ui);
    expect(await overlayTexts(page)).toEqual([['hello', 'world', 'cat']]);
    expect(await picturesOf(ui)).toMatchObject({ done: 1, total: 1, lines: 3, skipped: 0 });

    // Asked twice: by the page, and once more by main, as the tabs' browser, but with nothing of the person's.
    const requests = await pictureRequests(run);
    const byPage = requests.filter((request) => !byMain(request));
    expect(byPage).toMatchObject([{ name: 'three.png', fetchDest: 'image' }]);
    expect(requests.filter(byMain)).toEqual([
      {
        name: 'three.png',
        host: new URL(OTHER_SITE).host,
        cookie: null,
        referer: null,
        accept: 'image/*',
        acceptEncoding: 'identity',
        userAgent: byPage[0]?.userAgent,
        // What a page's own <img> says of itself, so that the picture's server judges main's fetch as the page's.
        fetchSite: 'cross-site',
        fetchMode: 'no-cors',
        fetchDest: 'image',
      },
    ]);
  });

  test('a picture of another site that its server keeps to its own origin is skipped and counted', async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    const page = await loadPictures(app, ui, picturesPage('guarded', run));
    // The page shows it: only main's fetch is told `Cross-Origin-Resource-Policy: same-origin`.
    expect(
      await page.evaluate(
        () => (document.getElementById('first') as HTMLImageElement).naturalWidth,
      ),
    ).toBe(480);

    await translatePictures(ui);
    expect(await picturesOf(ui)).toEqual({
      phase: 'done',
      from: 'ja',
      done: 1,
      total: 1,
      lines: 0,
      skipped: 1,
      more: false,
      problem: null,
      part: null,
    });
    await expect(overlayHosts(page)).toHaveCount(0);
    await expect(await showPopup(ui)).toContainText('1 picture could not be read.');
    // Main asked once, said what it is, and left the answer unread.
    expect((await pictureRequests(run)).filter(byMain)).toMatchObject([
      { name: 'three.png', fetchSite: 'cross-site', fetchMode: 'no-cors', fetchDest: 'image' },
    ]);
  });

  test('a picture of another site that its server gives to every origin is read', async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    const page = await loadPictures(app, ui, picturesPage('shared', run));
    await translatePictures(ui);
    expect(await picturesOf(ui)).toMatchObject({ done: 1, total: 1, lines: 3, skipped: 0 });
    expect(await overlayTexts(page)).toEqual([['hello', 'world', 'cat']]);
    expect((await pictureRequests(run)).filter(byMain)).toHaveLength(1);
  });

  test('a picture its site gives only with a cookie is skipped and counted; one without text is read', async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    await load(app, ui, `${OTHER_SITE}/pictures/cookie-set`);
    const page = await loadPictures(app, ui, picturesPage('cookie', run));
    // The page has it: its site lets a page of the fixture site have it.
    expect(
      await page.evaluate(
        () => (document.getElementById('secret') as HTMLImageElement).naturalWidth,
      ),
    ).toBe(320);

    await translatePictures(ui);
    // Three gone through: `three` with its lines, `secret` skipped, and `blank`, read and holding no line.
    expect(await picturesOf(ui)).toEqual({
      phase: 'done',
      from: 'ja',
      done: 3,
      total: 3,
      lines: 3,
      skipped: 1,
      more: false,
      problem: null,
      part: null,
    });
    expect(await overlaysOf(page)).toEqual([
      { after: 'first', lang: 'en', lines: ['hello', 'world', 'cat'] },
    ]);
    const popup = await showPopup(ui);
    await expect(popup).toContainText('2 pictures read. 3 lines are translated on this page.');
    await expect(popup).toContainText('1 picture could not be read.');
    // Main asked once, with neither the cookie nor a referrer, and was refused.
    expect((await pictureRequests(run)).filter(byMain)).toMatchObject([
      { name: 'secret.png', cookie: null, referer: null },
    ]);
  });

  test('a picture gone through is not read again, skipped or without text, until the original is shown', async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    await load(app, ui, `${OTHER_SITE}/pictures/cookie-set`);
    const page = await loadPictures(app, ui, picturesPage('cookie', run));
    await translatePictures(ui);
    expect(await picturesOf(ui)).toMatchObject({ done: 3, total: 3, lines: 3, skipped: 1 });

    // Nothing is left: the next press goes through no picture, and the lines on the page stay counted.
    await pressInPopup(ui, TRANSLATE_PICTURES);
    await expect
      .poll(() => picturesOf(ui), FETCH)
      .toEqual({
        phase: 'done',
        from: 'ja',
        done: 0,
        total: 0,
        lines: 3,
        skipped: 0,
        more: false,
        problem: null,
        part: null,
      });
    expect(await overlaysOf(page)).toEqual([
      { after: 'first', lang: 'en', lines: ['hello', 'world', 'cat'] },
    ]);
    expect((await pictureRequests(run)).filter(byMain)).toHaveLength(1);

    // "Show original" forgets what was gone through, so the next press reads all three again.
    await pressInPopup(ui, 'Show original');
    await expect(overlayHosts(page)).toHaveCount(0);
    await translatePictures(ui);
    expect(await picturesOf(ui)).toMatchObject({ done: 3, total: 3, lines: 3, skipped: 1 });
    expect((await pictureRequests(run)).filter(byMain)).toHaveLength(2);
  });

  test('a press that finds no more pictures says so, with the lines the page holds', async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    const page = await loadPictures(app, ui, picturesPage('own', run));
    await translatePictures(ui);
    await expect(await showPopup(ui)).toContainText(
      '2 pictures read. 4 lines are translated on this page.',
    );

    // The second press and the third find nothing new; the lines on the page stay counted.
    for (const press of [2, 3]) {
      await pressInPopup(ui, TRANSLATE_PICTURES);
      await expect
        .poll(() => picturesOf(ui), { ...FETCH, message: `press ${press}` })
        .toMatchObject({ phase: 'done', done: 0, total: 0, lines: 4 });
      await expect(await showPopup(ui)).toContainText(
        'Oriel found no more pictures to read. 4 lines are translated on this page.',
      );
    }
    expect(await overlayTexts(page)).toEqual(OWN_READ);
  });

  test('an <img> that shows another picture at the same size loses its boxes at once, and the next press reads it', async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    const page = await loadPictures(app, ui, picturesPage('own', run));
    await translatePictures(ui);
    expect(await overlayTexts(page)).toEqual(OWN_READ);

    // The page turns as a reader of pages does, by the address: `swapped` has `three`'s size, so no size changes.
    await page.evaluate(async (address) => {
      const picture = document.getElementById('first') as HTMLImageElement;
      picture.src = address;
      await picture.decode();
    }, `/pictures/img/swapped.png?run=${run}`);
    await expect
      .poll(() => overlaysOf(page), { timeout: 2_000 })
      .toEqual([{ after: 'framed', lang: 'en', lines: ['world'] }]);

    // Its picture is a new one: the next press reads it, and only it.
    await pressInPopup(ui, TRANSLATE_PICTURES);
    await expect
      .poll(() => overlaysOf(page), FETCH)
      .toEqual([
        { after: 'first', lang: 'en', lines: ['cat'] },
        { after: 'framed', lang: 'en', lines: ['world'] },
      ]);
    expect(await picturesOf(ui)).toMatchObject({ phase: 'done', done: 1, total: 1 });
  });

  test('a canvas the page draws anew is read anew at the next press, and its old boxes go', async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    const page = await loadPictures(app, ui, picturesPage('canvas', run));
    await chooseMenuItem(app, 'page.translate');
    await popupOf(ui).getByRole('button', { name: TRANSLATE_PICTURES, exact: true }).click();
    await untilPictures(ui, 'done');
    expect(await overlayTexts(page)).toEqual([['hello', 'world', 'cat']]);
    await closePopup(ui);

    // Drawn over as `swapped`, at the same size: what the canvas shows now is "cat" alone.
    await page.evaluate(() => (globalThis as { drawSwapped?: () => void }).drawSwapped?.());
    await pressInPopup(ui, TRANSLATE_PICTURES);
    await expect
      .poll(() => overlaysOf(page), FETCH)
      .toEqual([{ after: 'drawn', lang: 'en', lines: ['cat'] }]);
    expect(await picturesOf(ui)).toMatchObject({ phase: 'done', done: 1, total: 1 });
  });

  test('a picture the page hides hides its boxes, and they come back with it', async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    const page = await loadPictures(app, ui, picturesPage('own', run));
    await translatePictures(ui);
    await expect(overlayGroups(page)).toHaveCount(2);

    const show = (display: string): Promise<void> =>
      page.locator('#first').evaluate((picture, value) => {
        (picture as HTMLElement).style.display = value;
      }, display);
    const box = page.locator('#first + [data-oriel-pictures]');
    await show('none');
    // Kept, but out of sight and out of what assistive technology reads: `#second`'s group alone is left.
    await expect(box).toBeHidden();
    await expect(overlayHosts(page)).toHaveCount(2);
    await expect(overlayGroups(page)).toHaveCount(1);
    await expect(overlayGroups(page)).toHaveText('world');

    await show('');
    await expect(box).toBeVisible();
    await expect(overlayGroups(page)).toHaveCount(2);
    expect(await overlayTexts(page)).toEqual(OWN_READ);
    // Back over their regions.
    const three = await drawingOf('three');
    await expect
      .poll(async () => {
        const places = await placesOf(page, '#first');
        return three.regions.every((region, at) => {
          const line = places.lines[at];
          return line !== undefined && overlap(line, regionOnPage(region, three, places.picture));
        });
      })
      .toBe(true);
  });

  test("a picture in a table's cell and one in a <picture> that its offsets move: each line lies inside its picture", async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    const page = await loadPictures(app, ui, picturesPage('layout', run));
    await translatePictures(ui);
    expect(await overlaysOf(page)).toEqual([
      { after: 'celled', lang: 'en', lines: ['hello', 'world', 'cat'] },
      { after: 'placed', lang: 'en', lines: ['world'] },
    ]);

    // [the picture, the element its overlay follows, its drawing]
    const pictures = [
      ['#celled', '#celled', 'three'],
      ['#pictured', '#placed', 'green'],
    ] as const;
    for (const [picture, after, name] of pictures) {
      const drawn = await drawingOf(name);
      const shown = await boxOf(page, picture);
      const { lines } = await placesOf(page, after);
      expect(lines).toHaveLength(drawn.regions.length);
      for (const [at, region] of drawn.regions.entries()) {
        const line = lines[at];
        expect(line && inside(line, shown), `${picture}'s ${region.colour} line, inside it`).toBe(
          true,
        );
        expect(
          line && overlap(line, regionOnPage(region, drawn, shown)),
          `${picture}'s ${region.colour} line, over its region`,
        ).toBe(true);
      }
    }
  });

  test('boxes whose regions lie too close are moved apart, within the picture, and again when it narrows', async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    // Three bands 3 screen pixels apart: boxes as tall as their text, each on its band, would cover each other.
    const page = await loadPictures(app, ui, picturesPage('crowded', run));
    expect((await placesOf(page, '#first')).picture.width).toBe(160);
    await translatePictures(ui);
    expect(await overlayTexts(page)).toEqual([['hello', 'world', 'cat']]);
    expect(await faultsOf(page, '#first')).toEqual([]);

    // Narrower still: the boxes are laid out again.
    await page.locator('#first').evaluate((picture) => {
      (picture as HTMLElement).style.width = '130px';
    });
    await expect.poll(async () => (await placesOf(page, '#first')).picture.width).toBe(130);
    await twoFrames(page);
    await expect.poll(() => faultsOf(page, '#first')).toEqual([]);
    expect(await overlayTexts(page)).toEqual([['hello', 'world', 'cat']]);
  });

  test('a canvas the page drew is read, from "Translate page…" on a page whose language Oriel cannot tell', async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    const page = await loadPictures(app, ui, picturesPage('canvas', run));
    await expect.poll(() => phaseOf(ui)).toBe('none');
    await expect(translateAction(ui)).toHaveCount(0);

    await chooseMenuItem(app, 'page.translate');
    const popup = popupOf(ui);
    await expect(popup).toContainText('Oriel cannot tell which language this page is in.');
    await popup.getByRole('button', { name: TRANSLATE_PICTURES, exact: true }).click();
    await untilPictures(ui, 'done');
    expect(await overlaysOf(page)).toEqual([
      { after: 'drawn', lang: 'en', lines: ['hello', 'world', 'cat'] },
    ]);
    // The toolbar's action stays while the tab's pictures are read.
    await closePopup(ui);
    await expect(translateAction(ui)).toBeVisible();
  });

  test('under the strictest policy a page shows the lines all the same, each over its region', async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    const page = await loadPictures(app, ui, picturesPage('strict', run));
    await translatePictures(ui);
    expect(await overlayTexts(page)).toEqual([['hello', 'world', 'cat']]);

    // Placed by the overlay's own styles, which the page's policy did not keep out: unstyled, the lines would
    // follow the picture instead of lying over it.
    const three = await drawingOf('three');
    const places = await placesOf(page, '#first');
    expect(places.host && overlap(places.host, places.picture)).toBe(true);
    for (const [at, region] of three.regions.entries()) {
      const line = places.lines[at];
      expect(
        line && overlap(line, regionOnPage(region, three, places.picture)),
        `the ${region.colour} line`,
      ).toBe(true);
    }
  });

  test("markup in a picture's text is shown as text", async ({ app, ui, run }) => {
    await downloadJapanese(ui);
    const page = await loadPictures(app, ui, picturesPage('markup', run));
    await translatePictures(ui);
    expect(await overlayTexts(page)).toEqual([['<b>cat</b>']]);
    // Nowhere an element made of it, in the overlay or in the page.
    await expect(page.locator('b')).toHaveCount(0);
  });

  test('"Show original" takes every box away, with the text\'s translation, from the popup and from the menu', async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    const page = await loadPictures(app, ui, picturesPage('own', run));
    await pressInPopup(ui, 'Translate');
    await untilPhase(ui, 'translated');
    await expect(page.locator('#cat')).toHaveText('cat、hello、world。');
    await translatePictures(ui);
    await expect(overlayHosts(page)).toHaveCount(2);

    // One "Show original" for the text and the pictures together.
    const popup = await showPopup(ui);
    await expect(popup.getByRole('button', { name: 'Show original' })).toHaveCount(1);
    await popup.getByRole('button', { name: 'Show original' }).click();
    await expect(overlayHosts(page)).toHaveCount(0);
    await expect(page.locator('#cat')).toHaveText('猫、こんにちは、世界。');
    await expect.poll(() => picturesOf(ui)).toEqual(NO_PICTURES);
    await untilPhase(ui, 'offered');
    await closePopup(ui);

    // Again, and back through the application menu this time.
    await translatePictures(ui);
    await expect(overlayHosts(page)).toHaveCount(2);
    await closePopup(ui);
    await chooseMenuItem(app, 'page.showOriginal');
    await expect(overlayHosts(page)).toHaveCount(0);
    await expect.poll(() => picturesOf(ui)).toEqual(NO_PICTURES);
  });

  test('thirty pictures are read twenty-four at a press, and the next press reads the rest', async ({
    app,
    ui,
    run,
  }) => {
    test.setTimeout(90_000);
    await downloadJapanese(ui);
    const page = await loadPictures(app, ui, picturesPage('many', run));
    await translatePictures(ui);
    expect(await picturesOf(ui)).toEqual({
      phase: 'done',
      from: 'ja',
      done: 24,
      total: 24,
      lines: 24,
      skipped: 0,
      more: true,
      problem: null,
      part: null,
    });
    await expect(overlayHosts(page)).toHaveCount(24);
    const popup = await showPopup(ui);
    await expect(popup).toContainText(
      'This page has more pictures. Press again to read the next ones.',
    );

    // The pictures with a box are not read again; the lines of both runs add up.
    await popup.getByRole('button', { name: TRANSLATE_PICTURES, exact: true }).click();
    await expect
      .poll(() => picturesOf(ui), FETCH)
      .toEqual({
        phase: 'done',
        from: 'ja',
        done: 6,
        total: 6,
        lines: 30,
        skipped: 0,
        more: false,
        problem: null,
        part: null,
      });
    expect((await overlaysOf(page)).map((overlay) => overlay.after)).toEqual(
      Array.from({ length: 30 }, (_, index) => `many-${index + 1}`),
    );
    await expect(await showPopup(ui)).not.toContainText('This page has more pictures.');
  });

  test('a page without a picture large enough to read says so', async ({ app, ui, run }) => {
    await downloadJapanese(ui);
    const page = await loadPictures(app, ui, picturesPage('empty', run));
    await translatePictures(ui);
    expect(await picturesOf(ui)).toMatchObject({ done: 0, total: 0, lines: 0, more: false });
    await expect(await showPopup(ui)).toContainText(
      'Oriel found no pictures to read on this page. If some are still loading, press again.',
    );
    await expect(overlayHosts(page)).toHaveCount(0);
  });

  test('going to another page in the middle of a run writes nothing into the next page', async ({
    app,
    ui,
    run,
  }) => {
    test.setTimeout(90_000);
    await downloadJapanese(ui);
    await loadPictures(app, ui, picturesPage('slow', run));
    await pressInPopup(ui, TRANSLATE_PICTURES);
    // Some pictures are read, and more are on their way: each takes 1.5 seconds.
    await expect
      .poll(async () => {
        const now = await picturesOf(ui);
        return now.phase === 'working' && now.done > 0 && now.done < now.total;
      }, FETCH)
      .toBe(true);
    await expect(await showPopup(ui)).toContainText(/Reading picture [1-6] of 6…/);
    await expect(popupOf(ui).getByRole('button', { name: 'Show original' })).toBeVisible();
    await closePopup(ui);

    const next = await loadPictures(app, ui, picturesPage('own', run));
    // Longer than the picture the reader was at takes.
    await pause(4_000);
    await expect(overlayHosts(next)).toHaveCount(0);
    expect(await picturesOf(ui)).toEqual(NO_PICTURES);

    // The next page is read as ever.
    await translatePictures(ui);
    expect(await overlayTexts(next)).toEqual(OWN_READ);
  });

  test('a reader view that is ended in the middle stops the run, and the next run reads the rest', async ({
    app,
    ui,
    run,
  }) => {
    test.setTimeout(90_000);
    await downloadJapanese(ui);
    const page = await loadPictures(app, ui, picturesPage('slow', run));
    await pressInPopup(ui, TRANSLATE_PICTURES);
    await expect
      .poll(async () => {
        const now = await picturesOf(ui);
        return now.phase === 'working' && now.done > 0;
      }, FETCH)
      .toBe(true);
    const first = await runningReader(app);

    await endReader(app);
    await expect
      .poll(() => picturesOf(ui), FETCH)
      .toMatchObject({ phase: 'failed', problem: 'reader', lines: 0 });
    // A run that fails takes every box it put on the page away.
    await expect(overlayHosts(page)).toHaveCount(0);
    const popup = await showPopup(ui);
    await expect(popup).toContainText('Reading the pictures stopped.');

    // Once is no reason to leave the site alone: a new view reads the pictures again.
    await popup.getByRole('button', { name: 'Try pictures again' }).click();
    await untilPictures(ui, 'done', 60_000);
    expect(await overlayTexts(page)).toEqual(Array.from({ length: 6 }, () => ['cat']));
    expect((await picturesOf(ui)).lines).toBe(6);
    expect(await runningReader(app)).not.toBe(first);
  });

  test('a reader that fails twice on a site leaves that site alone until the next start', async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    const crash = await loadPictures(app, ui, picturesPage('crash', run));
    await pressInPopup(ui, TRANSLATE_PICTURES);
    await expect
      .poll(() => picturesOf(ui), FETCH)
      .toMatchObject({ phase: 'failed', problem: 'reader' });
    const popup = await showPopup(ui);
    await expect(popup).toContainText('Reading the pictures stopped.');

    await popup.getByRole('button', { name: 'Try pictures again' }).click();
    await expect
      .poll(() => picturesOf(ui), FETCH)
      .toMatchObject({ phase: 'failed', problem: 'site' });
    const twice = await showPopup(ui);
    await expect(twice).toContainText(
      'Translating pictures stopped twice on this site. It stays off here until Oriel is started again.',
    );
    await expect(twice.getByRole('button', { name: /pictures/ })).toHaveCount(0);
    await closePopup(ui);
    await expect(overlayHosts(crash)).toHaveCount(0);

    // Another page of the site is refused at the press.
    const own = await loadPictures(app, ui, picturesPage('own', run));
    await pressInPopup(ui, TRANSLATE_PICTURES);
    await expect
      .poll(() => picturesOf(ui), FETCH)
      .toMatchObject({ phase: 'failed', problem: 'site' });
    await expect(overlayHosts(own)).toHaveCount(0);
    await closePopup(ui);

    // Another site is read as ever.
    const other = await loadPictures(app, ui, picturesPage('own', run, OTHER_SITE));
    await translatePictures(ui);
    expect(await overlayTexts(other)).toEqual(OWN_READ);
  });

  test('a site the text engine stopped for twice is offered no pictures, and main refuses them there', async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    await download(ui, 'de');
    await load(app, ui, TRANSLATE.crash);
    await pressInPopup(ui, 'Translate');
    await expect
      .poll(() => translationOf(ui), FETCH)
      .toMatchObject({ phase: 'failed', problem: 'engine' });
    await (await showPopup(ui)).getByRole('button', { name: 'Try again' }).click();
    await expect
      .poll(() => translationOf(ui), FETCH)
      .toMatchObject({ phase: 'failed', problem: 'site' });
    // Where the text's part says so, the pictures' part offers nothing either, though the reader is here.
    const twice = await showPopup(ui);
    await expect(twice).toContainText('Translation stopped twice on this site.');
    await expect(twice.getByRole('button')).toHaveCount(0);
    await closePopup(ui);

    // A new document of the site, with pictures: its window's UI asks main itself, and main refuses.
    const page = await loadPictures(app, ui, picturesPage('own', run));
    await expect
      .poll(() => translationOf(ui), FETCH)
      .toMatchObject({ phase: 'failed', problem: 'site' });
    const tab = (await slice(ui, 'tabs')).activeId ?? '';
    await invoke(ui, 'pictures:translate', { id: tab, from: 'ja' });
    await expect
      .poll(() => picturesOf(ui), FETCH)
      .toEqual({ ...NO_PICTURES, phase: 'failed', from: 'ja', problem: 'site' });
    // The popup says it once, in the text's part; the pictures' part adds nothing to it (U1's `3052bda`).
    const popup = await showPopup(ui);
    await expect(popup).toContainText(
      'Translation stopped twice on this site. It stays off here until Oriel is started again.',
    );
    await expect(popup).not.toContainText('Translating pictures stopped twice');
    await expect(popup.getByRole('button')).toHaveCount(0);
    await expect(overlayHosts(page)).toHaveCount(0);
    // No picture reached a reader: no reader view was ever made.
    expect(await readerPid(app)).toBeNull();
  });

  test('"Download Japanese and its picture reader and translate pictures" fetches the pinned files, then reads', async ({
    app,
    ui,
    profile,
    packRun,
    readerRun,
    run,
  }) => {
    const page = await loadPictures(app, ui, picturesPage('own', run));
    const popup = await showPopup(ui);
    // Looking at a page fetches nothing. Neither part is here, and the one button names both.
    expect(await readerRequests(readerRun)).toEqual([]);
    await expect(popup.getByRole('button', { name: /pictures/ })).toHaveCount(1);
    await popup.getByRole('button', { name: DOWNLOAD_BOTH }).click();
    await untilPictures(ui, 'done');
    expect(await overlayTexts(page)).toEqual(OWN_READ);

    // The reader's four files and the language's three, each once.
    expect(await readerFilesAskedFor(readerRun)).toEqual(READER_FILES);
    expect(await packsAskedFor(packRun)).toEqual([
      'ja-en.lex.zst',
      'ja-en.model.zst',
      'ja-en.vocab.zst',
    ]);
    // The language's files under Oriel's own name alone, the reader's under Chrome's.
    for (const request of await packRequests(packRun)) {
      expect(request.userAgent, request.path).toMatch(ORIEL_NAME);
    }
    for (const request of await readerRequests(readerRun)) {
      expect(asChrome(request.userAgent), `${request.path}: ${request.userAgent}`).toBe(true);
    }
    expect((await readerOf(ui))?.files).toEqual({ kind: 'ready' });
    // Kept under their pins, and what each hashed to is written down.
    const info = await readerInfo();
    expect(readerFilesOf(profile)).toEqual(READER_FILES);
    for (const each of Object.values(info)) {
      expect(sha256Of(path.join(picturesFolder(profile), each.file)), each.file).toBe(each.sha256);
    }
    await expect
      .poll(() => Object.keys(info).every((id) => picturesDocumentOf(profile)?.includes(id)))
      .toBe(true);
  });

  test('Settings lists the reader, downloads it and removes it', async ({
    app,
    ui,
    profile,
    readerRun,
    run,
  }) => {
    const section = await translationSettings(ui);
    await expect(section).toContainText(
      'Oriel reads text in pictures with models on this computer.',
    );
    const japanese = readerRow(section, 'Japanese');
    await expect(japanese).toContainText('Not downloaded');
    expect(await readerRequests(readerRun)).toEqual([]);

    await japanese
      .getByRole('button', { name: 'Download the picture reader for Japanese', exact: true })
      .click();
    await expect(japanese).toContainText('On this computer', FETCH);
    expect(await readerFilesAskedFor(readerRun)).toEqual(READER_FILES);
    expect(readerFilesOf(profile)).toEqual(READER_FILES);

    // Remove asks first.
    await japanese
      .getByRole('button', { name: 'Remove the picture reader for Japanese', exact: true })
      .click();
    const sure = ui.getByRole('alertdialog');
    await expect(sure).toContainText('Remove the picture reader for Japanese?');
    await sure.getByRole('button', { name: 'Remove' }).click();
    await expect(japanese).toContainText('Not downloaded');
    expect((await readerOf(ui))?.files).toEqual({ kind: 'absent' });
    await expect.poll(() => readerFilesOf(profile)).toEqual([]);

    // A page of pictures offers the download again: the language's files were never fetched, so both.
    await openInNewTab(app, ui, picturesPage('own', run));
    await expect((await showPopup(ui)).getByRole('button', { name: DOWNLOAD_BOTH })).toBeVisible();
  });

  test('a private window offers no download and fetches nothing, even when its UI asks main itself', async ({
    app,
    ui,
    profile,
    packRun,
    readerRun,
    run,
  }) => {
    test.setTimeout(90_000);
    const privateUi = await openPrivateWindow(app, ui);
    expect((await slice(privateUi, 'languages')).canChange).toBe(false);
    await loadPictures(app, privateUi, `${picturesPage('own', run)}&window=private`);
    const popup = await showPopup(privateUi);
    // Neither part is here: the popup names the first that main would fetch, the language.
    await expect(popup).toContainText(
      'Pictures in Japanese cannot be read here: Japanese is not on this computer. A private window downloads nothing.',
    );
    await expect(popup.getByRole('button', { name: /pictures/ })).toHaveCount(0);
    await closePopup(privateUi);

    // Asked through the private window's own bridge: nothing is fetched, and the tab is told why.
    const { activeId } = await slice(privateUi, 'tabs');
    await invoke(privateUi, 'readers:download', { from: 'ja' });
    await invoke(privateUi, 'pictures:translate', { id: activeId ?? '', from: 'ja' });
    await expect
      .poll(() => picturesOf(privateUi), FETCH)
      .toMatchObject({ phase: 'failed', problem: 'files', part: 'language' });
    // Long enough for a download to ask the site.
    await pause(1_500);
    expect(await readerRequests(readerRun)).toEqual([]);
    expect(await packRequests(packRun)).toEqual([]);
    expect((await readerOf(ui))?.files).toEqual({ kind: 'absent' });
    expect(picturesDocumentOf(profile)).toBeNull();

    // With the language's files fetched in the other window, the popup names the reader.
    await download(ui, 'ja');
    await loadPictures(app, privateUi, `${picturesPage('own', run)}&window=private&language=1`);
    const languageHere = await showPopup(privateUi);
    await expect(languageHere).toContainText(
      'Pictures in Japanese cannot be read here: the picture reader is not on this computer. A private window downloads nothing.',
    );
    await expect(languageHere.getByRole('button', { name: /pictures/ })).toHaveCount(0);
    await closePopup(privateUi);

    // Fetched in the other window, the files are there for this one too.
    await downloadReader(ui);
    const again = await loadPictures(
      app,
      privateUi,
      `${picturesPage('own', run)}&window=private&again=1`,
    );
    await translatePictures(privateUi);
    expect(await overlayTexts(again)).toEqual(OWN_READ);

    // And the private window takes nothing away.
    await invoke(privateUi, 'readers:remove', { from: 'ja' });
    await invoke(privateUi, 'readers:cancel', { from: 'ja' });
    await pause(1_500);
    expect((await readerOf(ui))?.files).toEqual({ kind: 'ready' });
    expect(readerFilesOf(profile)).toEqual(READER_FILES);
  });

  test("a window's UI cannot read the pictures of another window's tab, or take its boxes away", async ({
    app,
    ui,
    run,
  }) => {
    await downloadJapanese(ui);
    const other = await openOtherWindow(app, ui);
    const page = await loadPictures(app, other, `${picturesPage('own', run)}&window=other`);
    const tab = (await slice(other, 'tabs')).activeId ?? '';

    // Asked by the first window's UI, straight through its bridge.
    await invoke(ui, 'pictures:translate', { id: tab, from: 'ja' });
    await pause(1_500);
    expect(await picturesOf(other)).toEqual(NO_PICTURES);
    await expect(overlayHosts(page)).toHaveCount(0);

    // Read in its own window, they stay when the first window asks for the original.
    await translatePictures(other);
    await invoke(ui, 'translation:show-original', { id: tab });
    await pause(1_500);
    expect((await picturesOf(other)).phase).toBe('done');
    await expect(overlayHosts(page)).toHaveCount(2);
  });

  test('the reader view keeps its rules: its own process and session, sandboxed, under its policy, going nowhere', async ({
    app,
    ui,
    run,
  }) => {
    test.setTimeout(90_000);
    await downloadJapanese(ui);
    const own = picturesPage('own', run);
    const page = await loadPictures(app, ui, own);

    // A tab loads the reader's page neither from the address bar nor from a page.
    const { activeId } = await slice(ui, 'tabs');
    await invoke(ui, 'nav:go', { id: activeId ?? '', url: READER_PAGE });
    await page.evaluate((address) => {
      location.href = address;
    }, READER_PAGE);
    await pause(1_500);
    expect(await contentsAt(app, READER_VIEW)).toBe(0);
    expect((await slice(ui, 'tabs')).tabs.find((tab) => tab.id === activeId)?.url).toBe(own);

    // The text is translated too, so that the engine view runs beside the reader view.
    await pressInPopup(ui, 'Translate');
    await untilPhase(ui, 'translated');
    await translatePictures(ui);
    const reader = await readerContentsId(app);
    expect(reader).not.toBeNull();
    expect(await contentsAt(app, READER_VIEW)).toBe(1);
    expect(await readerPreferences(app)).toEqual({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    });
    expect(await sessionsApart(app, ENGINE, own)).toEqual({
      apart: true,
      ownSession: true,
      inMemory: true,
      ownProcess: true,
    });

    // Its session serves its three names under the engine's policy, and nothing else: not the binary, not the
    // engine's page. The engine's session serves none of the reader's.
    const served = await servedBy(app, READER_VIEW, [
      READER_PAGE,
      'oriel://reader/reader.js',
      'oriel://reader/ort.js',
      'oriel://reader/ort.wasm',
      'oriel://engines/engine.html',
    ]);
    expect(served.map((answer) => answer.status)).toEqual([200, 200, 200, 404, 404]);
    const [enginePage] = await servedBy(app, ENGINE, ['oriel://engines/engine.html']);
    expect(enginePage?.policy).toBeTruthy();
    expect(served[0]?.policy).toBe(enginePage?.policy);
    expect(
      (await servedBy(app, ENGINE, [READER_PAGE, 'oriel://reader/reader.js'])).map(
        (answer) => answer.status,
      ),
    ).toEqual([404, 404]);

    // Addresses on the fixture site in a run of their own, which the site records and nothing else asks for.
    const elsewhere = newReaderRun();
    const at = (file: string): string => JSON.stringify(`${SITE}/readers/${elsewhere}/${file}`);
    expect(await inReader(app, '[typeof process, typeof require]')).toEqual([
      'undefined',
      'undefined',
    ]);
    expect(
      await inReader(
        app,
        `(() => { try { eval('1'); return 'ran'; } catch (error) { return error.name; } })()`,
      ),
    ).toBe('EvalError');
    expect(
      await inReader(
        app,
        `fetch(${at('ja.vocab.txt')}).then(() => 'fetched', (error) => error.name)`,
      ),
    ).toBe('TypeError');
    expect(
      await inReader(
        app,
        `new Promise((answer) => {
          try {
            const worker = new Worker('reader.js', { type: 'module' });
            worker.onerror = () => answer('refused');
            worker.onmessage = () => answer('ran');
            setTimeout(() => answer('no answer'), 3000);
          } catch {
            answer('refused');
          }
        })`,
      ),
    ).toBe('refused');
    expect(
      await inReader(
        app,
        `navigator.permissions.query({ name: 'geolocation' }).then((status) => status.state)`,
      ),
    ).toBe('denied');
    const allContents = (): Promise<number> =>
      app.evaluate(({ webContents }) => webContents.getAllWebContents().length);
    const before = await allContents();
    expect(await inReader(app, `String(window.open(${at('ja.detector.onnx')}))`)).toBe('null');

    // Sent elsewhere, the page stays the same document at the same address.
    await inReader(
      app,
      `globalThis.orielStayed = true; location.href = ${at('ja.encoder.onnx')}; 'sent'`,
    );
    await pause(1_500);
    expect(
      await inReader(
        app,
        '[location.href, globalThis.orielStayed === true, document.documentElement.dataset.state]',
      ),
    ).toEqual([READER_PAGE, true, 'ready']);
    expect(await allContents()).toBe(before);
    expect(await readerContentsId(app)).toBe(reader);
    expect(await readerRequests(elsewhere)).toEqual([]);

    // And it still reads.
    const again = await loadPictures(app, ui, `${own}&again=1`);
    await translatePictures(ui);
    expect(await overlayTexts(again)).toEqual(OWN_READ);
    expect(await readerContentsId(app)).toBe(reader);
  });

  test.describe('a language file with a wrong byte', () => {
    test.use({ packs: 'wrong' });

    test('fails the download before the reader is fetched, and the popup names the language', async ({
      app,
      ui,
      packRun,
      readerRun,
      run,
    }) => {
      await loadPictures(app, ui, picturesPage('own', run));
      await pressInPopup(ui, DOWNLOAD_BOTH);
      await expect
        .poll(() => picturesOf(ui), FETCH)
        .toMatchObject({ phase: 'failed', from: 'ja', problem: 'files', part: 'language' });
      const popup = await showPopup(ui);
      await expect(
        popup.getByText(
          'Japanese could not be downloaded. The files that arrived were not the right ones, so they were deleted.',
          { exact: true },
        ),
      ).toBeVisible();
      await expect(popup).not.toContainText(
        'The picture reader for Japanese could not be downloaded.',
      );

      // The language first: its files were asked for, the reader's never were.
      expect(await packsAskedFor(packRun)).toContain('ja-en.model.zst');
      expect(await readerRequests(readerRun)).toEqual([]);
      expect((await readerOf(ui))?.files.kind).toBe('absent');
    });
  });

  test.describe('a reader file with a wrong byte', () => {
    test.use({ readers: 'wrong' });

    test('is refused, and kept nowhere', async ({ app, ui, profile, run }) => {
      await download(ui, 'ja');
      await loadPictures(app, ui, picturesPage('own', run));
      await pressInPopup(ui, DOWNLOAD_READER);
      await expect
        .poll(() => picturesOf(ui), FETCH)
        .toMatchObject({ phase: 'failed', problem: 'files', part: 'reader' });
      const popup = await showPopup(ui);
      await expect(popup).toContainText(
        'The picture reader for Japanese could not be downloaded. The files that arrived were not the right ones, so they were deleted.',
      );
      await expect(popup.getByRole('button', { name: 'Try pictures again' })).toBeVisible();
      await closePopup(ui);
      expect((await readerOf(ui))?.files).toEqual({ kind: 'failed', reason: 'mismatch' });
      expect(readerFilesOf(profile)).not.toContain('ja.detector.onnx');

      const section = await translationSettings(ui);
      await expect(readerRow(section, 'Japanese')).toContainText('Download failed');
    });
  });

  test.describe('a reader download that takes its time', () => {
    test.use({ readers: 'slow' });

    test('shows its progress, and Cancel puts the tab back as it was', async ({ app, ui, run }) => {
      await download(ui, 'ja');
      await loadPictures(app, ui, picturesPage('own', run));
      await pressInPopup(ui, DOWNLOAD_READER);
      await untilPictures(ui, 'fetching');
      expect((await picturesOf(ui)).part).toBe('reader');
      const popup = await showPopup(ui);
      await expect(
        popup.getByText('Downloading the picture reader for Japanese…', { exact: true }),
      ).toBeVisible();
      await expect(
        popup.getByRole('progressbar', { name: 'Downloading the picture reader for Japanese' }),
      ).toBeVisible();

      await popup.getByRole('button', { name: 'Cancel download' }).click();
      await untilPictures(ui, 'none');
      expect((await readerOf(ui))?.files.kind).toBe('absent');
      await expect(
        (await showPopup(ui)).getByRole('button', { name: DOWNLOAD_READER }),
      ).toBeVisible();
    });
  });

  test('"Download Japanese and translate pictures" fetches only the language\'s files where the reader is here', async ({
    app,
    ui,
    packRun,
    readerRun,
    run,
  }) => {
    await downloadReader(ui);
    const asked = (await readerRequests(readerRun)).length;
    const page = await loadPictures(app, ui, picturesPage('own', run));
    const popup = await showPopup(ui);
    await expect(popup.getByRole('button', { name: /pictures/ })).toHaveCount(1);
    await popup.getByRole('button', { name: DOWNLOAD_LANGUAGE }).click();
    await untilPictures(ui, 'done');
    expect(await overlayTexts(page)).toEqual(OWN_READ);
    expect(await packsAskedFor(packRun)).toEqual([
      'ja-en.lex.zst',
      'ja-en.model.zst',
      'ja-en.vocab.zst',
    ]);
    // Nothing of the reader's is fetched again.
    expect(await readerRequests(readerRun)).toHaveLength(asked);
  });

  test.describe('a language download that takes its time', () => {
    test.use({ packs: 'slow' });

    test('says the reader comes next, names the language on its bar, and Cancel stops before the reader', async ({
      app,
      ui,
      readerRun,
      run,
    }) => {
      await loadPictures(app, ui, picturesPage('own', run));
      await pressInPopup(ui, DOWNLOAD_BOTH);
      await untilPictures(ui, 'fetching');
      expect((await picturesOf(ui)).part).toBe('language');
      const popup = await showPopup(ui);
      await expect(
        popup.getByText('Downloading Japanese… The picture reader for Japanese comes next.', {
          exact: true,
        }),
      ).toBeVisible();
      await expect(popup.getByRole('progressbar', { name: 'Downloading Japanese' })).toBeVisible();

      await popup.getByRole('button', { name: 'Cancel download' }).click();
      await untilPictures(ui, 'none');
      expect((await readerOf(ui))?.files.kind).toBe('absent');
      expect(await readerRequests(readerRun)).toEqual([]);
      await expect(
        (await showPopup(ui)).getByRole('button', { name: DOWNLOAD_BOTH }),
      ).toBeVisible();
    });
  });

  test.describe('language files the server refuses', () => {
    test.use({ packs: 'refused' });

    test("are asked for once each, under Oriel's own name, and the popup says why within seconds", async ({
      app,
      ui,
      packRun,
      readerRun,
      run,
    }) => {
      await loadPictures(app, ui, picturesPage('own', run));
      const started = Date.now();
      await pressInPopup(ui, DOWNLOAD_BOTH);
      await expect
        .poll(() => picturesOf(ui), { timeout: REFUSED_WITHIN_MS })
        .toMatchObject({ phase: 'failed', from: 'ja', problem: 'files', part: 'language' });
      const popup = await showPopup(ui);
      await expect(
        popup.getByText('Japanese could not be downloaded. The server would not give the files.', {
          exact: true,
        }),
      ).toBeVisible({ timeout: REFUSED_WITHIN_MS });
      expect(Date.now() - started).toBeLessThan(REFUSED_WITHIN_MS);
      await expect(popup.getByRole('button', { name: 'Try pictures again' })).toBeVisible();

      const requests = await packRequests(packRun);
      expect(requests.length).toBeGreaterThan(0);
      expect(askedTwice(requests)).toEqual([]);
      for (const request of requests) {
        expect(request.userAgent, request.path).toMatch(ORIEL_NAME);
      }
      // The reader comes after the language, and is never asked for.
      expect(await readerRequests(readerRun)).toEqual([]);
      expect((await readerOf(ui))?.files.kind).toBe('absent');
    });
  });

  test.describe("a reader's files the server refuses", () => {
    test.use({ readers: 'refused' });

    test("are asked for once each, under Chrome's name, and the popup names the reader and why", async ({
      app,
      ui,
      readerRun,
      run,
    }) => {
      await download(ui, 'ja');
      await loadPictures(app, ui, picturesPage('own', run));
      const started = Date.now();
      await pressInPopup(ui, DOWNLOAD_READER);
      await expect
        .poll(() => picturesOf(ui), { timeout: REFUSED_WITHIN_MS })
        .toMatchObject({ phase: 'failed', from: 'ja', problem: 'files', part: 'reader' });
      const popup = await showPopup(ui);
      await expect(
        popup.getByText(
          'The picture reader for Japanese could not be downloaded. The server would not give the files.',
          { exact: true },
        ),
      ).toBeVisible({ timeout: REFUSED_WITHIN_MS });
      expect(Date.now() - started).toBeLessThan(REFUSED_WITHIN_MS);
      expect((await readerOf(ui))?.files).toEqual({ kind: 'failed', reason: 'refused' });

      const requests = await readerRequests(readerRun);
      expect(requests.length).toBeGreaterThan(0);
      expect(askedTwice(requests)).toEqual([]);
      for (const request of requests) {
        expect(asChrome(request.userAgent), `${request.path}: ${request.userAgent}`).toBe(true);
      }

      const section = await translationSettings(ui);
      await expect(readerRow(section, 'Japanese')).toContainText(
        'The server would not give the files.',
      );
    });
  });

  test.describe("a server that answers only Oriel's own name, as Mozilla's does", () => {
    test.use({ packs: 'mozilla' });

    test("gives the language's files, and the reader is fetched as Chrome", async ({
      app,
      ui,
      packRun,
      readerRun,
      run,
    }) => {
      const page = await loadPictures(app, ui, picturesPage('own', run));
      await pressInPopup(ui, DOWNLOAD_BOTH);
      await untilPictures(ui, 'done');
      expect(await overlayTexts(page)).toEqual(OWN_READ);
      expect(await packsAskedFor(packRun)).toEqual([
        'ja-en.lex.zst',
        'ja-en.model.zst',
        'ja-en.vocab.zst',
      ]);
      expect(
        (await packRequests(packRun)).every((each) => ORIEL_NAME.test(each.userAgent ?? '')),
      ).toBe(true);
      expect((await readerRequests(readerRun)).every((each) => asChrome(each.userAgent))).toBe(
        true,
      );
    });
  });
});

/**
 * The reader that ships: ONNX Runtime as WebAssembly, in its view and under its policy, with the fixture's small
 * files, which are no model. It must start (its self-test is what stands behind `ready`), refuse the files, and
 * leave Oriel as it was. This is the test of the real ONNX Runtime under the reader's policy on every system CI
 * runs.
 */
test.describe('the real reader', () => {
  test.use({ engine: 'real' });

  test('starts under its policy, stops at files that are no model, and Oriel goes on', async ({
    app,
    ui,
    run,
  }) => {
    test.setTimeout(120_000);
    const seen = await watchReader(app);
    await downloadJapanese(ui);
    const page = await loadPictures(app, ui, picturesPage('own', run));
    await pressInPopup(ui, TRANSLATE_PICTURES);

    await expect
      .poll(() => picturesOf(ui), { timeout: 90_000 })
      .toMatchObject({ phase: 'failed', problem: 'reader' });
    // The reader started: it was the files that it could not load.
    expect(await seen()).toContain('ready');
    await expect(await showPopup(ui)).toContainText('Reading the pictures stopped.');
    await closePopup(ui);
    await expect(overlayHosts(page)).toHaveCount(0);

    // The browser goes on: another page loads and shows, and a new tab opens.
    const english = await load(app, ui, TRANSLATE.english);
    await expect(english.locator('h1')).toHaveText('Hello world');
    await invoke(ui, 'tab:new', { url: `${TRANSLATE.english}?tab=2` });
    await expect.poll(async () => (await slice(ui, 'tabs')).tabs.length).toBe(2);
  });
});
