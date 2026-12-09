import type { ElectronApplication, Page } from '@playwright/test';
import { load } from '../support/ai';
import { expect, launchApp, test as base } from '../support/app';
import {
  closePopup,
  download,
  langOf,
  languageCatalogueFor,
  markupOf,
  newPackRun,
  phaseOf,
  popupOf,
  TRANSLATE,
  translateFromPopup,
  untilPhase,
} from '../support/translation';

/**
 * Translation from the menu of a right-click in a web page: "Translate page…" opens the toolbar's popup, as the
 * application menu's row does, and "Show original" puts the page's text back while Oriel's is in it. The engine
 * is the one that answers by rule, and the language files are the fixture site's (`e2e/specs/translation.spec.ts`).
 */

const test = base.extend<{ run: string }>({
  run: async ({}, use) => {
    await use(newPackRun());
  },
  app: async ({ profile, run }, use) => {
    const app = await launchApp(profile, {
      ...(await languageCatalogueFor(profile, run)),
      ORIEL_TRANSLATION_ENGINE: 'scripted',
    });
    await use(app);
    await app.close();
  },
});

/** A page menu as the main process built it. */
interface CaughtMenu {
  readonly labels: readonly string[];
}

/** What the main process keeps of the menus it was to show. */
interface MenuScope {
  menus: unknown[];
  caught: CaughtMenu[];
  mainErrors: string[];
}

interface ChoosableMenu {
  readonly items: readonly { readonly label: string; click(): void }[];
}

/**
 * A native menu cannot be driven from a test, and on a locked screen it would never close. So the main process
 * keeps each page menu it builds instead of showing it, as in `downloads.spec.ts`: its labels can be read, and an
 * item can be chosen. Errors the main process does not catch are collected from now on.
 */
async function catchMenus(app: ElectronApplication): Promise<{
  /** Waits for the next menu. */
  next(): Promise<CaughtMenu>;
  /** Chooses an item of the menu caught last. */
  choose(label: string): Promise<void>;
  errors(): Promise<string[]>;
}> {
  await app.evaluate(({ Menu }) => {
    const scope = globalThis as unknown as MenuScope;
    scope.menus = [];
    scope.caught = [];
    scope.mainErrors = [];
    process.on('uncaughtException', (error) => scope.mainErrors.push(String(error)));
    process.on('unhandledRejection', (error) => scope.mainErrors.push(String(error)));
    Menu.prototype.popup = function (this: typeof Menu.prototype) {
      scope.menus.push(this);
      scope.caught.push({
        labels: this.items.map((item) => (item.type === 'separator' ? '-' : item.label)),
      });
    };
  });
  let seen = 0;
  const caught = (): Promise<CaughtMenu[]> =>
    app.evaluate(() => (globalThis as unknown as MenuScope).caught);
  return {
    async next() {
      await expect.poll(async () => (await caught()).length).toBe(seen + 1);
      const menu = (await caught())[seen];
      seen += 1;
      if (!menu) {
        throw new Error('No page menu was built.');
      }
      return menu;
    },
    choose: (label) =>
      app.evaluate((_electron, wanted) => {
        const menu = (globalThis as unknown as MenuScope).menus.at(-1) as ChoosableMenu | undefined;
        const item = menu?.items.find((each) => each.label === wanted);
        if (!item) {
          throw new Error(`The page menu has no item "${wanted}".`);
        }
        item.click();
      }, label),
    errors: () => app.evaluate(() => (globalThis as unknown as MenuScope).mainErrors),
  };
}

/** Right-clicks a part of the page where nothing is: below everything it holds. */
async function rightClickNothing(page: Page): Promise<void> {
  const height = await page.evaluate(() => innerHeight);
  await page.mouse.click(4, height - 4, { button: 'right' });
}

test.describe('translation in the page menu', () => {
  test('"Translate page…" opens the popup, and "Show original" is there once the page is translated and puts its text back', async ({
    app,
    ui,
  }) => {
    await download(ui, 'de');
    const menus = await catchMenus(app);
    const page = await load(app, ui, TRANSLATE.german);
    await expect.poll(() => phaseOf(ui)).toBe('offered');
    const original = await markupOf(page);

    // The page's own items, and the group of translation after them.
    await rightClickNothing(page);
    const offered = await menus.next();
    expect(offered.labels).toEqual([
      'Back',
      'Forward',
      'Reload',
      '-',
      'Print',
      '-',
      'Translate page…',
      '-',
      'Inspect',
    ]);

    // A link has a menu of its own, without them.
    await page.click('#link', { button: 'right' });
    const onLink = await menus.next();
    expect(onLink.labels).not.toContain('Translate page…');
    // macOS selects the word under the pointer: a selection would have a menu of its own too.
    await page.evaluate(() => getSelection()?.removeAllRanges());

    await rightClickNothing(page);
    await menus.next();
    await menus.choose('Translate page…');
    const popup = popupOf(ui);
    await expect(popup).toBeVisible();
    await expect(popup).toContainText('This page is in German.');

    await translateFromPopup(ui);
    expect(await markupOf(page)).not.toBe(original);
    await closePopup(ui);

    await rightClickNothing(page);
    const translated = await menus.next();
    expect(translated.labels.slice(-5)).toEqual([
      '-',
      'Translate page…',
      'Show original',
      '-',
      'Inspect',
    ]);
    await menus.choose('Show original');
    await untilPhase(ui, 'offered');
    expect(await markupOf(page)).toBe(original);
    expect(await langOf(page)).toBe('de');

    // Nothing of Oriel's is in the page now: the menu has nothing to put back.
    await rightClickNothing(page);
    expect((await menus.next()).labels).not.toContain('Show original');
    expect(await menus.errors()).toEqual([]);
  });
});
