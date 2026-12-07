import type { ElectronApplication, Page } from '@playwright/test';
import { expect, pageByUrl, SITE, slice, stackTop, test, UI } from '../support/app';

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
