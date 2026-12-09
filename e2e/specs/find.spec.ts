import type { ElectronApplication, Page } from '@playwright/test';
import {
  chooseMenuItem,
  expect,
  giveFocus,
  hasFocus,
  invoke,
  pageByUrl,
  SITE,
  slice,
  stackTop,
  test,
  writeAddress,
} from '../support/app';

/** More than three screens of text, with the word "lighthouse" in it exactly five times. */
const LONG = `${SITE}/long`;
const HELLO = `${SITE}/hello`;
/** A page with the word once, which goes on loading for two seconds after it has arrived. */
const LATE = `${SITE}/late?ms=2000`;

/** Loads a fixture page in the active tab and waits until its native view is the one on top. */
async function show(app: ElectronApplication, ui: Page, url: string): Promise<Page> {
  const address = ui.getByRole('combobox', { name: 'Address and search bar' });
  await writeAddress(ui, url);
  await address.press('Enter');
  const page = await pageByUrl(app, url);
  await expect.poll(() => stackTop(app)).toBe(url);
  return page;
}

const activeId = async (ui: Page): Promise<string> => (await slice(ui, 'tabs')).activeId ?? '';

/** Opens the find bar as its shortcut does while the person is in the page, and gives its field and count. */
async function openFind(app: ElectronApplication, ui: Page, url: string) {
  await giveFocus(app, url);
  await chooseMenuItem(app, 'find.open', true);
  const field = ui.getByRole('searchbox', { name: 'Find in page' });
  await expect(field).toBeFocused();
  return { field, count: ui.locator('ori-find-bar .ori-find-bar__count') };
}

test.describe('find in page', () => {
  test('counts the matches of what is typed and steps through them', async ({
    app,
    ui,
    uiErrors,
  }) => {
    const page = await show(app, ui, LONG);
    const { field, count } = await openFind(app, ui, LONG);

    await field.pressSequentially('lighthouse');
    await expect(count).toHaveText('1 of 5');
    await expect(count).toBeVisible();

    await field.press('Enter');
    await expect(count).toHaveText('2 of 5');
    await ui.getByRole('button', { name: 'Next match' }).click();
    await expect(count).toHaveText('3 of 5');
    await field.press('Shift+Enter');
    await expect(count).toHaveText('2 of 5');
    // The page shows the match the count names: the second one is a long way down.
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

    await field.fill('zeppelin');
    await expect(count).toHaveText('No matches');
    await expect(count).toBeVisible();

    await field.fill('');
    await expect(count).toHaveText('');
    expect(uiErrors).toEqual([]);
  });

  test('Escape closes the bar and gives the keyboard back to the page', async ({
    app,
    ui,
    focus,
  }) => {
    void focus;
    await show(app, ui, LONG);
    const { field } = await openFind(app, ui, LONG);
    await field.pressSequentially('quay');
    await expect.poll(() => hasFocus(app, LONG)).toBe(false);

    await field.press('Escape');

    await expect(ui.locator('ori-find-bar')).toHaveCount(0);
    await expect.poll(() => hasFocus(app, LONG)).toBe(true);
    expect((await slice(ui, 'tabs')).tabs[0]?.find).toBeNull();
  });

  test('Find next and Find previous step from the page, and the bar says where they landed', async ({
    app,
    ui,
    focus,
  }) => {
    void focus;
    const page = await show(app, ui, LONG);
    const { field, count } = await openFind(app, ui, LONG);
    await field.pressSequentially('lighthouse');
    await expect(count).toHaveText('1 of 5');
    const said = ui.locator('.cdk-live-announcer-element');
    await expect(said).toHaveText('1 of 5');
    const first = await activeId(ui);

    // Another tab and back: the bar is drawn anew with the tab's words and count, which are no news.
    await invoke(ui, 'tab:new', { url: HELLO });
    await expect.poll(() => stackTop(app)).toBe(HELLO);
    await invoke(ui, 'tab:activate', { id: first });
    await expect(count).toHaveText('1 of 5');

    // The shortcut, pressed in the page: the step is made and said, and the keyboard is still in the page.
    await giveFocus(app, LONG);
    await chooseMenuItem(app, 'find.next', true);
    await expect(count).toHaveText('2 of 5');
    await expect(said).toHaveText('2 of 5');
    await expect.poll(() => hasFocus(app, LONG)).toBe(true);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

    await chooseMenuItem(app, 'find.previous', true);
    await expect(count).toHaveText('1 of 5');
    await expect(said).toHaveText('1 of 5');
    await expect.poll(() => hasFocus(app, LONG)).toBe(true);
  });

  test('the bar stays open on the next page, which is searched once it has loaded', async ({
    app,
    ui,
  }) => {
    await show(app, ui, LONG);
    const { field, count } = await openFind(app, ui, LONG);
    await field.pressSequentially('lighthouse');
    await expect(count).toHaveText('1 of 5');
    const id = await activeId(ui);

    await invoke(ui, 'nav:go', { id, url: LATE });

    // The new page has arrived and is still loading: nothing is known about it yet, and nothing is claimed.
    await expect.poll(async () => (await slice(ui, 'tabs')).tabs[0]?.find?.searching).toBe('page');
    await expect(count).toHaveText('');
    await expect(field).toHaveValue('lighthouse');
    // Loaded: it has the word once.
    await expect(count).toHaveText('1 of 1');
    await expect(count).toBeVisible();

    await invoke(ui, 'nav:go', { id, url: HELLO });
    await expect(count).toHaveText('No matches');
    await expect(count).toBeVisible();
  });

  test('each tab keeps its own bar', async ({ app, ui }) => {
    await show(app, ui, LONG);
    const { field, count } = await openFind(app, ui, LONG);
    await field.pressSequentially('lighthouse');
    await expect(count).toHaveText('1 of 5');
    const first = await activeId(ui);

    const second = await invoke(ui, 'tab:new', { url: HELLO });
    await expect.poll(() => stackTop(app)).toBe(HELLO);
    await expect(ui.locator('ori-find-bar')).toHaveCount(0);

    await invoke(ui, 'tab:activate', { id: first });
    await expect(field).toHaveValue('lighthouse');
    await expect(count).toHaveText('1 of 5');

    await invoke(ui, 'tab:close', { id: second });
    await expect(count).toHaveText('1 of 5');
  });
});
