import type { ElectronApplication, Page } from '@playwright/test';
import {
  chooseMenuItem,
  expect,
  giveFocus,
  hasFocus,
  pageByUrl,
  SITE,
  stackTop,
  test,
  UI,
  uiHasFocus,
  writeAddress,
} from '../support/app';

const HELLO = `${SITE}/hello`;

/** Loads the fixture page in the first tab and waits until its native view is the one on top. */
async function showPage(app: ElectronApplication, ui: Page): Promise<void> {
  const address = ui.getByRole('combobox', { name: 'Address and search bar' });
  await writeAddress(ui, HELLO);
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

  // What a click opens has the keyboard for as long as it is open: the click is not over until it has closed.
  test('a popup opened with a click keeps the keyboard while it is open', async ({
    app,
    ui,
    focus,
  }) => {
    void focus;
    await showPage(app, ui);
    // As a click anywhere in the window UI does: the window UI has the keyboard.
    await giveFocus(app, UI);
    await expect.poll(() => uiHasFocus(app)).toBe(true);

    await ui.getByRole('button', { name: /view site information/i }).click();

    const popup = ui.getByRole('dialog');
    await expect(popup).toBeVisible();
    await expect.poll(() => stackTop(app)).toMatch(UI);
    // The hand-off has had its turn by now, and has left the keyboard where the popup is.
    await ui.waitForTimeout(300);
    expect(await uiHasFocus(app)).toBe(true);
    expect(await hasFocus(app, HELLO)).toBe(false);

    // Closed from the keyboard, it leaves the keyboard in the window UI, on the button that opened it.
    await ui.keyboard.press('Escape');
    await expect(popup).toBeHidden();
    await expect(ui.getByRole('button', { name: /view site information/i })).toBeFocused();
    await ui.waitForTimeout(300);
    expect(await uiHasFocus(app)).toBe(true);
  });

  test('a popup that opens a moment after the click keeps the keyboard too', async ({
    app,
    ui,
    focus,
  }) => {
    void focus;
    await showPage(app, ui);
    await giveFocus(app, UI);
    await expect.poll(() => uiHasFocus(app)).toBe(true);

    // The star asks the main process for the bookmark first, and opens its editor on the answer.
    await ui.getByRole('button', { name: 'Bookmark this tab' }).click();

    const name = ui.getByRole('dialog').getByRole('textbox', { name: 'Name' });
    await expect(name).toBeFocused();
    await ui.waitForTimeout(300);
    // What is typed goes to the field that shows the caret, not to the page behind it.
    expect(await uiHasFocus(app)).toBe(true);
    expect(await hasFocus(app, HELLO)).toBe(false);
  });

  test('what a shortcut pressed in the page opened gives the keyboard back to the page', async ({
    app,
    ui,
    focus,
  }) => {
    void focus;
    await showPage(app, ui);
    await giveFocus(app, HELLO);
    await expect.poll(() => hasFocus(app, HELLO)).toBe(true);

    // "Bookmark this tab", by its shortcut. The editor opens on the main process's answer, a moment later.
    await chooseMenuItem(app, 'bookmarks.add', true);
    const popup = ui.getByRole('dialog');
    await expect(popup.getByRole('textbox', { name: 'Name' })).toBeFocused();
    await expect.poll(() => uiHasFocus(app)).toBe(true);

    await ui.keyboard.press('Escape');

    await expect(popup).toBeHidden();
    await expect.poll(() => hasFocus(app, HELLO)).toBe(true);
  });
});
