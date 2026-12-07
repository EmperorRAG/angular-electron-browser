import type { ElectronApplication, Page } from '@playwright/test';
import { expect, giveFocus, hasFocus, pageByUrl, SITE, stackTop, test, UI } from '../support/app';

const HELLO = `${SITE}/hello`;

/** Loads the fixture page in the first tab and waits until its native view is the one on top. */
async function showPage(app: ElectronApplication, ui: Page): Promise<void> {
  const address = ui.getByRole('combobox', { name: 'Address and search bar' });
  await address.fill(HELLO);
  await address.press('Enter');
  await pageByUrl(app, HELLO);
  await expect.poll(() => stackTop(app)).toBe(HELLO);
}

/** Clicks the far corner of the page area: well away from a menu opened at the tab strip. */
async function clickPageArea(ui: Page): Promise<void> {
  const slot = await ui.getByRole('region', { name: 'Page content' }).boundingBox();
  if (!slot) {
    throw new Error('The page area is not on screen.');
  }
  await ui.mouse.click(slot.x + slot.width - 40, slot.y + slot.height - 40);
}

test.describe('drawing over the page', () => {
  test('a menu opens above the page, and the page is back on top when it closes', async ({
    app,
    ui,
    uiErrors,
  }) => {
    await showPage(app, ui);

    await ui.getByRole('tab', { name: 'Hello fixture' }).click({ button: 'right' });
    await expect(ui.getByRole('menu')).toBeVisible();
    await expect.poll(() => stackTop(app)).toMatch(UI);
    // Nothing is left waiting for the raise: the menu shows.
    await expect(ui.locator('html')).not.toHaveClass(/ori-raising/);

    await ui.keyboard.press('Escape');
    await expect(ui.getByRole('menu')).toBeHidden();
    await expect.poll(() => stackTop(app)).toBe(HELLO);
    expect(uiErrors).toEqual([]);
  });

  test('a click on the page area closes an open menu', async ({ app, ui }) => {
    await showPage(app, ui);
    await ui.getByRole('tab', { name: 'Hello fixture' }).click({ button: 'right' });
    await expect(ui.getByRole('menu')).toBeVisible();
    await expect.poll(() => stackTop(app)).toMatch(UI);

    // While the menu is open the window UI covers the page, so the click lands in the UI, not in the page.
    await clickPageArea(ui);

    await expect(ui.getByRole('menu')).toBeHidden();
    await expect.poll(() => stackTop(app)).toBe(HELLO);
  });

  test('the page has the keyboard again after a click away from a menu', async ({
    app,
    ui,
    focus,
  }) => {
    void focus;
    await showPage(app, ui);
    await ui.getByRole('tab', { name: 'Hello fixture' }).click({ button: 'right' });
    await expect(ui.getByRole('menu')).toBeVisible();

    await clickPageArea(ui);

    await expect.poll(() => hasFocus(app, HELLO)).toBe(true);
  });

  test('the page has the keyboard again after a click on a toolbar button', async ({
    app,
    ui,
    focus,
  }) => {
    void focus;
    await showPage(app, ui);
    // The person clicks in the address bar: the window UI has the keyboard, in a field that keeps it.
    await giveFocus(app, UI);
    await ui.getByRole('combobox', { name: 'Address and search bar' }).click();
    await expect.poll(() => hasFocus(app, HELLO)).toBe(false);

    await ui.getByRole('button', { name: 'Reload' }).click();

    await expect.poll(() => hasFocus(app, HELLO)).toBe(true);
  });
});
