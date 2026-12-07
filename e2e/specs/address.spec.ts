import type { ElectronApplication, Page } from '@playwright/test';
import { expect, invoke, pageByUrl, SITE, slice, stackTop, test, UI } from '../support/app';

const HELLO = `${SITE}/hello`;
const SECOND = `${SITE}/second`;

const addressBar = (ui: Page) => ui.getByRole('combobox', { name: 'Address and search bar' });

/** Loads a fixture page in the active tab and waits until its native view is the one on top. */
async function visit(app: ElectronApplication, ui: Page, url: string): Promise<void> {
  await addressBar(ui).fill(url);
  await addressBar(ui).press('Enter');
  await pageByUrl(app, url);
  await expect.poll(() => stackTop(app)).toBe(url);
}

const activeUrl = async (ui: Page): Promise<string | undefined> => {
  const { tabs, activeId } = await slice(ui, 'tabs');
  return tabs.find((tab) => tab.id === activeId)?.url;
};

test.describe('site icons', () => {
  const ICON_PAGE = `${SITE}/icon`;
  const SERVED = /^oriel:\/\/chrome\/_favicon\/[0-9a-f]{32}$/;

  test('a tab shows its page’s icon, fetched and served by the browser itself', async ({
    app,
    ui,
    uiErrors,
  }) => {
    await visit(app, ui, ICON_PAGE);

    await expect.poll(async () => (await slice(ui, 'tabs')).tabs[0]?.favicon ?? '').toMatch(SERVED);
    // The window UI loads the icon from its own origin, and it is an image.
    const icon = ui.getByRole('tab', { name: 'Icon check' }).locator('img');
    await expect(icon).toHaveAttribute('src', SERVED);
    await expect
      .poll(() => icon.evaluate((image: HTMLImageElement) => image.naturalWidth > 0))
      .toBe(true);

    // The visit carries the icon in the history too.
    const { entries } = await invoke(ui, 'history:query', { text: '', limit: 10 });
    expect(entries.find((entry) => entry.url === ICON_PAGE)?.favicon).toMatch(SERVED);
    expect(uiErrors).toEqual([]);
  });

  test('a page without an icon shows none, and nothing breaks', async ({ app, ui, uiErrors }) => {
    await visit(app, ui, HELLO);
    await pageByUrl(app, HELLO);
    // The browser looked for /favicon.ico and found a page that says "not found".
    await expect.poll(async () => (await slice(ui, 'tabs')).tabs[0]?.loading).toBe(false);
    expect((await slice(ui, 'tabs')).tabs[0]?.favicon).toBeNull();
    expect(uiErrors).toEqual([]);
  });
});

test.describe('the address bar', () => {
  test('offers a page visited before, above the page on show, and goes there', async ({
    app,
    ui,
    uiErrors,
  }) => {
    await visit(app, ui, HELLO);
    await visit(app, ui, SECOND);

    // Part of the first page's title.
    await addressBar(ui).fill('hello fix');

    const offered = ui.getByRole('option', { name: /Hello fixture/ });
    await expect(offered).toBeVisible();
    // The list hangs over the page area, so the window UI is on top while it shows.
    await expect.poll(() => stackTop(app)).toMatch(UI);
    // What Enter does comes first: these words are a search.
    await expect(ui.getByRole('option').first()).toContainText('hello fix');

    await offered.click();

    await expect.poll(() => activeUrl(ui)).toBe(HELLO);
    await expect.poll(() => stackTop(app)).toBe(HELLO);
    expect(uiErrors).toEqual([]);
  });

  test('only an address the person entered here counts as typed in the history', async ({
    app,
    ui,
  }) => {
    // Entered in the address bar.
    await visit(app, ui, HELLO);
    // Asked for the way a link on one of Oriel's pages, a bookmark or a tile asks.
    const { activeId } = await slice(ui, 'tabs');
    await invoke(ui, 'nav:go', { id: activeId ?? '', url: SECOND });
    await pageByUrl(app, SECOND);

    const scoreOf = async (url: string): Promise<number> => {
      const index = await invoke(ui, 'history:index', undefined);
      return index.find((entry) => entry.url === url)?.score ?? 0;
    };
    // One visit each, moments ago: the typed one weighs as four visits, which doubles its score.
    await expect.poll(() => scoreOf(SECOND)).toBeGreaterThan(0);
    expect(await scoreOf(HELLO)).toBeGreaterThan(1.5 * (await scoreOf(SECOND)));
  });

  test('Escape closes the list and gives the page area back', async ({ app, ui }) => {
    await visit(app, ui, HELLO);
    await addressBar(ui).fill('hel');
    await expect(ui.getByRole('option').first()).toBeVisible();
    await expect.poll(() => stackTop(app)).toMatch(UI);

    await addressBar(ui).press('Escape');

    await expect(ui.getByRole('option')).toHaveCount(0);
    await expect.poll(() => stackTop(app)).toBe(HELLO);
  });
});
