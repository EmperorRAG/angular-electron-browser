import type { ElectronApplication, Page } from '@playwright/test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  chooseMenuItem,
  expect,
  giveFocus,
  hasFocus,
  invoke,
  MOD,
  pageByUrl,
  pressKey,
  SITE,
  slice,
  stackTop,
  test,
  UI,
  uiHasFocus,
  writeAddress,
} from '../support/app';

const HELLO = `${SITE}/hello`;
const LONG = `${SITE}/long`;

/** Loads a fixture page in the active tab and waits until its native view is the one on top. */
async function show(app: ElectronApplication, ui: Page, url: string): Promise<Page> {
  const address = ui.getByRole('combobox', { name: 'Address and search bar' });
  await writeAddress(ui, url);
  await address.press('Enter');
  const page = await pageByUrl(app, url);
  await expect.poll(() => stackTop(app)).toBe(url);
  return page;
}

/** Loads a fixture page and puts the keyboard in it, as a click in the page does. */
async function showAndEnter(app: ElectronApplication, ui: Page, url: string): Promise<Page> {
  const page = await show(app, ui, url);
  await giveFocus(app, url);
  await expect.poll(() => hasFocus(app, url)).toBe(true);
  return page;
}

const activeUrl = async (ui: Page): Promise<string | undefined> => {
  const { tabs, activeId } = await slice(ui, 'tabs');
  return tabs.find((tab) => tab.id === activeId)?.url;
};

/** A site on this machine that is not there yet: nothing listens at its address until `start` is called. */
async function absentSite() {
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><title>Back again</title><h1>Back again</h1>');
  });
  // Ask the system for a free port, then let it go again.
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return {
    url: `http://127.0.0.1:${port}/`,
    start: () => new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve)),
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}

// The keyboard is always somewhere the person can see: when what had it goes away, it goes on into what the
// page area shows next, and never falls to nothing.
test.describe('the keyboard follows the page area', () => {
  test('a page that fails while it has the keyboard hands it to what is shown instead', async ({
    app,
    ui,
    focus,
  }) => {
    void focus;
    const site = await absentSite();
    const page = await showAndEnter(app, ui, HELLO);

    // A link in the page leads to a site that does not answer.
    await page
      .evaluate((url) => {
        location.href = url;
      }, site.url)
      .catch(() => undefined);

    const heading = ui.getByRole('heading', { level: 1, name: 'This site can’t be reached' });
    await expect(heading).toBeFocused();
    await expect.poll(() => uiHasFocus(app)).toBe(true);

    // "Try again" goes away once the page loads: the keyboard goes into the page.
    await site.start();
    try {
      await ui.getByRole('button', { name: 'Try again' }).focus();
      await ui.keyboard.press('Enter');

      await expect.poll(() => stackTop(app)).toBe(site.url);
      await expect.poll(() => hasFocus(app, site.url)).toBe(true);
    } finally {
      await site.stop();
    }
  });

  test('one of Oriel’s pages opened from a page takes the keyboard on its heading', async ({
    app,
    ui,
    focus,
  }) => {
    void focus;
    await showAndEnter(app, ui, HELLO);

    await chooseMenuItem(app, 'open.history', true);

    await expect.poll(() => activeUrl(ui)).toBe('oriel://history/');
    await expect(ui.getByRole('heading', { level: 1, name: 'History' })).toBeFocused();
    await expect.poll(() => uiHasFocus(app)).toBe(true);
  });

  test('it goes with the tabs, between a page and what the window UI draws', async ({
    app,
    ui,
    focus,
  }) => {
    void focus;
    await showAndEnter(app, ui, HELLO);
    await invoke(ui, 'tab:new', { url: 'oriel://settings/', background: true });
    const heading = ui.getByRole('heading', { level: 1, name: 'Settings' });

    // From the page to the Settings tab.
    await pressKey(app, HELLO, 'Tab', 'control');
    await expect.poll(() => activeUrl(ui)).toBe('oriel://settings/');
    await expect(heading).toBeFocused();
    await expect.poll(() => uiHasFocus(app)).toBe(true);

    // And back into the page.
    await pressKey(app, UI, 'Tab', 'control');
    await expect.poll(() => activeUrl(ui)).toBe(HELLO);
    await expect.poll(() => hasFocus(app, HELLO)).toBe(true);
  });

  test('it goes from one page to the next when the tab of the first is left', async ({
    app,
    ui,
    focus,
  }) => {
    void focus;
    await show(app, ui, HELLO);
    await invoke(ui, 'tab:new', { url: LONG });
    await expect.poll(() => stackTop(app)).toBe(LONG);
    await giveFocus(app, LONG);
    await expect.poll(() => hasFocus(app, LONG)).toBe(true);

    await pressKey(app, LONG, 'Tab', 'control');

    await expect.poll(() => activeUrl(ui)).toBe(HELLO);
    await expect.poll(() => hasFocus(app, HELLO)).toBe(true);
  });

  test('closing the tab of a page leaves it in the address bar of the new tab page behind it', async ({
    app,
    ui,
    focus,
  }) => {
    void focus;
    await invoke(ui, 'tab:new', { url: HELLO });
    await expect.poll(() => stackTop(app)).toBe(HELLO);
    await giveFocus(app, HELLO);
    await expect.poll(() => hasFocus(app, HELLO)).toBe(true);

    await pressKey(app, HELLO, 'W', MOD);

    await expect.poll(() => activeUrl(ui)).toBe('oriel://newtab/');
    await expect(ui.getByRole('combobox', { name: 'Address and search bar' })).toBeFocused();
    await expect.poll(() => uiHasFocus(app)).toBe(true);
  });

  test('closing the tab of a page sends it into the page of the tab behind it', async ({
    app,
    ui,
    focus,
  }) => {
    void focus;
    await show(app, ui, HELLO);
    await invoke(ui, 'tab:new', { url: LONG });
    await expect.poll(() => stackTop(app)).toBe(LONG);
    await giveFocus(app, LONG);
    await expect.poll(() => hasFocus(app, LONG)).toBe(true);

    await pressKey(app, LONG, 'W', MOD);

    await expect.poll(() => activeUrl(ui)).toBe(HELLO);
    await expect.poll(() => hasFocus(app, HELLO)).toBe(true);
  });

  test('a find bar that leaves with its tab sends it into the page of the next tab', async ({
    app,
    ui,
    focus,
  }) => {
    void focus;
    await show(app, ui, HELLO);
    await invoke(ui, 'tab:new', { url: LONG });
    await expect.poll(() => stackTop(app)).toBe(LONG);
    await giveFocus(app, LONG);
    await chooseMenuItem(app, 'find.open', true);
    const field = ui.getByRole('searchbox', { name: 'Find in page' });
    await expect(field).toBeFocused();
    await field.pressSequentially('quay');

    await pressKey(app, UI, 'Tab', 'control');

    await expect.poll(() => activeUrl(ui)).toBe(HELLO);
    await expect(ui.locator('ori-find-bar')).toHaveCount(0);
    await expect.poll(() => hasFocus(app, HELLO)).toBe(true);
  });
});
