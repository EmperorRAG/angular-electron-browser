import type { ElectronApplication, Page } from '@playwright/test';
import {
  addressBar,
  expect,
  hasFocus,
  invoke,
  pageByUrl,
  SITE,
  slice,
  stackTop,
  test,
  UI,
  writeAddress,
} from '../support/app';

const HELLO = `${SITE}/hello`;
const SECOND = `${SITE}/second`;

/** Loads a fixture page in the active tab and waits until its native view is the one on top. */
async function visit(app: ElectronApplication, ui: Page, url: string): Promise<void> {
  await writeAddress(ui, url);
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
    await writeAddress(ui, 'hello fix');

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

  test('offers another open tab, and switches to it without loading anything', async ({
    app,
    ui,
    uiErrors,
  }) => {
    await visit(app, ui, HELLO);
    await invoke(ui, 'tab:new', { url: SECOND });
    await pageByUrl(app, SECOND);
    await expect.poll(() => stackTop(app)).toBe(SECOND);
    const { tabs } = await slice(ui, 'tabs');
    const helloTab = tabs.find((tab) => tab.url === HELLO)?.id;
    // A mark in each page, which a page loaded again would not have.
    const pages = [await pageByUrl(app, HELLO), await pageByUrl(app, SECOND)];
    for (const page of pages) {
      await page.evaluate(() => document.documentElement.setAttribute('data-mark', 'kept'));
    }

    // The host of both pages.
    await writeAddress(ui, '127.0.0.1');
    const offered = ui.getByRole('option', { name: /^Switch to tab: Hello fixture/ });
    await expect(offered).toBeVisible();
    // Never the tab the address bar belongs to.
    await expect(ui.getByRole('option', { name: /^Switch to tab: Second page/ })).toHaveCount(0);

    await offered.click();

    await expect.poll(async () => (await slice(ui, 'tabs')).activeId).toBe(helloTab);
    await expect.poll(() => stackTop(app)).toBe(HELLO);
    await expect(ui.getByRole('option')).toHaveCount(0);
    // The two tabs are as they were: neither page was loaded again, and neither tab went to the other's page.
    expect((await slice(ui, 'tabs')).tabs.map((tab) => tab.url)).toEqual([HELLO, SECOND]);
    for (const page of pages) {
      expect(await page.evaluate(() => document.documentElement.getAttribute('data-mark'))).toBe(
        'kept',
      );
    }
    expect(uiErrors).toEqual([]);
  });

  test('the keyboard goes into the page of the tab switched to', async ({ app, ui, focus }) => {
    void focus;
    await visit(app, ui, HELLO);
    await invoke(ui, 'tab:new', { url: SECOND });
    await pageByUrl(app, SECOND);

    await writeAddress(ui, 'hello');
    await ui.getByRole('option', { name: /^Switch to tab: Hello fixture/ }).click();

    await expect.poll(() => activeUrl(ui)).toBe(HELLO);
    await expect.poll(() => hasFocus(app, HELLO)).toBe(true);
  });

  test('a private window is offered none of the normal window’s tabs, nor they its', async ({
    app,
    ui,
  }) => {
    await visit(app, ui, HELLO);
    await invoke(ui, 'tab:new', { url: SECOND });
    await pageByUrl(app, SECOND);

    await invoke(ui, 'command:run', { id: 'window.newPrivate' });
    const windowUis = (): Page[] => app.windows().filter((each) => UI.test(each.url()));
    await expect.poll(() => windowUis().length).toBe(2);
    const privateUi = windowUis().find((each) => each !== ui);
    if (!privateUi) {
      throw new Error('The private window did not open.');
    }
    await privateUi.waitForSelector('ori-root [role="tab"]');
    expect((await slice(privateUi, 'window')).private).toBe(true);
    const FORM = `${SITE}/form`;
    await invoke(privateUi, 'tab:new', { url: FORM });
    await pageByUrl(app, FORM);

    // The private window has two tabs of its own, and the normal window's pages are open elsewhere.
    await writeAddress(privateUi, 'fixture');
    await expect(privateUi.getByRole('option').first()).toContainText('fixture');
    await expect(privateUi.getByRole('option', { name: /^Switch to tab:/ })).toHaveCount(0);

    // Nor is the private window's page offered in the normal window.
    await writeAddress(ui, '127.0.0.1');
    await expect(ui.getByRole('option', { name: /^Switch to tab: Hello fixture/ })).toBeVisible();
    await expect(ui.getByRole('option', { name: /^Switch to tab: Form/ })).toHaveCount(0);
  });

  test('Escape closes the list and gives the page area back', async ({ app, ui }) => {
    await visit(app, ui, HELLO);
    await writeAddress(ui, 'hel');
    await expect(ui.getByRole('option').first()).toBeVisible();
    await expect.poll(() => stackTop(app)).toMatch(UI);

    await addressBar(ui).press('Escape');

    await expect(ui.getByRole('option')).toHaveCount(0);
    await expect.poll(() => stackTop(app)).toBe(HELLO);
  });
});
