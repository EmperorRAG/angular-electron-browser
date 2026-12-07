import type { ElectronApplication, Page } from '@playwright/test';
import {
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
} from '../support/app';

const HELLO = `${SITE}/hello`;
/** A page that keeps every key press for itself and writes the last one in its title. */
const KEYS = `${SITE}/keys`;

/** Loads a fixture page in the active tab and waits until its native view is the one on top. */
async function show(app: ElectronApplication, ui: Page, url: string): Promise<Page> {
  const address = ui.getByRole('combobox', { name: 'Address and search bar' });
  await address.fill(url);
  await address.press('Enter');
  const page = await pageByUrl(app, url);
  await expect.poll(() => stackTop(app)).toBe(url);
  return page;
}

const tabCount = async (ui: Page): Promise<number> => (await slice(ui, 'tabs')).tabs.length;
const activeUrl = async (ui: Page): Promise<string | undefined> => {
  const { tabs, activeId } = await slice(ui, 'tabs');
  return tabs.find((tab) => tab.id === activeId)?.url;
};
/** The pane of the window UI that holds keyboard focus. */
const focusedPane = (ui: Page): Promise<string | null> =>
  ui.evaluate(
    () => document.activeElement?.closest('[data-ori-pane]')?.getAttribute('data-ori-pane') ?? null,
  );

/** Chooses an item of the application menu, as a click on it does, or as its shortcut does. */
function chooseMenuItem(app: ElectronApplication, id: string, byShortcut = false): Promise<void> {
  return app.evaluate(
    ({ BaseWindow, Menu }, [itemId, triggeredByAccelerator]) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById(itemId);
      if (!item) {
        throw new Error(`The application menu has no item "${itemId}".`);
      }
      (item.click as (event: object, window: unknown) => void)(
        { triggeredByAccelerator },
        BaseWindow.getAllWindows()[0],
      );
    },
    [id, byShortcut] as const,
  );
}

test.describe('shortcuts', () => {
  test('a page that keeps every key cannot keep a reserved shortcut', async ({
    app,
    ui,
    uiErrors,
  }) => {
    const page = await show(app, ui, KEYS);
    await pressKey(app, KEYS, 'A');
    await expect(page).toHaveTitle('key:a');

    await pressKey(app, KEYS, 'T', MOD);

    await expect.poll(() => tabCount(ui)).toBe(2);
    // A new tab starts in the address bar.
    await expect(ui.getByRole('combobox', { name: 'Address and search bar' })).toBeFocused();
    // The page never saw the key: its title still names the one before.
    await expect(page).toHaveTitle('key:a');
    expect(uiErrors).toEqual([]);
  });

  test('tabs are closed, reopened and switched from the keyboard, in a page and in the window UI', async ({
    app,
    ui,
  }) => {
    await show(app, ui, KEYS);
    await pressKey(app, KEYS, 'T', MOD);
    await expect.poll(() => tabCount(ui)).toBe(2);
    await expect.poll(() => activeUrl(ui)).toBe('oriel://newtab/');

    // In the window UI: the new tab page has no native view to take the key.
    await pressKey(app, UI, '1', MOD);
    await expect.poll(() => activeUrl(ui)).toBe(KEYS);
    await pressKey(app, KEYS, 'Tab', 'control');
    await expect.poll(() => activeUrl(ui)).toBe('oriel://newtab/');
    await pressKey(app, UI, '9', MOD);
    await expect.poll(() => activeUrl(ui)).toBe('oriel://newtab/');
    await pressKey(app, UI, 'Tab', 'control', 'shift');
    await expect.poll(() => activeUrl(ui)).toBe(KEYS);

    // In the page.
    await pressKey(app, KEYS, 'W', MOD);
    await expect.poll(() => tabCount(ui)).toBe(1);
    await expect.poll(() => activeUrl(ui)).toBe('oriel://newtab/');

    await pressKey(app, UI, 'T', MOD, 'shift');
    await expect.poll(() => tabCount(ui)).toBe(2);
    await expect.poll(() => activeUrl(ui)).toBe(KEYS);
  });

  test('the address bar is one key press away from a page', async ({ app, ui }) => {
    const page = await show(app, ui, KEYS);
    const address = ui.getByRole('combobox', { name: 'Address and search bar' });
    await ui.getByRole('tab', { name: 'Key check' }).focus();
    await expect(address).not.toBeFocused();

    await pressKey(app, KEYS, 'L', MOD);

    await expect(address).toBeFocused();
    await expect(page).toHaveTitle('Key check');
  });

  test('F6 takes the keyboard out of a page and round the panes', async ({ app, ui }) => {
    const page = await show(app, ui, KEYS);

    await pressKey(app, KEYS, 'F6');
    await expect.poll(() => focusedPane(ui)).toBe('strip');
    // The page never saw the key: its title is the one it loaded with.
    await expect(page).toHaveTitle('Key check');

    await pressKey(app, UI, 'F6');
    await expect.poll(() => focusedPane(ui)).toBe('toolbar');
    await pressKey(app, UI, 'F6', 'shift');
    await expect.poll(() => focusedPane(ui)).toBe('strip');

    // Backwards from the page: the pane before it.
    await pressKey(app, KEYS, 'F6', 'shift');
    await expect.poll(() => focusedPane(ui)).toBe('toolbar');
  });

  test('Shift+F6 from the tab strip goes into the page', async ({ app, ui, focus }) => {
    void focus;
    await show(app, ui, KEYS);
    await giveFocus(app, UI);
    await ui.getByRole('tab', { name: 'Key check' }).focus();
    await expect.poll(() => hasFocus(app, KEYS)).toBe(false);

    await pressKey(app, UI, 'F6', 'shift');

    await expect.poll(() => hasFocus(app, KEYS)).toBe(true);
  });

  test('a shortcut waits while a menu of the window UI has the keyboard', async ({ app, ui }) => {
    await show(app, ui, HELLO);
    await ui.getByRole('tab', { name: 'Hello fixture' }).click({ button: 'right' });
    await expect(ui.getByRole('menu')).toBeVisible();
    await expect.poll(() => stackTop(app)).toMatch(UI);

    await pressKey(app, UI, 'T', MOD);
    await chooseMenuItem(app, 'tab.new', true);
    await invoke(ui, 'state:get'); // whatever the keys did has happened by now
    expect(await tabCount(ui)).toBe(1);
    await expect(ui.getByRole('menu')).toBeVisible();

    await ui.keyboard.press('Escape');
    await expect.poll(() => stackTop(app)).toBe(HELLO);
    await pressKey(app, UI, 'T', MOD);
    await expect.poll(() => tabCount(ui)).toBe(2);
  });

  test('the application menu carries out its commands and keeps its tick mark true', async ({
    app,
    ui,
  }) => {
    await show(app, ui, HELLO);

    await chooseMenuItem(app, 'zoom.in');
    await expect
      .poll(async () => (await slice(ui, 'tabs')).tabs[0]?.zoomPercent)
      .toBeGreaterThan(100);

    await chooseMenuItem(app, 'open.history');
    await expect.poll(() => activeUrl(ui)).toBe('oriel://history/');

    const ticked = (): Promise<boolean | undefined> =>
      app.evaluate(
        ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('bookmarks.toggleBar')?.checked,
      );
    const shown = (await slice(ui, 'settings')).showBookmarksBar;
    expect(await ticked()).toBe(shown);
    await invoke(ui, 'settings:set', { showBookmarksBar: !shown });
    await expect.poll(ticked).toBe(!shown);
    await chooseMenuItem(app, 'bookmarks.toggleBar');
    await expect.poll(async () => (await slice(ui, 'settings')).showBookmarksBar).toBe(shown);
    await expect.poll(ticked).toBe(shown);
  });

  test('a shortcut that is not reserved goes to the page first, then to the menu', async ({
    app,
    ui,
  }) => {
    // macOS hands menu shortcuts out from the keyboard's own events; a key press a test sends has none.
    test.skip(process.platform === 'darwin', 'Needs a key press from a real keyboard on macOS.');
    const mark = (page: Page): Promise<void> =>
      page.evaluate(() => {
        (globalThis as { mark?: boolean }).mark = true;
      });
    // A page that is reloading has lost its mark; asking it mid-way fails, which says the same.
    const marked = (page: Page): Promise<boolean> =>
      page.evaluate(() => (globalThis as { mark?: boolean }).mark === true).catch(() => false);

    // F5 is the second shortcut of Reload: an item of the menu that is not shown.
    const hello = await show(app, ui, HELLO);
    await mark(hello);
    await pressKey(app, HELLO, 'F5');
    await expect.poll(() => marked(hello)).toBe(false);

    const keys = await show(app, ui, KEYS);
    await mark(keys);
    await pressKey(app, KEYS, 'F5');
    await expect(keys).toHaveTitle('key:F5');
    expect(await marked(keys)).toBe(true);
  });
});
