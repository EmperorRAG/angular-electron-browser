import type { Page } from '@playwright/test';
import {
  expect,
  invoke,
  launchApp,
  pageByUrl,
  SITE,
  stackTop,
  test,
  uiOf,
  writeAddress,
} from '../support/app';

const HELLO = `${SITE}/hello`;

/** Whether a page is told to prefer dark colours. */
const prefersDark = (page: Page): Promise<boolean> =>
  page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
/** The colour behind the window UI's toolbar. */
const toolbarColour = (ui: Page): Promise<string> =>
  ui.evaluate(() => {
    const toolbar = document.querySelector('ori-nav-toolbar');
    return toolbar ? getComputedStyle(toolbar).backgroundColor : '';
  });

test.describe('appearance', () => {
  test('light or dark is the browser’s choice, for its own UI and for the pages it shows', async ({
    app,
    ui,
    uiErrors,
  }) => {
    const address = ui.getByRole('combobox', { name: 'Address and search bar' });
    await writeAddress(ui, HELLO);
    await address.press('Enter');
    const page = await pageByUrl(app, HELLO);
    await expect.poll(() => stackTop(app)).toBe(HELLO);

    await invoke(ui, 'settings:set', { appearance: 'light' });
    await expect.poll(() => prefersDark(ui)).toBe(false);
    await expect.poll(() => prefersDark(page)).toBe(false);
    const light = await toolbarColour(ui);

    await invoke(ui, 'settings:set', { appearance: 'dark' });
    await expect.poll(() => prefersDark(ui)).toBe(true);
    await expect.poll(() => prefersDark(page)).toBe(true);
    // The UI is drawn in its dark theme, not just told about it.
    await expect.poll(() => toolbarColour(ui)).not.toBe(light);
    expect(uiErrors).toEqual([]);
  });
});
