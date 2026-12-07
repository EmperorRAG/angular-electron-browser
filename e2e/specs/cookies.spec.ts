import type { ElectronApplication, Page } from '@playwright/test';
import { expect, invoke, pageByUrl, SITE, slice, test } from '../support/app';

/** The fixture site under its other name: another site to a browser, with cookies of its own. */
const OTHER = SITE.replace('127.0.0.1', 'localhost');
const FRAME = 'Cookies the other site receives';

let visits = 0;

/**
 * Loads a page in the tab on show and returns it. Each visit has an address of its own (the fixture site ignores
 * the query), so a page loaded twice in a row is never mistaken for the one before it.
 */
async function load(app: ElectronApplication, ui: Page, url: string): Promise<Page> {
  const { activeId } = await slice(ui, 'tabs');
  const address = `${url}?visit=${++visits}`;
  await invoke(ui, 'nav:go', { id: activeId ?? '', url: address });
  return pageByUrl(app, address);
}

/** Gives the other site its cookie, as the site itself does when it is the page on show. */
async function setCookieOnOtherSite(app: ElectronApplication, ui: Page): Promise<void> {
  const page = await load(app, ui, `${OTHER}/cookies/set`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cookie set');
}

/** What the other site's own page receives, at the top of the tab. */
async function cookieOfOtherSite(app: ElectronApplication, ui: Page): Promise<string> {
  const page = await load(app, ui, `${OTHER}/cookies/show`);
  const cookie = page.locator('#cookie');
  await expect(cookie).toBeAttached();
  return (await cookie.textContent()) ?? '';
}

/** What the other site receives in a frame of this site's page. */
async function cookieInFrame(app: ElectronApplication, ui: Page): Promise<string> {
  const page = await load(app, ui, `${SITE}/third-party`);
  const cookie = page.frameLocator(`iframe[title="${FRAME}"]`).locator('#cookie');
  await expect(cookie).toBeAttached();
  return (await cookie.textContent()) ?? '';
}

/** Frames the other site's page that sets the cookie in a page of this site. */
async function setCookieFromFrame(app: ElectronApplication, ui: Page): Promise<void> {
  const page = await load(app, ui, `${SITE}/hello`);
  await page.evaluate((source) => {
    const frame = document.createElement('iframe');
    frame.title = 'The other site';
    frame.src = source;
    document.body.append(frame);
  }, `${OTHER}/cookies/set`);
  await expect(
    page.frameLocator('iframe[title="The other site"]').getByRole('heading', { level: 1 }),
  ).toHaveText('Cookie set');
}

test.describe('third-party cookies', () => {
  test('are kept from another site’s frame while the setting is on, as it is at first', async ({
    app,
    ui,
  }) => {
    expect((await slice(ui, 'settings')).blockThirdPartyCookies).toBe(true);
    await setCookieOnOtherSite(app, ui);
    // The site has its cookie, and gets it when it is the page on show.
    expect(await cookieOfOtherSite(app, ui)).toBe('fixture=1');

    // In a frame of another site it gets none.
    expect(await cookieInFrame(app, ui)).toBe('none');
  });

  test('reach another site’s frame while the setting is off, and stop again when it is on', async ({
    app,
    ui,
  }) => {
    await setCookieOnOtherSite(app, ui);
    await invoke(ui, 'settings:set', { blockThirdPartyCookies: false });
    expect(await cookieInFrame(app, ui)).toBe('fixture=1');

    await invoke(ui, 'settings:set', { blockThirdPartyCookies: true });
    expect(await cookieInFrame(app, ui)).toBe('none');
  });

  test('cannot be set by another site’s frame while the setting is on', async ({ app, ui }) => {
    await setCookieFromFrame(app, ui);
    expect(await cookieOfOtherSite(app, ui)).toBe('none');

    // With the setting off the same frame sets it: what stopped it before was the setting.
    await invoke(ui, 'settings:set', { blockThirdPartyCookies: false });
    await setCookieFromFrame(app, ui);
    expect(await cookieOfOtherSite(app, ui)).toBe('fixture=1');
  });
});

test.describe('the icon of a page', () => {
  const SERVED = /^oriel:\/\/chrome\/_favicon\/[0-9a-f]{32}$/;

  /** What the other site was sent with the request for the icon `id`, or `null` while nobody has asked for it. */
  async function cookieSentForIcon(id: string): Promise<string | null> {
    const answer = await fetch(`${OTHER}/tracked-icon/cookie?id=${id}`);
    return answer.ok ? answer.text() : null;
  }

  for (const blocked of [true, false]) {
    test(`is asked for without cookies, and sets none, with third-party cookies ${blocked ? 'blocked' : 'allowed'}`, async ({
      app,
      ui,
    }) => {
      await invoke(ui, 'settings:set', { blockThirdPartyCookies: blocked });
      await setCookieOnOtherSite(app, ui);
      expect(await cookieOfOtherSite(app, ui)).toBe('fixture=1');

      // The page takes its icon from the other site: a tracker's way of being asked on every page.
      const id = `icon-${blocked ? 'blocked' : 'allowed'}-${Date.now()}`;
      const { activeId } = await slice(ui, 'tabs');
      await invoke(ui, 'nav:go', { id: activeId ?? '', url: `${SITE}/tracked-icon?id=${id}` });
      await pageByUrl(app, `${SITE}/tracked-icon?id=${id}`);
      await expect
        .poll(async () => (await slice(ui, 'tabs')).tabs[0]?.favicon ?? '')
        .toMatch(SERVED);

      // The browser asked for the icon itself. It sent the other site nothing that says who is asking,
      expect(await cookieSentForIcon(id)).toBe('');
      // and it did not keep the cookie the icon came with.
      expect(await cookieOfOtherSite(app, ui)).toBe('fixture=1');
    });
  }
});
