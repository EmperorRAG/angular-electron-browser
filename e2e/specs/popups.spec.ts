import type { ElectronApplication, Page } from '@playwright/test';
import {
  expect,
  giveFocus,
  invoke,
  pageByUrl,
  pressKey,
  SITE,
  slice,
  test,
  writeAddress,
} from '../support/app';

const LINKS = `${SITE}/links`;

/** Loads a fixture page in the first tab and returns it. */
async function load(app: ElectronApplication, ui: Page, url: string): Promise<Page> {
  const address = ui.getByRole('combobox', { name: 'Address and search bar' });
  await writeAddress(ui, url);
  await address.press('Enter');
  return pageByUrl(app, url);
}

test.describe('windows that pages open', () => {
  test('a window a page opens becomes the next tab and can still reach its opener', async ({
    app,
    ui,
  }) => {
    const page = await load(app, ui, LINKS);
    await ui.getByRole('button', { name: 'New tab', exact: true }).click();
    await expect(ui.getByRole('tab')).toHaveText(['Links', 'New tab']);
    await ui.getByRole('tab', { name: 'Links' }).click();

    await page.getByRole('button', { name: 'Open the second page in a new window' }).click();

    // Right after the tab that opened it, and on show.
    await expect(ui.getByRole('tab')).toHaveText(['Links', 'Second page', 'New tab']);
    await expect(ui.getByRole('tab', { name: 'Second page' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const opened = await pageByUrl(app, `${SITE}/second`);
    expect(await opened.evaluate(() => window.opener !== null)).toBe(true);
    expect(await opened.evaluate(() => (window.opener as Window).location.pathname)).toBe('/links');

    // Closing the tab that opened it leaves it open.
    await ui.getByRole('tab', { name: 'Links' }).click();
    await ui.keyboard.press('Delete');
    await expect(ui.getByRole('tab')).toHaveText(['Second page', 'New tab']);
    expect(app.windows().some((each) => each.url() === `${SITE}/second`)).toBe(true);
  });

  test("a window opened from the keyboard is the person's doing as much as one opened by a click", async ({
    app,
    ui,
  }) => {
    const page = await load(app, ui, LINKS);
    await giveFocus(app, LINKS);
    await page.getByRole('button', { name: 'Open the second page in a new window' }).focus();

    // Space: a button acts on it when the key comes up, with no text typed in between.
    await pressKey(app, LINKS, 'Space');

    await expect(ui.getByRole('tab')).toHaveText(['Links', 'Second page']);
    expect((await slice(ui, 'tabs')).tabs[0]?.blockedPopups).toBe(0);
  });

  test('a link to a new tab opens one, without a way back to the page', async ({ app, ui }) => {
    const page = await load(app, ui, LINKS);

    await page.getByRole('link', { name: 'Open the hello page in a new tab' }).click();

    await expect(ui.getByRole('tab')).toHaveText(['Links', 'Hello fixture']);
    await expect(ui.getByRole('tab', { name: 'Hello fixture' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const opened = await pageByUrl(app, `${SITE}/hello`);
    expect(await opened.evaluate(() => window.opener === null)).toBe(true);
  });

  test('a window nobody asked for is held back until the person opens it', async ({ app, ui }) => {
    await load(app, ui, `${LINKS}?auto=1`);

    // The page tries on its own, half a second after it loads.
    await expect.poll(async () => (await slice(ui, 'tabs')).tabs[0]?.blockedPopups).toBe(1);
    await expect(ui.getByRole('tab')).toHaveText(['Links']);

    const { activeId } = await slice(ui, 'tabs');
    await invoke(ui, 'popup:open', { id: activeId ?? '' });

    await expect(ui.getByRole('tab')).toHaveText(['Links', 'Hello fixture']);
    await pageByUrl(app, `${SITE}/hello`);
    expect((await slice(ui, 'tabs')).tabs[0]?.blockedPopups).toBe(0);
  });
});
