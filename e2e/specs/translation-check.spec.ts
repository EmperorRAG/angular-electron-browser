import type { ElectronApplication, Page } from '@playwright/test';
import { availability, hostPids, load, prompts, replaced } from '../support/ai';
import { expect, invoke, launchApp, SITE, slice, test as base } from '../support/app';
import { CHECK_MODEL_ID, checkCatalogueFor, DOWNLOAD, modelStatus, newRun } from '../support/model';
import {
  closePopup,
  download,
  FETCH,
  languageCatalogueFor,
  newPackRun,
  openInNewTab,
  OTHER_SITE,
  phaseOf,
  showPopup,
  TRANSLATE,
  translateFromPopup,
  translationOf,
  translationSettings,
} from '../support/translation';

/**
 * The model's check of a translation: with the switch "Check translations with the model on this computer" on,
 * the sentences of a translated page that look wrong go, one at a time, to the AI host, and a correction that
 * passes main's rules is written in their place. The model is the one that answers by rule
 * (ORIEL_AI_ENGINE=scripted): under the check's form it reads the translation, and corrects `falsch` to `wrong`.
 * The engine of the translation answers by rule too, and leaves a sentence of words it does not know as it is,
 * which main's rules call doubtful: `Dieser Satz bleibt leider falsch.` is checked, and comes back as
 * `Dieser Satz bleibt leider wrong.`.
 */

const test = base.extend<{ watchEveryMs: number | null }>({
  /**
   * The time between two of the main process's questions to a host at work, whether it is there
   * (ORIEL_AI_PING_MS, which only an unpackaged Oriel takes). `null`: the usual ten seconds.
   */
  watchEveryMs: [null, { option: true }],
  app: async ({ profile, watchEveryMs }, use) => {
    const app = await launchApp(profile, {
      ...(await checkCatalogueFor(profile, newRun())),
      ORIEL_AI_ENGINE: 'scripted',
      ...(await languageCatalogueFor(profile, newPackRun())),
      ORIEL_TRANSLATION_ENGINE: 'scripted',
      ...(watchEveryMs === null ? {} : { ORIEL_AI_PING_MS: String(watchEveryMs) }),
    });
    await use(app);
    await app.close();
  },
});

const CORRECTED = 'Dieser Satz bleibt leider wrong.';
const LEFT = 'Dieser Satz bleibt leider falsch.';

/**
 * Fetches the model that may check translations and switches On-device AI on, as the person does in Settings.
 */
async function switchOn(ui: Page): Promise<void> {
  await invoke(ui, 'ai:download', { id: CHECK_MODEL_ID });
  await expect.poll(() => modelStatus(ui), DOWNLOAD).toEqual({ kind: 'ready' });
  await invoke(ui, 'settings:set', { onDeviceAi: true });
}

/** Waits until the AI host runs: a check is given to a host that is there. */
async function hostRuns(app: ElectronApplication): Promise<void> {
  await expect.poll(() => hostPids(app), { timeout: 20_000 }).toHaveLength(1);
}

/** The model fetched and on, German fetched, and the check on: what a person does in Settings. */
async function checkOn(app: ElectronApplication, ui: Page): Promise<void> {
  await switchOn(ui);
  await download(ui, 'de');
  await invoke(ui, 'settings:set', { translationCheck: true });
  await hostRuns(app);
}

/** Translates the page on show from the popup, once it is offered, and waits until it is translated. */
async function translateHere(ui: Page): Promise<void> {
  await expect.poll(() => phaseOf(ui)).toBe('offered');
  await translateFromPopup(ui);
  await closePopup(ui);
}

/** Loads `url` in the tab on show, translates it, and returns its page. */
async function translated(app: ElectronApplication, ui: Page, url: string): Promise<Page> {
  const page = await load(app, ui, url);
  await translateHere(ui);
  return page;
}

/**
 * Opens `url` in a new tab, translates it, and returns its page and the tab. A page that is to be left alone is
 * translated in a tab of its own, and looked at again once another page has had its check: a correction that
 * came late would be there by then.
 */
async function translatedInNewTab(
  app: ElectronApplication,
  ui: Page,
  url: string,
): Promise<{ readonly page: Page; readonly tab: string }> {
  const page = await openInNewTab(app, ui, url);
  const { activeId } = await slice(ui, 'tabs');
  await translateHere(ui);
  return { page, tab: activeId ?? '' };
}

test.describe("the model's check of a translation", () => {
  test('corrects a sentence that looks wrong, and the popup says what the model did', async ({
    app,
    ui,
  }) => {
    await switchOn(ui);
    await download(ui, 'de');
    // Off until the person switches it on, and Settings says what it does.
    const section = await translationSettings(ui);
    const check = section.getByRole('switch', {
      name: 'Check translations with the model on this computer',
    });
    await expect(check).not.toBeChecked();
    await expect(check).toHaveAccessibleDescription(
      /The model reads sentences that look wrong and may correct them\./,
    );
    await check.click();
    await expect.poll(async () => (await slice(ui, 'settings')).translationCheck).toBe(true);
    await hostRuns(app);

    const { page } = await translatedInNewTab(app, ui, TRANSLATE.check);
    await expect(page.locator('#wrong')).toHaveText(CORRECTED, FETCH);
    // The sentence the model found right stays as the engine wrote it, and so does what was never doubtful.
    await expect(page.locator('#fine')).toHaveText('Morgen regnet es vielleicht.');
    await expect(page.locator('#plain')).toHaveText('the house is small.');
    await expect.poll(() => translationOf(ui)).toMatchObject({ checked: 2, changed: 1 });
    await expect(await showPopup(ui)).toContainText('The model read 2 sentences and changed 1.');
    // The switch stands in for the site's permission: nobody was asked, and nothing was kept for the site.
    expect(await prompts(ui)).toEqual([]);
    expect(await slice(ui, 'sitePermissions')).toEqual({ sites: [] });
  });

  test('a sentence with a marker in it is left as it is', async ({ app, ui }) => {
    await checkOn(app, ui);
    const page = await translated(app, ui, TRANSLATE.checkMarker);
    // The other doubtful sentence of the page is corrected: the check ran.
    await expect(page.locator('#wrong')).toHaveText(CORRECTED, FETCH);
    await expect(page.locator('#marker')).toHaveText(
      'Dieser Satz <|channel> bleibt leider falsch.',
    );
  });

  test('with either switch off, no sentence goes to the model', async ({ app, ui }) => {
    await switchOn(ui);
    await download(ui, 'de');
    await hostRuns(app);
    // The check is off, as it is until the person switches it on.
    const checkOff = await translatedInNewTab(app, ui, TRANSLATE.check);
    await expect(checkOff.page.locator('#plain')).toHaveText('the house is small.');
    await expect(await showPopup(ui)).not.toContainText('The model read');
    await closePopup(ui);

    // The check on, and On-device AI off.
    await invoke(ui, 'settings:set', { translationCheck: true, onDeviceAi: false });
    await expect.poll(() => hostPids(app)).toEqual([]);
    const aiOff = await translatedInNewTab(app, ui, `${TRANSLATE.check}?ai=off`);
    await expect(aiOff.page.locator('#plain')).toHaveText('the house is small.');

    // Both on: a page is checked.
    await invoke(ui, 'settings:set', { onDeviceAi: true });
    await hostRuns(app);
    const bothOn = await translatedInNewTab(app, ui, `${TRANSLATE.check}?both=on`);
    await expect(bothOn.page.locator('#wrong')).toHaveText(CORRECTED, FETCH);

    // By now a check of the two pages before would have come back.
    for (const { page, tab } of [checkOff, aiOff]) {
      await expect(page.locator('#wrong')).toHaveText(LEFT);
      expect(await translationOf(ui, tab)).toMatchObject({ checked: 0, changed: 0 });
    }
  });

  test('a site that is blocked for the model gets no check, and another site does', async ({
    app,
    ui,
  }) => {
    await checkOn(app, ui);
    await invoke(ui, 'permissions:set', {
      origin: SITE,
      permission: 'language-model',
      setting: 'block',
    });
    const blocked = await translatedInNewTab(app, ui, TRANSLATE.check);
    await expect(blocked.page.locator('#plain')).toHaveText('the house is small.');

    const other = await translatedInNewTab(app, ui, `${OTHER_SITE}/translate/check`);
    await expect(other.page.locator('#wrong')).toHaveText(CORRECTED, FETCH);

    await expect(blocked.page.locator('#wrong')).toHaveText(LEFT);
    expect(await translationOf(ui, blocked.tab)).toMatchObject({ checked: 0, changed: 0 });
  });

  test('a page is checked for twelve sentences at most, over more than one batch', async ({
    app,
    ui,
  }) => {
    await checkOn(app, ui);
    const page = await translated(app, ui, TRANSLATE.checkLong);
    /** What the page says and what main counts, once neither changes for a second. */
    const settled = async (): Promise<string> => {
      const look = async (): Promise<string> =>
        JSON.stringify([await page.locator('p').allTextContents(), await translationOf(ui)]);
      const first = await look();
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      return first === (await look()) ? first : '';
    };
    await expect.poll(settled, FETCH).not.toBe('');

    const sentences = await page.locator('p').allTextContents();
    expect(sentences).toHaveLength(20);
    const corrected = sentences.filter((text) => /^Satz \d+ bleibt leider wrong\.$/.test(text));
    const left = sentences.filter((text) => /^Satz \d+ bleibt leider falsch\.$/.test(text));
    expect(corrected.length + left.length).toBe(20);
    const { checked, changed } = await translationOf(ui);
    expect(changed).toBeGreaterThan(0);
    expect(changed).toBe(corrected.length);
    expect(checked).toBeGreaterThanOrEqual(changed);
    expect(checked).toBeLessThanOrEqual(12);
    expect(left.length).toBeGreaterThanOrEqual(8);
  });

  test.describe('a host that hangs in a check', () => {
    // The main process gives a host at work half a minute of silence. It asks far more often here, and counts as
    // ever, so that this takes seconds.
    test.use({ watchEveryMs: 200 });

    test('is ended and counted against the site it worked for; another site still gets its answer', async ({
      app,
      ui,
    }) => {
      test.setTimeout(120_000);
      await checkOn(app, ui);
      const [first] = await hostPids(app);

      // The tests' model takes the one thread of its process over the sentence, and never gives it back.
      const page = await translated(app, ui, TRANSLATE.checkHang);
      await expect.poll(() => replaced(app, first), { timeout: 30_000 }).toBe(true);
      await expect(page.locator('#hang')).toHaveText('/hang Dieser Satz bleibt stehen.');
      const [second] = await hostPids(app);

      // Once more on the same site: from then on, that site has no model, and no check.
      await translated(app, ui, `${TRANSLATE.checkHang}?again=1`);
      await expect.poll(() => replaced(app, second), { timeout: 30_000 }).toBe(true);
      const ai = await load(app, ui, `${SITE}/ai`);
      expect(await availability(ai)).toBe('unavailable');
      const refused = await translatedInNewTab(app, ui, TRANSLATE.check);

      // Another site is checked by the host that came after.
      const other = await translatedInNewTab(app, ui, `${OTHER_SITE}/translate/check`);
      await expect(other.page.locator('#wrong')).toHaveText(CORRECTED, FETCH);
      await expect(refused.page.locator('#wrong')).toHaveText(LEFT);
      expect(await translationOf(ui, refused.tab)).toMatchObject({ checked: 0, changed: 0 });
    });
  });
});
