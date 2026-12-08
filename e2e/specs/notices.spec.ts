import type { ElectronApplication, Page } from '@playwright/test';
import {
  expect,
  giveFocus,
  hasFocus,
  pageByUrl,
  pressKey,
  SITE,
  stackTop,
  test,
  uiHasFocus,
  writeAddress,
} from '../support/app';

/** A page that tries to open a window by itself, half a second after it loads: the browser holds it back. */
const POPUP = `${SITE}/links?auto=1`;
const HELLO = `${SITE}/hello`;

/** Loads a fixture page in the active tab and waits until its native view is the one on top. */
async function show(app: ElectronApplication, ui: Page, url: string): Promise<Page> {
  const address = ui.getByRole('combobox', { name: 'Address and search bar' });
  await writeAddress(ui, url);
  await address.press('Enter');
  const page = await pageByUrl(app, url);
  await expect.poll(() => stackTop(app)).toBe(url);
  return page;
}

/** The band under the page, which is there only while a notice shows. It is named by what the notice says. */
const notice = (ui: Page, message: string) => ui.getByRole('region', { name: message });

// A notice is news the person did not ask for: it stays until they have dealt with it or gone on, it never
// covers the page, and the keyboard gets to it and back.
test.describe('notices under the page', () => {
  test('a notice takes its room from the page, and stays until the person sends it off', async ({
    app,
    ui,
    focus,
  }) => {
    void focus;
    const page = await show(app, ui, POPUP);
    const band = notice(ui, 'Pop-up blocked');
    await expect(band).toBeVisible();
    // Under the page, not over it: the page's view ends where the band begins.
    const beside = await page.evaluate(() => innerHeight);
    const whole = await ui.evaluate(() => innerHeight);
    const room = await band.evaluate((element) => element.getBoundingClientRect().height);
    expect(room).toBeGreaterThan(0);
    await expect
      .poll(async () => {
        const top = await band.evaluate((element) => element.getBoundingClientRect().top);
        return Math.abs(whole - room - top);
      })
      .toBeLessThan(1);

    // F6 from the page goes to the notice: "Dismiss" is there to land on.
    await giveFocus(app, POPUP);
    await expect.poll(() => hasFocus(app, POPUP)).toBe(true);
    await pressKey(app, POPUP, 'F6');
    const dismiss = band.getByRole('button', { name: 'Dismiss' });
    await expect(dismiss).toBeFocused();
    await expect.poll(() => uiHasFocus(app)).toBe(true);

    await ui.keyboard.press('Enter');

    // The band has gone, the page has its room back, and the keyboard is in the page again.
    await expect(band).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => innerHeight)).toBeGreaterThan(beside);
    await expect.poll(() => hasFocus(app, POPUP)).toBe(true);
  });

  test('Escape in a notice sends it off too', async ({ app, ui, focus }) => {
    void focus;
    await show(app, ui, POPUP);
    const band = notice(ui, 'Pop-up blocked');
    await expect(band).toBeVisible();
    await giveFocus(app, POPUP);
    await expect.poll(() => hasFocus(app, POPUP)).toBe(true);
    await pressKey(app, POPUP, 'F6');
    await expect(band.getByRole('button', { name: 'Dismiss' })).toBeFocused();

    await ui.keyboard.press('Escape');

    await expect(band).toHaveCount(0);
    await expect.poll(() => hasFocus(app, POPUP)).toBe(true);
  });

  test('a notice leaves when the tab goes on to another page', async ({ app, ui }) => {
    await show(app, ui, POPUP);
    const band = notice(ui, 'Pop-up blocked');
    await expect(band).toBeVisible();

    await show(app, ui, HELLO);

    await expect(band).toHaveCount(0);
  });

  test('a notice leaves when the person goes to another tab, and does not come back with them', async ({
    app,
    ui,
  }) => {
    await show(app, ui, POPUP);
    const band = notice(ui, 'Pop-up blocked');
    await expect(band).toBeVisible();

    await ui.getByRole('button', { name: 'New tab', exact: true }).click();
    await expect(ui.getByRole('tab')).toHaveText(['Links', 'New tab']);
    await expect(band).toHaveCount(0);

    await ui.getByRole('tab', { name: 'Links' }).click();
    await expect.poll(() => stackTop(app)).toBe(POPUP);
    await expect(band).toHaveCount(0);
  });
});
