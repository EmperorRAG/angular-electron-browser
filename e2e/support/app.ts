import {
  type ElectronApplication,
  _electron,
  expect,
  type Locator,
  type Page,
  test as base,
} from '@playwright/test';
import type {
  InvokeArg,
  InvokeChannel,
  InvokeResult,
  OrielBridge,
  SliceName,
  Slices,
} from '@oriel/contract';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { holdToQuit, quitAll } from './quit';

const ROOT = path.resolve(__dirname, '../..');

/** The fixture site (`tools/fixture-server.mjs`). */
export const SITE = `http://127.0.0.1:${process.env['ORIEL_FIXTURE_PORT'] ?? 4310}`;

/** The window UI's address. Every other page of the app is a tab. */
export const UI = /^oriel:\/\/chrome\//;

export interface OrielFixtures {
  /** A fresh profile folder per test, removed afterwards. */
  readonly profile: string;
  readonly app: ElectronApplication;
  /** The window UI: the Angular shell. */
  readonly ui: Page;
  /** Console errors and uncaught exceptions of the window UI, collected from launch. */
  readonly uiErrors: string[];
  /**
   * Ask for this in a test that asserts where keyboard focus is. It brings the app's window to the front, and
   * skips the test when the operating system will not let it have focus (a locked screen, or a person typing in
   * another app). Continuous integration never skips: there the test fails instead.
   */
  readonly focus: void;
}

/**
 * Finds one of the app's pages by its address. The window holds several web contents (the UI and one per tab),
 * so "the first window" means nothing here.
 */
export async function pageByUrl(app: ElectronApplication, url: RegExp | string): Promise<Page> {
  const matches = (page: Page): boolean =>
    typeof url === 'string' ? page.url() === url : url.test(page.url());
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const found = app.windows().find(matches);
    if (found) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(
    `No page at ${String(url)}. Open pages: ${
      app
        .windows()
        .map((page) => page.url())
        .join(', ') || 'none'
    }`,
  );
}

/**
 * Starts the app on a profile folder. The `app` fixture does this once per test; a test that needs to quit and
 * start again on the same profile (does a bookmark survive?) calls it itself and closes what it opened.
 */
export function launchApp(
  profile: string,
  env: Readonly<Record<string, string>> = {},
  switches: readonly string[] = [],
): Promise<ElectronApplication> {
  const launched = _electron.launch({
    // Sound goes nowhere: Chromium plays into a stream of its own making, and still says which tab is audible.
    // So a run makes no noise where people work, and a test of sound passes on a computer that has nothing to
    // play it with. `switches` are more of Chromium's own for this start, like `--host-resolver-rules=…`.
    args: ['--disable-audio-output', ...switches, ROOT],
    cwd: ROOT,
    // The app follows the operating system; Playwright must not force a colour scheme on it.
    colorScheme: null,
    // `env` replaces the environment, so pass the rest of it on.
    env: {
      ...process.env,
      ORIEL_E2E: '1',
      ORIEL_USER_DATA_DIR: path.join(profile, 'data'),
      ORIEL_DOWNLOADS_DIR: path.join(profile, 'downloads'),
      ...env,
    },
  });
  // Held to quitting when asked, and to throwing nothing that nothing catches (`quit.ts`).
  return launched.then(holdToQuit);
}

/** The address bar of a window UI. */
export const addressBar = (ui: Page): Locator =>
  ui.getByRole('combobox', { name: 'Address and search bar' });

/**
 * Writes `text` in the address bar in place of what it holds, as a person does: go to the bar, then type.
 *
 * The bar selects what it holds, so that typing replaces it, a moment after it takes focus: it first swaps the
 * short form of the address for the whole one. Nobody types within that moment. A test does, and what it writes
 * is added to the end of the address. So this waits until the bar has selected what it holds.
 */
export async function writeAddress(ui: Page, text: string): Promise<void> {
  const bar = addressBar(ui);
  const arrived = await bar.evaluate((field: HTMLInputElement) => {
    if (document.activeElement === field) {
      return false;
    }
    // A selection left from the last time the bar had focus would look like the one that is waited for.
    field.setSelectionRange(field.value.length, field.value.length);
    field.focus();
    return true;
  });
  if (arrived) {
    await expect
      .poll(() =>
        bar.evaluate(
          (field: HTMLInputElement) =>
            field.selectionStart === 0 && field.selectionEnd === field.value.length,
        ),
      )
      .toBe(true);
  }
  await bar.fill(text);
}

/** The window UI of an app started with `launchApp`, once it has rendered. */
export async function uiOf(app: ElectronApplication): Promise<Page> {
  const ui = await pageByUrl(app, UI);
  await ui.waitForSelector('ori-root [role="tab"]');
  return ui;
}

/**
 * Asks the main process over the window UI's own bridge, exactly as the UI would. For scenarios about the main
 * process whose buttons are tested elsewhere, or do not exist yet.
 */
export function invoke<K extends InvokeChannel>(
  ui: Page,
  channel: K,
  arg?: InvokeArg<K>,
): Promise<InvokeResult<K>> {
  return ui.evaluate(
    ([name, value]) => {
      const bridge = (globalThis as unknown as { oriel: OrielBridge }).oriel;
      return (bridge.invoke as (channel: string, arg: unknown) => Promise<unknown>)(name, value);
    },
    [channel, arg] as const,
  ) as Promise<InvokeResult<K>>;
}

/** One slice of the state, as the main process holds it now. Poll it with `expect.poll` or `expect(...).toPass`. */
export async function slice<K extends SliceName>(ui: Page, name: K): Promise<Slices[K]> {
  return (await invoke(ui, 'state:get'))[name].value;
}

/**
 * The address of the view on top of the window's stack: the window UI while it is raised above the page (a menu,
 * a popup or a dialog is open), otherwise the page on show.
 */
export function stackTop(app: ElectronApplication): Promise<string> {
  return app.evaluate(({ BaseWindow }) => {
    const [window] = BaseWindow.getAllWindows();
    const top = window?.contentView.children.at(-1);
    return top && 'webContents' in top
      ? (top as unknown as { webContents: { getURL(): string } }).webContents.getURL()
      : '';
  });
}

/** Whether the page at `url` has keyboard focus. Ask for the `focus` fixture in a test that asserts it. */
export function hasFocus(app: ElectronApplication, url: string): Promise<boolean> {
  return app.evaluate(
    ({ webContents }, address) =>
      webContents
        .getAllWebContents()
        .find((each) => each.getURL() === address)
        ?.isFocused() ?? false,
    url,
  );
}

/**
 * Gives one of the app's pages keyboard focus, as a click in it does. A click sent by Playwright reaches the
 * page's document but leaves the focus between the window's views where it was.
 */
export function giveFocus(app: ElectronApplication, url: RegExp | string): Promise<void> {
  return app.evaluate(
    ({ webContents }, [address, pattern]) => {
      webContents
        .getAllWebContents()
        .find((each) =>
          pattern === null ? each.getURL() === address : new RegExp(pattern).test(each.getURL()),
        )
        ?.focus();
    },
    [typeof url === 'string' ? url : '', typeof url === 'string' ? null : url.source] as const,
  );
}

export type KeyModifier = 'shift' | 'control' | 'alt' | 'meta';

/** What the shortcut grammar calls `Mod`: Command on macOS, Control elsewhere. */
export const MOD: KeyModifier = process.platform === 'darwin' ? 'meta' : 'control';

/**
 * Presses a key in one of the app's pages as a keyboard does: the main process sees the key before the page.
 * A key press from Playwright's own keyboard starts inside the page and skips that first look, so it cannot test
 * a browser shortcut. `key` is one of Electron's key codes: `T`, `F6`, `Tab`, `1`.
 */
export function pressKey(
  app: ElectronApplication,
  url: RegExp | string,
  key: string,
  ...modifiers: readonly KeyModifier[]
): Promise<void> {
  return app.evaluate(
    ({ webContents }, [address, pattern, keyCode, held]) => {
      const contents = webContents
        .getAllWebContents()
        .find((each) =>
          pattern === null ? each.getURL() === address : new RegExp(pattern).test(each.getURL()),
        );
      if (!contents) {
        throw new Error(`No page at ${pattern ?? address} to press a key in.`);
      }
      contents.sendInputEvent({ type: 'keyDown', keyCode, modifiers: [...held] });
      contents.sendInputEvent({ type: 'keyUp', keyCode, modifiers: [...held] });
    },
    [
      typeof url === 'string' ? url : '',
      typeof url === 'string' ? null : url.source,
      key,
      modifiers,
    ] as const,
  );
}

/** Chooses an item of the application menu, as a click on it does, or as its shortcut does. */
export function chooseMenuItem(
  app: ElectronApplication,
  id: string,
  byShortcut = false,
): Promise<void> {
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

/**
 * Chooses items of the application menu one right after the other, in one turn of the main process: nothing the
 * browser does later (a write that waits its turn, an answer from a page) comes between them.
 */
export function chooseMenuItemsAtOnce(
  app: ElectronApplication,
  ids: readonly string[],
): Promise<void> {
  return app.evaluate(
    ({ BaseWindow, Menu }, itemIds) => {
      const items = itemIds.map((itemId) => {
        const item = Menu.getApplicationMenu()?.getMenuItemById(itemId);
        if (!item) {
          throw new Error(`The application menu has no item "${itemId}".`);
        }
        return item;
      });
      for (const item of items) {
        (item.click as (event: object, window: unknown) => void)(
          { triggeredByAccelerator: false },
          BaseWindow.getAllWindows()[0],
        );
      }
    },
    [...ids],
  );
}

/**
 * For a step the browser may not live to answer, because the step is what ends it: the test waits for the end
 * next. That the step found nothing to act on is still a failure.
 */
export const unlessGone = (error: unknown): void => {
  if (/No page at|has no item/.test(String(error))) {
    throw error;
  }
};

/** Whether the window UI's own view has the keyboard. Ask for the `focus` fixture in a test that asserts it. */
export function uiHasFocus(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(
    ({ webContents }, pattern) =>
      webContents
        .getAllWebContents()
        .find((each) => new RegExp(pattern).test(each.getURL()))
        ?.isFocused() ?? false,
    UI.source,
  );
}

export const test = base.extend<OrielFixtures>({
  profile: async ({}, use) => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'oriel-e2e-'));
    await use(folder);
    try {
      // No Oriel is left to Playwright's worker: one the test left running is closed here (`quit.ts`).
      await quitAll();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  },

  app: async ({ profile }, use) => {
    const app = await launchApp(profile);
    await use(app);
    await app.close();
  },

  uiErrors: async ({ app }, use) => {
    const errors: string[] = [];
    const listen = (page: Page): void => {
      if (!UI.test(page.url())) {
        return;
      }
      page.on('pageerror', (error) => errors.push(`uncaught: ${error.message}`));
      page.on('console', (message) => {
        if (message.type() === 'error') {
          errors.push(`console: ${message.text()}`);
        }
      });
    };
    app.windows().forEach(listen);
    app.on('window', listen);
    await use(errors);
  },

  ui: async ({ app, uiErrors }, use) => {
    await use(await uiOf(app));
    // Whatever a test did with the window UI, none of it wrote text into the page as markup or script, and
    // nothing asked for a way to that the policy does not name.
    expect(
      uiErrors.filter((error) =>
        /Trusted(HTML|Script|ScriptURL|TypePolicy)|trusted-types/.test(error),
      ),
      'the window UI kept to its Trusted Types policy',
    ).toEqual([]);
  },

  focus: async ({ app, ui: _ui }, use, testInfo) => {
    const focused = (): Promise<boolean> =>
      app.evaluate(({ app: electron, BaseWindow }) => {
        const [window] = BaseWindow.getAllWindows();
        if (window && !window.isFocused()) {
          electron.focus({ steal: true });
          window.focus();
        }
        return window?.isFocused() ?? false;
      });
    let has = await focused();
    for (let attempt = 0; !has && attempt < 10; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      has = await focused();
    }
    if (!has && !process.env['CI']) {
      testInfo.skip(true, 'The operating system would not give the app keyboard focus.');
    }
    expect(has, 'the app window has keyboard focus').toBe(true);
    await use();
  },
});

export { expect };
