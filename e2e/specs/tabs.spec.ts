import type { ElectronApplication, Page } from '@playwright/test';
import { NEW_TAB_URL, type TabState } from '@oriel/contract';
import {
  addressBar,
  chooseMenuItem,
  expect,
  invoke,
  pageByUrl,
  pressKey,
  SITE,
  slice,
  stackTop,
  test,
  UI,
  writeAddress,
} from '../support/app';

const HELLO = `${SITE}/hello`;
const SECOND = `${SITE}/second`;
const ICON = `${SITE}/icon`;
const TONE = `${SITE}/tone`;
const HISTORY_URL = 'oriel://history/';
/** An icon the main process fetched for a site, as the window UI is given it. */
const SERVED_ICON = /^oriel:\/\/chrome\/_favicon\/[0-9a-f]{32}$/;
/** An icon the window UI draws itself, from the library's icon set. */
const DRAWING = /^data:image\/svg\+xml,/;
const SETTINGS_URL = 'oriel://settings/';

/** The tabs as the main process holds them, in strip order. */
const tabsOf = async (ui: Page): Promise<readonly TabState[]> => (await slice(ui, 'tabs')).tabs;
const tabCount = async (ui: Page): Promise<number> => (await tabsOf(ui)).length;
const activeId = async (ui: Page): Promise<string | null> => (await slice(ui, 'tabs')).activeId;
const activeTab = async (ui: Page): Promise<TabState | undefined> => {
  const { tabs, activeId: id } = await slice(ui, 'tabs');
  return tabs.find((tab) => tab.id === id);
};
/** One tab as the main process holds it. */
const tabOf = async (ui: Page, id: string): Promise<TabState | undefined> =>
  (await tabsOf(ui)).find((tab) => tab.id === id);
/** The address a tab shows once its page has loaded: `null` while it loads. */
const settledUrl = async (ui: Page, id: string): Promise<string | null> => {
  const tab = await tabOf(ui, id);
  return tab && !tab.loading ? tab.url : null;
};

/** The tabs of the strip: what each one says it is (its accessible name), in the order shown. */
const stripNames = (ui: Page): Promise<string[]> =>
  ui
    .getByRole('tab')
    .evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('aria-label') ?? ''));
/** The tab the strip shows as the selected one. */
const selectedTab = (ui: Page) => ui.getByRole('tab', { selected: true });

/** Loads `url` in the active tab from the address bar, as a person does, and waits until its page is on show. */
async function show(app: ElectronApplication, ui: Page, url: string): Promise<Page> {
  await writeAddress(ui, url);
  await addressBar(ui).press('Enter');
  await expect.poll(() => stackTop(app)).toBe(url);
  return pageByUrl(app, url);
}

/** Opens a tab with the strip's own button and loads `url` in it from the address bar. Returns the tab's id. */
async function openTab(app: ElectronApplication, ui: Page, url: string): Promise<string> {
  const before = await tabCount(ui);
  await ui.getByRole('button', { name: 'New tab', exact: true }).click();
  await expect.poll(() => tabCount(ui)).toBe(before + 1);
  // The address bar acts on the tab the window UI shows as active: the new one, before anything is written.
  await expect(selectedTab(ui)).toHaveAccessibleName('New tab');
  const id = (await activeId(ui)) ?? '';
  await show(app, ui, url);
  await expect.poll(() => settledUrl(ui, id)).toBe(url);
  return id;
}

/** Opens the menu of the strip's tab named `tab` and chooses `item` in it. */
async function chooseInTabMenu(ui: Page, tab: string, item: string): Promise<void> {
  await ui.getByRole('tab', { name: tab, exact: true }).click({ button: 'right' });
  await ui.getByRole('menuitem', { name: item }).click();
  await expect(ui.getByRole('menu')).toBeHidden();
}

/**
 * Moves the tab that has the keyboard's focus one place with Control+Shift+Page Up or Page Down, as a keyboard
 * presses them: the main process sees the keys before the window UI does.
 */
async function moveFromKeyboard(
  app: ElectronApplication,
  key: 'PageUp' | 'PageDown',
): Promise<void> {
  await pressKey(app, UI, key, 'control', 'shift');
}

/** Chooses `item` in the Oriel menu, at the end of the toolbar. */
async function chooseInOrielMenu(ui: Page, item: string): Promise<void> {
  await ui.getByRole('button', { name: 'Oriel menu' }).click();
  await ui.getByRole('menuitem', { name: item }).click();
  await expect(ui.getByRole('menu')).toBeHidden();
}

/** Waits until the main process has handled everything the window UI has sent it so far. */
async function settled(ui: Page): Promise<void> {
  await invoke(ui, 'state:get');
}

/** The pages in the main process whose address is `url`, each with whether its sound is muted. */
const mutedAt = (app: ElectronApplication, url: string): Promise<boolean[]> =>
  app.evaluate(
    ({ webContents }, address) =>
      webContents
        .getAllWebContents()
        .filter((each) => each.getURL() === address)
        .map((each) => each.isAudioMuted()),
    url,
  );

test.describe('the order of the tabs', () => {
  test('a tab moved from its menu or from the keyboard moves in main and in the strip, and the active tab stays active', async ({
    app,
    ui,
  }) => {
    await show(app, ui, HELLO);
    const hello = (await activeId(ui)) ?? '';
    const second = await openTab(app, ui, SECOND);
    const icon = await openTab(app, ui, ICON);
    const order = async (): Promise<string[]> => (await tabsOf(ui)).map((tab) => tab.id);
    expect(await order()).toEqual([hello, second, icon]);
    await expect.poll(() => stripNames(ui)).toEqual(['Hello fixture', 'Second page', 'Icon check']);
    await expect(selectedTab(ui)).toHaveAccessibleName('Icon check');

    // A tab that is not the active one, from its menu. The keyboard's focus is on the moved tab afterwards.
    const helloTab = ui.getByRole('tab', { name: 'Hello fixture', exact: true });
    await chooseInTabMenu(ui, 'Hello fixture', 'Move tab right');
    await expect.poll(order).toEqual([second, hello, icon]);
    await expect.poll(() => stripNames(ui)).toEqual(['Second page', 'Hello fixture', 'Icon check']);
    await expect(helloTab).toBeFocused();
    await chooseInTabMenu(ui, 'Hello fixture', 'Move tab left');
    await expect.poll(order).toEqual([hello, second, icon]);
    await expect.poll(() => stripNames(ui)).toEqual(['Hello fixture', 'Second page', 'Icon check']);
    await expect(helloTab).toBeFocused();
    await chooseInTabMenu(ui, 'Hello fixture', 'Move tab right');
    await expect.poll(order).toEqual([second, hello, icon]);
    await expect.poll(() => stripNames(ui)).toEqual(['Second page', 'Hello fixture', 'Icon check']);
    expect(await activeId(ui)).toBe(icon);
    await expect(selectedTab(ui)).toHaveAccessibleName('Icon check');

    // The active tab, from the keyboard, as a keyboard sends the keys: the main process sees them first. The
    // tab is given the focus once. It keeps it through every move, to the left and to the right: otherwise
    // the key after the first would go nowhere.
    const iconTab = ui.getByRole('tab', { name: 'Icon check', exact: true });
    await iconTab.focus();
    await expect(iconTab).toBeFocused();
    await moveFromKeyboard(app, 'PageUp');
    await expect.poll(order).toEqual([second, icon, hello]);
    await expect.poll(() => stripNames(ui)).toEqual(['Second page', 'Icon check', 'Hello fixture']);
    await expect(iconTab).toBeFocused();
    await moveFromKeyboard(app, 'PageUp');
    await expect.poll(order).toEqual([icon, second, hello]);
    await expect.poll(() => stripNames(ui)).toEqual(['Icon check', 'Second page', 'Hello fixture']);
    await expect(iconTab).toBeFocused();
    await moveFromKeyboard(app, 'PageDown');
    await expect.poll(order).toEqual([second, icon, hello]);
    await expect.poll(() => stripNames(ui)).toEqual(['Second page', 'Icon check', 'Hello fixture']);
    await expect(iconTab).toBeFocused();
    await moveFromKeyboard(app, 'PageDown');
    await expect.poll(order).toEqual([second, hello, icon]);
    // The strip counts a move from the place it shows the tab at: each key waits for the move before it.
    await expect.poll(() => stripNames(ui)).toEqual(['Second page', 'Hello fixture', 'Icon check']);
    await expect(iconTab).toBeFocused();
    await moveFromKeyboard(app, 'PageUp');
    await expect.poll(order).toEqual([second, icon, hello]);
    await expect.poll(() => stripNames(ui)).toEqual(['Second page', 'Icon check', 'Hello fixture']);

    expect(await activeId(ui)).toBe(icon);
    await expect(selectedTab(ui)).toHaveAccessibleName('Icon check');
    // The page on show is still the active tab's.
    expect(await stackTop(app)).toBe(ICON);
  });

  test('a tab never leaves its own block: the pinned tabs stay before every tab that is not pinned', async ({
    app,
    ui,
  }) => {
    await show(app, ui, HELLO);
    const hello = (await activeId(ui)) ?? '';
    const second = await openTab(app, ui, SECOND);
    const icon = await openTab(app, ui, ICON);
    const order = async (): Promise<string[]> =>
      (await tabsOf(ui)).map((tab) => `${tab.pinned ? 'pinned ' : ''}${tab.id}`);

    // Pinning puts a tab last among the pinned tabs (`indexAfterPinChange`).
    await chooseInTabMenu(ui, 'Icon check', 'Pin tab');
    await expect.poll(order).toEqual([`pinned ${icon}`, hello, second]);
    await expect
      .poll(() => stripNames(ui))
      .toEqual(['Icon check, pinned', 'Hello fixture', 'Second page']);
    await chooseInTabMenu(ui, 'Second page', 'Pin tab');
    await expect.poll(order).toEqual([`pinned ${icon}`, `pinned ${second}`, hello]);
    await expect
      .poll(() => stripNames(ui))
      .toEqual(['Icon check, pinned', 'Second page, pinned', 'Hello fixture']);
    expect(await activeId(ui)).toBe(icon);

    // A move across the line lands on the nearest place in the tab's own block (`clampMoveIndex`): here, where
    // the tab already is.
    await chooseInTabMenu(ui, 'Second page, pinned', 'Move tab right');
    await settled(ui);
    expect(await order()).toEqual([`pinned ${icon}`, `pinned ${second}`, hello]);
    await chooseInTabMenu(ui, 'Hello fixture', 'Move tab left');
    await settled(ui);
    expect(await order()).toEqual([`pinned ${icon}`, `pinned ${second}`, hello]);
    const helloTab = ui.getByRole('tab', { name: 'Hello fixture', exact: true });
    await helloTab.focus();
    await expect(helloTab).toBeFocused();
    await moveFromKeyboard(app, 'PageUp');
    await settled(ui);
    expect(await order()).toEqual([`pinned ${icon}`, `pinned ${second}`, hello]);
    // A move that was refused takes the focus nowhere. Not now:
    await expect(helloTab).toBeFocused();
    await expect
      .poll(() => stripNames(ui))
      .toEqual(['Icon check, pinned', 'Second page, pinned', 'Hello fixture']);
    // and not later, when the person has gone on to another tab and a tab that opens moves this one along.
    const iconTab = ui.getByRole('tab', { name: 'Icon check, pinned', exact: true });
    await iconTab.focus();
    await invoke(ui, 'tab:new', { background: true, afterId: second });
    await expect
      .poll(() => stripNames(ui))
      .toEqual(['Icon check, pinned', 'Second page, pinned', 'New tab', 'Hello fixture']);
    await expect(iconTab).toBeFocused();
    const opened = (await tabsOf(ui)).find((tab) => tab.url === NEW_TAB_URL)?.id ?? '';
    await invoke(ui, 'tab:close', { id: opened });
    await expect
      .poll(() => stripNames(ui))
      .toEqual(['Icon check, pinned', 'Second page, pinned', 'Hello fixture']);
    await expect(iconTab).toBeFocused();

    // Within its block a pinned tab moves as any tab does.
    await chooseInTabMenu(ui, 'Second page, pinned', 'Move tab left');
    await expect.poll(order).toEqual([`pinned ${second}`, `pinned ${icon}`, hello]);
    await expect
      .poll(() => stripNames(ui))
      .toEqual(['Second page, pinned', 'Icon check, pinned', 'Hello fixture']);

    // Unpinning puts a tab first among the tabs that are not pinned.
    await chooseInTabMenu(ui, 'Second page, pinned', 'Unpin tab');
    await expect.poll(order).toEqual([`pinned ${icon}`, second, hello]);
    await expect
      .poll(() => stripNames(ui))
      .toEqual(['Icon check, pinned', 'Second page', 'Hello fixture']);
    expect(await activeId(ui)).toBe(icon);
    await expect(selectedTab(ui)).toHaveAccessibleName('Icon check, pinned');
  });
});

test.describe('duplicating a tab', () => {
  test('the copy opens right after its tab, on the same page and with the history that led there; the original keeps its own', async ({
    app,
    ui,
  }) => {
    const page = await show(app, ui, HELLO);
    const original = (await activeId(ui)) ?? '';
    await page.getByRole('link', { name: 'Second page' }).click();
    await expect.poll(() => settledUrl(ui, original)).toBe(SECOND);
    // A tab after it, so that "right after" is not the same as "last".
    const icon = await openTab(app, ui, ICON);

    await chooseInTabMenu(ui, 'Second page', 'Duplicate');

    await expect.poll(() => tabCount(ui)).toBe(3);
    const [first, copy, last] = await tabsOf(ui);
    expect([first?.id, last?.id]).toEqual([original, icon]);
    const copyId = copy?.id ?? '';
    expect(copyId).not.toBe(original);
    expect(await activeId(ui)).toBe(copyId);
    await expect.poll(() => settledUrl(ui, copyId)).toBe(SECOND);
    await expect.poll(() => stripNames(ui)).toEqual(['Second page', 'Second page', 'Icon check']);
    await expect(ui.getByRole('tab').nth(1)).toHaveAttribute('aria-selected', 'true');
    // Two pages show the second page now: the original's and the copy's.
    await expect.poll(async () => (await mutedAt(app, SECOND)).length).toBe(2);
    await expect.poll(async () => (await tabOf(ui, copyId))?.canGoBack).toBe(true);

    // The copy's Back goes to the page before, in the copy alone.
    await ui.getByRole('button', { name: 'Back', exact: true }).click();
    await expect.poll(() => settledUrl(ui, copyId)).toBe(HELLO);
    expect(await settledUrl(ui, original)).toBe(SECOND);

    // The original is as it was, and its own Back works.
    expect(await tabOf(ui, original)).toMatchObject({
      url: SECOND,
      canGoBack: true,
      canGoForward: false,
    });
    await ui.getByRole('tab').first().click();
    await expect.poll(() => activeId(ui)).toBe(original);
    await expect.poll(() => stackTop(app)).toBe(SECOND);
    await ui.getByRole('button', { name: 'Back', exact: true }).click();
    await expect.poll(() => settledUrl(ui, original)).toBe(HELLO);
    expect(await tabOf(ui, copyId)).toMatchObject({ url: HELLO, canGoForward: true });
  });
});

test.describe('sound', () => {
  test('a muted tab is muted in main and in its page, and unmuting takes it back', async ({
    app,
    ui,
  }) => {
    await show(app, ui, HELLO);
    const id = (await activeId(ui)) ?? '';
    expect(await mutedAt(app, HELLO)).toEqual([false]);

    // The tab's menu offers muting only while the tab plays sound (see the next tests): this tab is silent.
    await invoke(ui, 'tab:mute', { id, muted: true });
    await expect.poll(async () => (await tabOf(ui, id))?.muted).toBe(true);
    expect(await mutedAt(app, HELLO)).toEqual([true]);
    // It stays muted on the tab's next page of the same site.
    await show(app, ui, SECOND);
    expect(await mutedAt(app, SECOND)).toEqual([true]);
    expect((await tabOf(ui, id))?.muted).toBe(true);

    await invoke(ui, 'tab:mute', { id, muted: false });
    await expect.poll(async () => (await tabOf(ui, id))?.muted).toBe(false);
    expect(await mutedAt(app, SECOND)).toEqual([false]);
  });

  // Nothing is heard, and no sound device is needed: the tests start the browser with Chromium's sound output
  // turned off (`launchApp`), which leaves the tab audible to Chromium all the same.
  test('a tab is audible while its page plays a tone, is muted and unmuted from its menu, and is silent after', async ({
    app,
    ui,
  }) => {
    const page = await show(app, ui, TONE);
    const id = (await activeId(ui)) ?? '';
    expect((await tabOf(ui, id))?.audible).toBe(false);
    await expect(selectedTab(ui)).toHaveAccessibleName('Tone check');
    await page.getByRole('button', { name: 'Play a quiet tone' }).click();
    await expect.poll(async () => (await tabOf(ui, id))?.audible).toBe(true);
    await expect(selectedTab(ui)).toHaveAccessibleName('Tone check, playing audio');

    await chooseInTabMenu(ui, 'Tone check, playing audio', 'Mute site');
    await expect.poll(async () => (await tabOf(ui, id))?.muted).toBe(true);
    expect(await mutedAt(app, TONE)).toEqual([true]);
    await expect(selectedTab(ui)).toHaveAccessibleName('Tone check, muted');

    await chooseInTabMenu(ui, 'Tone check, muted', 'Unmute site');
    await expect.poll(async () => (await tabOf(ui, id))?.muted).toBe(false);
    expect(await mutedAt(app, TONE)).toEqual([false]);
    await expect(selectedTab(ui)).toHaveAccessibleName('Tone check, playing audio');

    // Chromium waits a moment before it calls a tab silent.
    await page.getByRole('button', { name: 'Stop the tone' }).click();
    await expect.poll(async () => (await tabOf(ui, id))?.audible, { timeout: 15_000 }).toBe(false);
    await expect(selectedTab(ui)).toHaveAccessibleName('Tone check');
  });
});

test.describe('Oriel’s own pages', () => {
  test('one opens next to the active tab, is found again in its own tab, and takes the place of a new tab page', async ({
    app,
    ui,
  }) => {
    await show(app, ui, HELLO);
    const hello = (await activeId(ui)) ?? '';
    const second = await openTab(app, ui, SECOND);
    await ui.getByRole('tab', { name: 'Hello fixture' }).click();
    await expect.poll(() => activeId(ui)).toBe(hello);

    // From a web page: a new tab, right after the active one.
    await chooseInOrielMenu(ui, 'History');
    await expect.poll(() => tabCount(ui)).toBe(3);
    const history = (await tabsOf(ui))[1];
    expect(history).toMatchObject({
      url: HISTORY_URL,
      content: { kind: 'internal', page: 'history' },
    });
    const historyId = history?.id ?? '';
    expect((await tabsOf(ui)).map((tab) => tab.id)).toEqual([hello, historyId, second]);
    expect(await activeId(ui)).toBe(historyId);
    await expect.poll(() => stripNames(ui)).toEqual(['Hello fixture', 'History', 'Second page']);
    await expect(selectedTab(ui)).toHaveAccessibleName('History');
    await expect(ui.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();

    // Asked for again from another tab: the tab that has it comes forward, and nothing is added.
    await ui.getByRole('tab', { name: 'Second page' }).click();
    await expect.poll(() => activeId(ui)).toBe(second);
    await chooseInOrielMenu(ui, 'History');
    await expect.poll(() => activeId(ui)).toBe(historyId);
    expect(await tabCount(ui)).toBe(3);
    await expect(selectedTab(ui)).toHaveAccessibleName('History');
    await expect.poll(() => stripNames(ui)).toEqual(['Hello fixture', 'History', 'Second page']);

    // From a new tab page: that tab becomes the page, and the strip keeps its number of tabs.
    await ui.getByRole('button', { name: 'New tab', exact: true }).click();
    await expect.poll(async () => (await activeTab(ui))?.url).toBe(NEW_TAB_URL);
    const fresh = (await activeId(ui)) ?? '';
    expect(await tabCount(ui)).toBe(4);
    await chooseInOrielMenu(ui, 'Settings');
    await expect.poll(async () => (await tabOf(ui, fresh))?.url).toBe(SETTINGS_URL);
    expect(await activeId(ui)).toBe(fresh);
    expect(await tabCount(ui)).toBe(4);
    await expect
      .poll(() => stripNames(ui))
      .toEqual(['Hello fixture', 'History', 'Second page', 'Settings']);
    await expect(ui.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  });

  test('a tab on one of them shows that page’s icon, where a site’s tab shows the site’s own or the globe', async ({
    app,
    ui,
  }) => {
    await show(app, ui, HELLO);
    await openTab(app, ui, ICON);
    await chooseInOrielMenu(ui, 'History');
    await ui.getByRole('button', { name: 'New tab', exact: true }).click();
    await expect
      .poll(() => stripNames(ui))
      .toEqual(['Hello fixture', 'Icon check', 'History', 'New tab']);
    await expect.poll(async () => (await tabsOf(ui))[1]?.favicon ?? '').toMatch(SERVED_ICON);

    /** Each tab's icon in strip order: its address, and whether the image was drawn. */
    const icons = (): Promise<{ src: string; drawn: boolean }[]> =>
      ui
        .getByRole('tab')
        .locator('img.ori-favicon')
        .evaluateAll((images) =>
          images.map((image) => ({
            src: image.getAttribute('src') ?? '',
            drawn:
              (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0,
          })),
        );
    // Drawn, each of them: the window UI's content security policy lets these images through.
    await expect
      .poll(async () => (await icons()).map((icon) => icon.drawn))
      .toEqual([true, true, true, true]);
    const [globe, site, history, newTab] = (await icons()).map((icon) => icon.src);
    // A site without an icon keeps the globe, and a site with one shows it: the main process fetched it.
    expect(globe).toMatch(DRAWING);
    expect(site).toMatch(SERVED_ICON);
    // Oriel's pages have an icon each, which the window UI draws itself: nothing is fetched for them.
    expect(history).toMatch(DRAWING);
    expect(newTab).toMatch(DRAWING);
    expect(new Set([globe, history, newTab]).size).toBe(3);
    expect((await tabsOf(ui)).map((tab) => tab.favicon === null)).toEqual([
      true,
      false,
      true,
      true,
    ]);
  });
});

test.describe('closed tabs', () => {
  /** As many as the browser keeps to reopen (`CLOSED_TABS_KEPT`), and one more. */
  const CLOSED = 26;

  test('twenty-five closed tabs are kept to reopen, newest first, and the one closed first is gone', async ({
    app,
    ui,
  }) => {
    const address = (n: number): string => `${HELLO}?n=${n}`;
    // The window keeps its first tab, so that closing the others never closes the window.
    const kept = (await activeId(ui)) ?? '';
    for (let n = 1; n <= CLOSED; n++) {
      await invoke(ui, 'tab:new', { url: address(n), background: true });
      await pageByUrl(app, address(n));
    }
    await expect.poll(() => tabCount(ui)).toBe(CLOSED + 1);

    // One at a time, in order, each gone before the next is closed: the order they are kept in is known.
    for (let n = 1; n <= CLOSED; n++) {
      const tab = (await tabsOf(ui)).find((each) => each.url === address(n));
      await invoke(ui, 'tab:close', { id: tab?.id ?? '' });
      await expect.poll(() => tabCount(ui)).toBe(CLOSED + 1 - n);
    }
    expect((await tabsOf(ui)).map((tab) => tab.id)).toEqual([kept]);
    expect((await slice(ui, 'tabs')).canReopenClosed).toBe(true);

    for (let n = CLOSED; n > 1; n--) {
      expect(await invoke(ui, 'tab:reopen'), `reopening ${address(n)}`).toBe(true);
      await expect.poll(async () => (await activeTab(ui))?.url).toBe(address(n));
    }
    expect(await invoke(ui, 'tab:reopen')).toBe(false);
    expect((await slice(ui, 'tabs')).canReopenClosed).toBe(false);

    const reopened = (await tabsOf(ui)).map((tab) => tab.url).filter((url) => url !== NEW_TAB_URL);
    expect(reopened).toHaveLength(CLOSED - 1);
    expect(reopened).not.toContain(address(1));
    // The Oriel menu says the same: there is nothing left to reopen.
    await ui.getByRole('button', { name: 'Oriel menu' }).click();
    await expect(ui.getByRole('menuitem', { name: 'Reopen closed tab' })).toBeDisabled();
    await ui.keyboard.press('Escape');
    await expect(ui.getByRole('menu')).toBeHidden();
  });
});

test.describe('developer tools', () => {
  /** Whether the page at `url` has its developer tools open; `null` when there is no such page. */
  const toolsOpen = (app: ElectronApplication, url: string): Promise<boolean | null> =>
    app.evaluate(
      ({ webContents }, address) =>
        webContents
          .getAllWebContents()
          .find((each) => each.getURL() === address)
          ?.isDevToolsOpened() ?? null,
      url,
    );
  /** The developer tools' own pages that are still there. */
  const toolsPages = (app: ElectronApplication): Promise<string[]> =>
    app.evaluate(({ webContents }) =>
      webContents
        .getAllWebContents()
        .map((each) => each.getURL())
        .filter((url) => url.startsWith('devtools:')),
    );

  test('the command opens them for the active tab and closes them again, and a closed tab leaves none behind', async ({
    app,
    ui,
  }) => {
    await show(app, ui, HELLO);
    await openTab(app, ui, SECOND);

    await chooseMenuItem(app, 'view.devtools');
    await expect.poll(() => toolsOpen(app, SECOND)).toBe(true);
    expect(await toolsOpen(app, HELLO)).toBe(false);
    await expect.poll(async () => (await toolsPages(app)).length).toBe(1);

    await chooseMenuItem(app, 'view.devtools');
    await expect.poll(() => toolsOpen(app, SECOND)).toBe(false);
    await expect.poll(() => toolsPages(app)).toEqual([]);

    await chooseMenuItem(app, 'view.devtools');
    await expect.poll(() => toolsOpen(app, SECOND)).toBe(true);
    await expect.poll(async () => (await toolsPages(app)).length).toBe(1);
    await ui.getByRole('button', { name: 'Close Second page' }).click();
    await expect.poll(() => tabCount(ui)).toBe(1);
    await expect.poll(() => toolsPages(app)).toEqual([]);
  });
});
