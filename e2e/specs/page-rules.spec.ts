import type { ElectronApplication, Page } from '@playwright/test';
import {
  addressBar,
  expect,
  pageByUrl,
  SITE,
  slice,
  stackTop,
  test,
  writeAddress,
} from '../support/app';

const HELLO = `${SITE}/hello`;
const DRAG = `${SITE}/drag`;
const ECHO = `${SITE}/echo/headers`;

/** Loads `url` in the active tab from the address bar, as a person does, and waits until its page is on show. */
async function show(app: ElectronApplication, ui: Page, url: string): Promise<Page> {
  await writeAddress(ui, url);
  await addressBar(ui).press('Enter');
  await expect.poll(() => stackTop(app)).toBe(url);
  return pageByUrl(app, url);
}

/** The address the active tab shows once its page has loaded: `null` while it loads. */
const settledUrl = async (ui: Page): Promise<string | null> => {
  const { tabs, activeId } = await slice(ui, 'tabs');
  const tab = tabs.find((each) => each.id === activeId);
  return tab && !tab.loading ? tab.url : null;
};

test.describe('a page cannot make itself a drag region', () => {
  /** Both spellings of the property, as the page's style computes them, for the page itself, its body and its button. */
  const regions = (page: Page): Promise<Record<string, string> | null> =>
    page
      .evaluate(() => {
        const button = document.querySelector('button');
        if (!button) {
          return null;
        }
        const of = (element: Element): string => {
          const style = getComputedStyle(element);
          return `${style.getPropertyValue('app-region')} ${style.getPropertyValue('-webkit-app-region')}`;
        };
        return { html: of(document.documentElement), body: of(document.body), button: of(button) };
      })
      // A page between two documents has nothing to say yet.
      .catch(() => null);
  const NO_DRAG = { html: 'no-drag no-drag', body: 'no-drag no-drag', button: 'no-drag no-drag' };

  // Electron honours `app-region` in every page, so the main process gives each page a rule of the person's own
  // (user origin, `!important`) that undoes it: `NO_DRAG_REGIONS` in `tab-controller.ts`. A click that Playwright
  // sends reaches the document whatever the region says, so only the computed style can show the rule at work.
  // Without the rule the body and the button compute to `drag`; with it as an author's rule, the page's own
  // `!important` wins.
  test('the main process’s rule wins over the page’s, after a reload and when the page is reached from another', async ({
    app,
    ui,
  }) => {
    const page = await show(app, ui, DRAG);
    await expect.poll(() => regions(page)).toEqual(NO_DRAG);

    // The page insists, with a rule of its own that claims to be important: a rule of the user's still wins.
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.textContent =
        'html, body, button { app-region: drag !important; -webkit-app-region: drag !important; }';
      document.head.append(style);
    });
    await expect.poll(() => regions(page)).toEqual(NO_DRAG);

    // A reload is a new document, which gets the rule again.
    await page.evaluate(() => document.documentElement.setAttribute('data-before-reload', ''));
    await ui.getByRole('button', { name: 'Reload' }).click();
    await expect
      .poll(() =>
        page
          .evaluate(() => document.documentElement.hasAttribute('data-before-reload'))
          .catch(() => true),
      )
      .toBe(false);
    await expect.poll(() => regions(page)).toEqual(NO_DRAG);

    // Another page, and from it to this one, as a link goes: the page asks for the address itself.
    const hello = await show(app, ui, HELLO);
    await hello.evaluate((address) => {
      location.href = address;
    }, DRAG);
    await expect.poll(() => settledUrl(ui)).toBe(DRAG);
    const reached = await pageByUrl(app, DRAG);
    await expect.poll(() => regions(reached)).toEqual(NO_DRAG);

    // Back to the page before, and forward to this one again: a step through the tab's history.
    await ui.getByRole('button', { name: 'Back', exact: true }).click();
    await expect.poll(() => settledUrl(ui)).toBe(HELLO);
    await ui.getByRole('button', { name: 'Forward', exact: true }).click();
    await expect.poll(() => settledUrl(ui)).toBe(DRAG);
    await expect.poll(async () => regions(await pageByUrl(app, DRAG))).toEqual(NO_DRAG);
  });
});

test.describe('the user agent', () => {
  /** The headers a request carried, as `/echo/headers` sends them back. */
  type Headers = Record<string, string>;
  /** The headers that name Electron or Oriel, as `name: value`. */
  const naming = (headers: Headers): string[] =>
    Object.entries(headers)
      .map(([name, value]) => `${name}: ${value}`)
      .filter((line) => /electron|oriel/i.test(line));

  test('a request carries a user agent without Oriel’s and Electron’s names, and the page reads the same one', async ({
    app,
    ui,
  }) => {
    const page = await show(app, ui, ECHO);
    // Chromium shows a JSON answer as text in a `pre`.
    const sent = JSON.parse(await page.locator('pre').first().innerText()) as Headers;
    const agent = sent['user-agent'] ?? '';
    expect(agent).toMatch(/ Chrome\/\d+(\.\d+)* /);
    expect(agent).not.toMatch(/oriel|electron/i);
    expect(naming(sent)).toEqual([]);

    expect(await page.evaluate(() => navigator.userAgent)).toBe(agent);

    const fetched = await page.evaluate(
      async () => (await (await fetch('/echo/headers')).json()) as Record<string, string>,
    );
    expect(fetched['user-agent']).toBe(agent);
    // A request from a page's script carries the client hints too (the page's own request had none here).
    expect(fetched['sec-ch-ua']).toMatch(/Chromium/);
    expect(naming(fetched)).toEqual([]);

    // The brands a page reads are the ones `sec-ch-ua` sends.
    const brands = await page.evaluate(() =>
      (
        navigator as Navigator & {
          userAgentData?: { brands: readonly { brand: string; version: string }[] };
        }
      ).userAgentData?.brands.map(({ brand }) => brand),
    );
    expect(brands?.filter((brand) => /oriel|electron/i.test(brand))).toEqual([]);
  });
});
