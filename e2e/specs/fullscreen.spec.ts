import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ElectronApplication, Page } from '@playwright/test';
import type { FullscreenNotice } from '@oriel/contract';
import { NOTICE_GRACE_MS } from '../../electron/main/windows/fullscreen-notice';
import { noticeBounds, type Rect, type Size } from '../../electron/main/windows/layout';
import { UI_DRAW_LIMIT_MS } from '../../electron/main/windows/ui-wait';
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
  test,
  UI,
} from '../support/app';

const SCREEN = `${SITE}/fullscreen`;
const HELLO = `${SITE}/hello`;
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface Geometry {
  /** The page's native view fills the window's content area. */
  readonly fills: boolean;
  /** How far below the top of the window the page's view starts. */
  readonly top: number;
  readonly windowFullscreen: boolean;
}

/** Where the native view of the page at `url` is, and whether the window is in full screen. */
function geometry(app: ElectronApplication, url: string): Promise<Geometry> {
  return app.evaluate(({ BaseWindow, webContents }, address) => {
    const [window] = BaseWindow.getAllWindows();
    const contents = webContents.getAllWebContents().find((each) => each.getURL() === address);
    const view = window?.contentView.children.find(
      (each) =>
        'webContents' in each && (each as { webContents: unknown }).webContents === contents,
    );
    const content = window?.contentView.getBounds();
    const bounds = view?.getBounds();
    return {
      fills:
        !!content &&
        !!bounds &&
        bounds.x === 0 &&
        bounds.y === 0 &&
        bounds.width === content.width &&
        bounds.height === content.height,
      top: bounds?.y ?? -1,
      windowFullscreen: window?.isFullScreen() ?? false,
    };
  }, url);
}

const pageFullscreen = async (ui: Page): Promise<boolean> =>
  (await slice(ui, 'window')).pageFullscreen;

/** The notice that a page has the whole screen, as the main process tells the window UI of it. */
const notice = async (ui: Page): Promise<FullscreenNotice | null> =>
  (await slice(ui, 'window')).fullscreenNotice;

interface Layers {
  /** Which of the two lies above the other: the window UI's view, or the view of the page at the address. */
  readonly top: 'ui' | 'page';
  readonly ui: Rect;
  readonly page: Rect;
  /** The page's view is drawn: a tab that is not on show has its view hidden. */
  readonly shown: boolean;
  readonly content: Size;
}

const NOWHERE: Rect = { x: 0, y: 0, width: 0, height: 0 };

/** Where the window UI's view and the view of the page at `url` are, and which is above the other. */
function layers(app: ElectronApplication, url: string): Promise<Layers> {
  return app.evaluate(
    ({ BaseWindow }, [address, uiPattern, nowhere]) => {
      const [window] = BaseWindow.getAllWindows();
      const addressOf = (view: unknown): string =>
        (view as { webContents?: { getURL(): string } }).webContents?.getURL() ?? '';
      const children = window?.contentView.children ?? [];
      const uiAt = children.findIndex((view) => new RegExp(uiPattern).test(addressOf(view)));
      const pageAt = children.findIndex((view) => addressOf(view) === address);
      const content = window?.contentView.getBounds();
      return {
        top: uiAt > pageAt ? ('ui' as const) : ('page' as const),
        ui: children[uiAt]?.getBounds() ?? nowhere,
        page: children[pageAt]?.getBounds() ?? nowhere,
        shown: children[pageAt]?.getVisible() ?? false,
        content: { width: content?.width ?? 0, height: content?.height ?? 0 },
      };
    },
    [url, UI.source, NOWHERE] as const,
  );
}

const whole = (content: Size): Rect => ({ x: 0, y: 0, ...content });

/** Has the page note each press it gets from now on: `mousedown`, `keydown:f`, `keydown:f:repeat`. */
const record = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const seen: string[] = [];
    (globalThis as unknown as { pressesSeen: string[] }).pressesSeen = seen;
    addEventListener('mousedown', () => seen.push('mousedown'), true);
    addEventListener(
      'keydown',
      (event) => seen.push(`keydown:${event.key}${event.repeat ? ':repeat' : ''}`),
      true,
    );
  });
const seen = (page: Page): Promise<string[]> =>
  page.evaluate(() => (globalThis as unknown as { pressesSeen: string[] }).pressesSeen);

/**
 * Starts a clock in the main process for the page at `url`: from the moment it gives the screen back to the
 * moment its view is back in the page area, under the window's own parts. Read it with `heldFor`.
 */
function timeTheWayBack(app: ElectronApplication, url: string): Promise<void> {
  return app.evaluate(({ BaseWindow, webContents }, address) => {
    const [window] = BaseWindow.getAllWindows();
    const contents = webContents.getAllWebContents().find((each) => each.getURL() === address);
    const view = window?.contentView.children.find(
      (each) =>
        'webContents' in each && (each as { webContents: unknown }).webContents === contents,
    );
    const clock: { left: number | null; placed: number | null } = { left: null, placed: null };
    (globalThis as unknown as { wayBack: typeof clock }).wayBack = clock;
    // Listeners run in the order they were added: Oriel's own has moved the views when this one runs.
    contents?.once('leave-html-full-screen', () => {
      clock.left = performance.now();
      const watch = setInterval(() => {
        if (!view || view.getBounds().y > 0) {
          clock.placed = performance.now();
          clearInterval(watch);
        }
      }, 2);
    });
  }, url);
}

/** For how long the page went on covering the window after it had given the screen back, in milliseconds. */
async function heldFor(app: ElectronApplication): Promise<number> {
  const read = (): Promise<number | null> =>
    app.evaluate(() => {
      const { wayBack } = globalThis as unknown as {
        wayBack: { left: number | null; placed: number | null };
      };
      return wayBack.left === null || wayBack.placed === null
        ? null
        : wayBack.placed - wayBack.left;
    });
  await expect.poll(read).not.toBeNull();
  return (await read()) ?? Number.NaN;
}

/** Keeps the window UI from doing anything at all, drawing included, for this long from now. */
const stall = (ui: Page, ms: number): Promise<void> =>
  ui.evaluate((time) => {
    setTimeout(() => {
      const end = performance.now() + time;
      while (performance.now() < end) {
        // Busy on purpose.
      }
    }, 0);
  }, ms);

/** Shows the fixture's full screen page in the first tab and has it take the whole screen. */
async function takeScreen(app: ElectronApplication, ui: Page): Promise<{ page: Page; id: string }> {
  const id = (await slice(ui, 'tabs')).activeId ?? '';
  await invoke(ui, 'nav:go', { id, url: SCREEN });
  const page = await pageByUrl(app, SCREEN);
  await page.getByRole('button', { name: 'Enter full screen' }).click();
  await expect(page.locator('#state')).toHaveText('full screen');
  await expect.poll(() => pageFullscreen(ui)).toBe(true);
  return { page, id };
}

/** The page is back in the window, under the toolbar, and the window is out of full screen. */
async function expectBackInWindow(app: ElectronApplication, ui: Page): Promise<void> {
  await expect.poll(() => pageFullscreen(ui)).toBe(false);
  await expect.poll(async () => (await geometry(app, SCREEN)).windowFullscreen).toBe(false);
  await expect.poll(async () => (await geometry(app, SCREEN)).top).toBeGreaterThan(0);
  await expect(ui.locator('.shell')).not.toHaveAttribute('inert');
  await expect(ui.locator('.shell')).toBeVisible();
}

test.describe('a page that takes the whole screen', () => {
  test('fills the window, and Escape gives the screen back', async ({ app, ui }) => {
    const { page } = await takeScreen(app, ui);

    await expect.poll(async () => (await geometry(app, SCREEN)).fills).toBe(true);
    // Nothing of the window's own parts can be reached while the page has the screen.
    await expect(ui.locator('.shell')).toHaveAttribute('inert');

    await pressKey(app, SCREEN, 'Escape');

    await expect(page.locator('#state')).toHaveText('windowed');
    await expectBackInWindow(app, ui);
  });

  test('gives the screen back before a browser shortcut is carried out', async ({ app, ui }) => {
    const { page, id } = await takeScreen(app, ui);

    await pressKey(app, SCREEN, 'T', MOD);

    await expect.poll(async () => (await slice(ui, 'tabs')).tabs.length).toBe(2);
    await expectBackInWindow(app, ui);
    // The page was put away the moment it gave the screen back. On show again, it knows that it did.
    await invoke(ui, 'tab:activate', { id });
    await expect(page.locator('#state')).toHaveText('windowed');
  });

  test('gives the screen back when the window UI has something to show', async ({ app, ui }) => {
    const { page } = await takeScreen(app, ui);

    await invoke(ui, 'layout:overlay', { open: true });

    await expect(page.locator('#state')).toHaveText('windowed');
    await expectBackInWindow(app, ui);
    await invoke(ui, 'layout:overlay', { open: false });
  });

  test('leaves the window out of full screen when its tab is closed', async ({ app, ui }) => {
    await invoke(ui, 'tab:new', { url: HELLO, background: true });
    const { id } = await takeScreen(app, ui);

    await invoke(ui, 'tab:close', { id });

    await expect
      .poll(async () => (await slice(ui, 'tabs')).tabs.map((tab) => tab.url))
      .toEqual([HELLO]);
    await expect.poll(() => pageFullscreen(ui)).toBe(false);
    await expect.poll(async () => (await geometry(app, HELLO)).windowFullscreen).toBe(false);
  });

  test('leaves the window in full screen when the person had put it there', async ({ app, ui }) => {
    test.skip(
      process.platform === 'linux',
      'The virtual display the tests run on has no window manager to put a window in full screen.',
    );
    await invoke(ui, 'command:run', { id: 'view.fullscreen' });
    const entered = await expect
      .poll(async () => (await slice(ui, 'window')).fullscreen)
      .toBe(true)
      .then(
        () => true,
        () => false,
      );
    // A locked screen keeps every window out of full screen. Continuous integration never skips.
    test.skip(
      !entered && !process.env['CI'],
      'The operating system would not put the window in full screen.',
    );
    expect(entered, 'the window is in full screen').toBe(true);
    const { page } = await takeScreen(app, ui);

    await pressKey(app, SCREEN, 'Escape');

    await expect(page.locator('#state')).toHaveText('windowed');
    await expect.poll(() => pageFullscreen(ui)).toBe(false);
    await expect.poll(async () => (await geometry(app, SCREEN)).top).toBeGreaterThan(0);
    expect((await geometry(app, SCREEN)).windowFullscreen).toBe(true);

    // The command takes the window out again.
    await invoke(ui, 'command:run', { id: 'view.fullscreen' });
    await expect.poll(async () => (await slice(ui, 'window')).fullscreen).toBe(false);
  });
});

test.describe('the notice that a page has the whole screen', () => {
  const up = async (app: ElectronApplication): Promise<void> => {
    await expect.poll(async () => (await layers(app, SCREEN)).top).toBe('ui');
  };
  const lines = (ui: Page) => ui.locator('ori-fullscreen-notice').getByRole('status').locator('p');

  test('lies above the page, no larger than itself, and names the site', async ({ app, ui }) => {
    await takeScreen(app, ui);

    await up(app);
    const { ui: view, page, content } = await layers(app, SCREEN);
    // The window UI's view is the notice and ends where the notice ends: every press beside it is the page's.
    expect(view).toEqual(noticeBounds(content));
    expect(view.width).toBeLessThan(content.width);
    expect(page).toEqual(whole(content));
    expect(await notice(ui)).toEqual({ origin: SITE });
    await expect(lines(ui)).toHaveText([
      `${new URL(SITE).host} has the whole screen.`,
      'Press Esc to leave.',
    ]);
    // And the UI draws nothing else there: the window's own parts are neither shown nor within reach.
    await expect(ui.locator('.shell')).toBeHidden();
    await expect(ui.locator('.shell')).toHaveAttribute('inert');
  });

  test('stays through a press that comes with the taking of the screen, and goes at the next one', async ({
    app,
    ui,
  }) => {
    const id = (await slice(ui, 'tabs')).activeId ?? '';
    await invoke(ui, 'nav:go', { id, url: SCREEN });
    const page = await pageByUrl(app, SCREEN);
    await record(page);
    // The second click of a double click, or a key struck twice: a press the moment the page has the screen.
    await app.evaluate(({ webContents }, address) => {
      const contents = webContents.getAllWebContents().find((each) => each.getURL() === address);
      contents?.once('enter-html-full-screen', () => {
        for (const type of ['mouseDown', 'mouseUp'] as const) {
          contents.sendInputEvent({ type, x: 300, y: 300, button: 'left', clickCount: 1 });
        }
      });
    }, SCREEN);

    await page.getByRole('button', { name: 'Enter full screen' }).click();
    await expect(page.locator('#state')).toHaveText('full screen');
    await up(app);
    // The page got both presses, the one that asked for the screen and the one that followed it.
    await expect.poll(() => seen(page)).toEqual(['mousedown', 'mousedown']);

    // No clock takes the notice away. A press does, once the first half second is over.
    await wait(NOTICE_GRACE_MS + 250);
    expect(await notice(ui)).toEqual({ origin: SITE });
    expect((await layers(app, SCREEN)).top).toBe('ui');
    await page.mouse.click(300, 300);

    await expect.poll(() => notice(ui)).toBeNull();
    await expect.poll(() => seen(page)).toHaveLength(3);
    // The page is above the UI's view again, which has the window behind it, and the page keeps the screen.
    await expect.poll(async () => (await layers(app, SCREEN)).top).toBe('page');
    const after = await layers(app, SCREEN);
    expect(after.ui).toEqual(whole(after.content));
    expect(after.page).toEqual(whole(after.content));
    await expect(page.locator('#state')).toHaveText('full screen');
  });

  test('stays through a key that is held, and goes at the next key', async ({ app, ui }) => {
    const { page } = await takeScreen(app, ui);
    await up(app);
    await record(page);
    await wait(NOTICE_GRACE_MS + 250);

    // The key that asked for the screen may still be down. It repeats, and is one press however long it lasts.
    await app.evaluate(({ webContents }, address) => {
      const contents = webContents.getAllWebContents().find((each) => each.getURL() === address);
      for (let repeat = 0; repeat < 3; repeat++) {
        contents?.sendInputEvent({ type: 'keyDown', keyCode: 'F', modifiers: ['isautorepeat'] });
      }
    }, SCREEN);
    await expect
      .poll(() => seen(page))
      .toEqual(['keydown:f:repeat', 'keydown:f:repeat', 'keydown:f:repeat']);
    expect(await notice(ui)).toEqual({ origin: SITE });

    await pressKey(app, SCREEN, 'G');
    await expect.poll(() => notice(ui)).toBeNull();
    // The key that took the notice away was the page's too.
    await expect.poll(() => seen(page)).toHaveLength(4);
    expect((await seen(page)).at(-1)).toBe('keydown:g');
    await expect(page.locator('#state')).toHaveText('full screen');
  });

  test('goes at a press on the notice itself, and the page has the keyboard again', async ({
    app,
    ui,
    focus: _focus,
  }) => {
    const { page } = await takeScreen(app, ui);
    await up(app);
    await record(page);
    await wait(NOTICE_GRACE_MS + 250);

    // A press on the notice lands in the window UI's view, and takes the keyboard there with it.
    await giveFocus(app, UI);
    await expect.poll(() => hasFocus(app, SCREEN)).toBe(false);
    const { ui: view } = await layers(app, SCREEN);
    await ui.mouse.move(view.width / 2, view.height / 2);
    await ui.mouse.down();

    // The notice goes at the press, and the main process gives the page the keyboard back by itself: it waits
    // neither for the button to come up nor for the window UI to hand the keyboard on.
    await expect.poll(() => notice(ui)).toBeNull();
    await expect.poll(() => hasFocus(app, SCREEN)).toBe(true);
    await ui.mouse.up();
    await expect.poll(async () => (await layers(app, SCREEN)).top).toBe('page');
    // The press was the notice's, not the page's, and the page keeps the screen.
    expect(await seen(page)).toEqual([]);
    await expect(page.locator('#state')).toHaveText('full screen');

    // The next key is the page's again: Escape gives the screen back.
    await pressKey(app, SCREEN, 'Escape');
    await expect(page.locator('#state')).toHaveText('windowed');
    await expectBackInWindow(app, ui);
  });

  test('stays through a key that the window UI gets, and Escape gives the screen back from there', async ({
    app,
    ui,
    focus: _focus,
  }) => {
    const id = (await slice(ui, 'tabs')).activeId ?? '';
    await invoke(ui, 'nav:go', { id, url: SCREEN });
    const page = await pageByUrl(app, SCREEN);
    // A page may take the screen for some seconds after a press in it. By then the person may have gone on to
    // the window's own parts, the address field say, and the keyboard with them. (A click sent by the test
    // leaves the keyboard where it is.)
    await giveFocus(app, UI);
    await page.getByRole('button', { name: 'Enter full screen' }).click();
    await expect(page.locator('#state')).toHaveText('full screen');
    await up(app);
    expect(await hasFocus(app, SCREEN)).toBe(false);
    await record(page);
    await wait(NOTICE_GRACE_MS + 250);

    // What is typed now was never meant for that page: it gets no key and no keyboard, and the notice stays.
    await pressKey(app, UI, 'F');
    await wait(250);
    expect(await notice(ui)).toEqual({ origin: SITE });
    expect((await layers(app, SCREEN)).top).toBe('ui');
    expect(await hasFocus(app, SCREEN)).toBe(false);
    expect(await seen(page)).toEqual([]);

    // Escape gives the screen back from there too, as the notice says.
    await pressKey(app, UI, 'Escape');
    await expect(page.locator('#state')).toHaveText('windowed');
    await expectBackInWindow(app, ui);
    expect(await notice(ui)).toBeNull();
  });

  test('goes with the screen at Escape, and the page has its place when the UI has drawn the window again', async ({
    app,
    ui,
  }, testInfo) => {
    const { page } = await takeScreen(app, ui);
    await up(app);
    await timeTheWayBack(app, SCREEN);

    await pressKey(app, SCREEN, 'Escape');

    await expect(page.locator('#state')).toHaveText('windowed');
    await expectBackInWindow(app, ui);
    expect(await notice(ui)).toBeNull();
    const after = await layers(app, SCREEN);
    expect(after.top).toBe('page');
    expect(after.ui).toEqual(whole(after.content));
    // The page covered the window until the UI had drawn the window's parts and said so. That the time limit
    // was not what gave the page its place shows in how soon it had it.
    const held = await heldFor(app);
    testInfo.annotations.push({
      type: 'the page was held over the window for',
      description: `${Math.round(held)} ms`,
    });
    expect(held).toBeLessThan(UI_DRAW_LIMIT_MS - 50);

    // Each time the page takes the screen, the notice comes again. Where the window leaves full screen in an
    // animation (macOS), no page is let take the screen until it has arrived: the button is pressed until one is.
    await expect(async () => {
      await page.getByRole('button', { name: 'Enter full screen' }).click();
      await expect(page.locator('#state')).toHaveText('full screen', { timeout: 500 });
    }).toPass();
    await expect.poll(() => notice(ui)).toEqual({ origin: SITE });
    await up(app);
  });

  test('waits for a window UI that is slow to draw, but holds the page no longer than the time limit', async ({
    app,
    ui,
  }) => {
    const id = (await slice(ui, 'tabs')).activeId ?? '';
    await invoke(ui, 'nav:go', { id, url: SCREEN });
    const page = await pageByUrl(app, SCREEN);

    // The notice comes when the UI has drawn it: until then the page shows alone, with the UI's view behind
    // it, already as small as the notice.
    await stall(ui, 2000);
    await wait(100);
    await page.getByRole('button', { name: 'Enter full screen' }).click();
    await expect(page.locator('#state')).toHaveText('full screen');
    await wait(700);
    const waiting = await layers(app, SCREEN);
    expect(waiting.top).toBe('page');
    expect(waiting.ui).toEqual(noticeBounds(waiting.content));
    await up(app);

    // The page gives the screen back and covers the window while the UI owes the window's parts. Past the time
    // limit it has its place, whether the UI has drawn them or not.
    await timeTheWayBack(app, SCREEN);
    await stall(ui, 3000);
    await wait(100);
    await pressKey(app, SCREEN, 'Escape');
    await expect(page.locator('#state')).toHaveText('windowed');
    const held = await heldFor(app);
    expect(held).toBeGreaterThanOrEqual(UI_DRAW_LIMIT_MS - 50);
    expect(held).toBeLessThan(UI_DRAW_LIMIT_MS + 1000);
    await expectBackInWindow(app, ui);
  });

  test('puts the page away, when a shortcut opens a tab under the notice, once the UI has drawn that tab', async ({
    app,
    ui,
  }, testInfo) => {
    const { page, id } = await takeScreen(app, ui);
    await up(app);
    await timeTheWayBack(app, SCREEN);

    await pressKey(app, SCREEN, 'T', MOD);

    await expect.poll(async () => (await slice(ui, 'tabs')).tabs.length).toBe(2);
    await expectBackInWindow(app, ui);
    const away = await layers(app, SCREEN);
    expect(away.shown).toBe(false);
    expect(away.top).toBe('ui');
    expect(away.ui).toEqual(whole(away.content));
    // It was the UI's word that put the page away, not the time limit.
    const held = await heldFor(app);
    testInfo.annotations.push({
      type: 'the page covered the window for',
      description: `${Math.round(held)} ms`,
    });
    expect(held).toBeLessThan(UI_DRAW_LIMIT_MS - 50);
    // On show again, the page knows that it gave the screen back.
    await invoke(ui, 'tab:activate', { id });
    await expect(page.locator('#state')).toHaveText('windowed');
    await expect.poll(async () => (await layers(app, SCREEN)).shown).toBe(true);
  });

  test('lets the page cover the window meanwhile, and no longer than the time limit when the UI is slow', async ({
    app,
    ui,
  }) => {
    const { page, id } = await takeScreen(app, ui);
    await up(app);
    await timeTheWayBack(app, SCREEN);

    // The UI is busy when the shortcut comes. Its view has the window again and still shows the notice, and
    // the new tab is one the UI draws: the page that gave the screen back is on show no longer, and is all
    // there is to cover that picture.
    await stall(ui, 2500);
    await wait(100);
    await pressKey(app, SCREEN, 'T', MOD);
    await wait(UI_DRAW_LIMIT_MS / 4);
    const covering = await layers(app, SCREEN);
    expect(covering.shown).toBe(true);
    expect(covering.top).toBe('page');
    expect(covering.page).toEqual(whole(covering.content));
    expect(covering.ui).toEqual(whole(covering.content));

    // Past the time limit it is put away, in the place of a page, whether the UI has drawn or not.
    const held = await heldFor(app);
    expect(held).toBeGreaterThanOrEqual(UI_DRAW_LIMIT_MS - 50);
    expect(held).toBeLessThan(UI_DRAW_LIMIT_MS + 1000);
    const away = await layers(app, SCREEN);
    expect(away.shown).toBe(false);
    expect(away.top).toBe('ui');
    await expect.poll(async () => (await slice(ui, 'tabs')).tabs.length).toBe(2);
    await expectBackInWindow(app, ui);
    await invoke(ui, 'tab:activate', { id });
    await expect(page.locator('#state')).toHaveText('windowed');
  });

  test('names a page opened from a file as a file', async ({ app, ui }, testInfo) => {
    const saved = testInfo.outputPath('saved-fullscreen.html');
    await mkdir(path.dirname(saved), { recursive: true });
    await writeFile(saved, await (await fetch(SCREEN)).text());
    const id = (await slice(ui, 'tabs')).activeId ?? '';
    await invoke(ui, 'nav:go', { id, url: pathToFileURL(saved).href });
    const page = await pageByUrl(app, /^file:.*\/saved-fullscreen\.html$/);

    await page.getByRole('button', { name: 'Enter full screen' }).click();

    await expect(page.locator('#state')).toHaveText('full screen');
    // Every file on the computer is one origin to Chromium: the notice names no address for it.
    await expect.poll(() => notice(ui)).toEqual({ origin: 'file://' });
    await expect.poll(async () => (await layers(app, page.url())).top).toBe('ui');
    await expect(lines(ui)).toHaveText(['This file has the whole screen.', 'Press Esc to leave.']);
  });
});
