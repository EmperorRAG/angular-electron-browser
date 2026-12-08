import type { ElectronApplication, Page } from '@playwright/test';
import {
  expect,
  invoke,
  MOD,
  pageByUrl,
  pressKey,
  SITE,
  slice,
  stackTop,
  test,
} from '../support/app';

const SCREEN = `${SITE}/fullscreen`;
const HELLO = `${SITE}/hello`;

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
  await expect(ui.locator('ori-root')).not.toHaveAttribute('inert');
}

test.describe('a page that takes the whole screen', () => {
  test('fills the window above the window UI, and Escape gives the screen back', async ({
    app,
    ui,
  }) => {
    const { page } = await takeScreen(app, ui);

    await expect.poll(async () => (await geometry(app, SCREEN)).fills).toBe(true);
    expect(await stackTop(app)).toBe(SCREEN);
    // Nothing of the UI can be reached while it is covered.
    await expect(ui.locator('ori-root')).toHaveAttribute('inert');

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
