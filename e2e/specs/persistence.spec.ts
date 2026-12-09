import type { ElectronApplication, Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_SETTINGS, NEW_TAB_URL, type OriClearDataRequest } from '@oriel/contract';
import {
  chooseMenuItemsAtOnce,
  expect,
  invoke,
  launchApp,
  pageByUrl,
  SITE,
  slice,
  test,
  UI,
  uiOf,
  unlessGone,
} from '../support/app';

const HELLO = `${SITE}/hello`;
const SECOND = `${SITE}/second`;
const ICON = `${SITE}/icon`;
const LINKS = `${SITE}/links`;
/** The same fixture site under its other name: a different site to the browser. */
const OTHER_SITE = SITE.replace('127.0.0.1', 'localhost');
const SERVED_ICON = /^oriel:\/\/chrome\/_favicon\/[0-9a-f]{32}$/;

/** Where the browser keeps its files in a test's profile folder (`ORIEL_USER_DATA_DIR` is `<profile>/data`). */
const storageOf = (profile: string): string => path.join(profile, 'data', 'oriel');

/**
 * Starts the browser on `profile`, hands its window UI to `work`, and quits it as a person does: the app's own
 * quit, which waits for what is still to be written.
 */
async function run<T>(
  profile: string,
  work: (app: ElectronApplication, ui: Page) => Promise<T>,
): Promise<T> {
  const app = await launchApp(profile);
  try {
    return await work(app, await uiOf(app));
  } finally {
    await app.close();
  }
}

/** Loads `url` in the active tab of the window whose UI is `ui`, as the address bar does. */
async function visit(app: ElectronApplication, ui: Page, url: string): Promise<void> {
  const { activeId } = await slice(ui, 'tabs');
  if (activeId === null) {
    throw new Error('The window has no active tab.');
  }
  await invoke(ui, 'nav:go', { id: activeId, url });
  await pageByUrl(app, url);
}

/** The window UIs of the app: one per window. */
const windowUis = (app: ElectronApplication): Page[] =>
  app.windows().filter((page) => UI.test(page.url()));

/** The tabs of the window whose UI is `ui`: the one on show marked `>`, then `pinned`, the title, the address. */
async function tabsIn(ui: Page): Promise<string[]> {
  const { tabs, activeId } = await slice(ui, 'tabs');
  return tabs.map((tab) =>
    [tab.id === activeId ? '>' : '', tab.pinned ? 'pinned' : '', tab.title, tab.url]
      .filter(Boolean)
      .join(' '),
  );
}

interface Place {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Where the app's first window is. */
const placeOf = (app: ElectronApplication): Promise<Place | undefined> =>
  app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.getBounds());

/** Moves the app's only window, as a person drags and sizes it, and waits until it is there. */
async function moveWindow(app: ElectronApplication, place: Place): Promise<void> {
  await app.evaluate(({ BaseWindow }, to) => BaseWindow.getAllWindows()[0]?.setBounds(to), place);
  await expect.poll(() => placeOf(app)).toEqual(place);
}

/** What the browser has written of its windows, once it has quit. */
const savedSession = (profile: string): unknown =>
  JSON.parse(readFileSync(path.join(storageOf(profile), 'session.json'), 'utf8'));

const query = async (ui: Page, text = '') =>
  (await invoke(ui, 'history:query', { text, limit: 50 })).entries;
const urlsIn = async (ui: Page): Promise<string[]> => (await query(ui)).map((entry) => entry.url);
const indexed = async (ui: Page): Promise<string[]> =>
  (await invoke(ui, 'history:index')).map((entry) => entry.url);

const clearData = (ui: Page, request: Partial<OriClearDataRequest>): Promise<void> =>
  invoke(ui, 'data:clear', {
    range: 'hour',
    history: false,
    cookies: false,
    cache: false,
    downloads: false,
    ...request,
  });

/** The cookies of the normal profile, as `domain name`, read in the main process. */
function cookies(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(async ({ session }) =>
    (await session.fromPartition('persist:oriel-browsing').cookies.get({}))
      .map((cookie) => `${cookie.domain ?? ''} ${cookie.name}`)
      .sort(),
  );
}

test.describe('what outlives the browser', () => {
  test('a bookmark and a setting are there after a relaunch', async ({ profile }) => {
    await run(profile, async (_app, ui) => {
      await invoke(ui, 'bookmarks:add', { title: 'Tide tables', url: 'https://tides.example/' });
      await invoke(ui, 'settings:set', {
        showHomeButton: true,
        homepage: 'https://tides.example/',
      });
    });
    expect(existsSync(path.join(storageOf(profile), 'settings.json'))).toBe(true);
    expect(existsSync(path.join(storageOf(profile), 'bookmarks.json'))).toBe(true);

    await run(profile, async (_app, ui) => {
      expect((await slice(ui, 'bookmarks')).items).toContainEqual(
        expect.objectContaining({ title: 'Tide tables', url: 'https://tides.example/' }),
      );
      expect(await slice(ui, 'settings')).toMatchObject({
        showHomeButton: true,
        homepage: 'https://tides.example/',
      });
    });
  });

  test('a damaged settings file gives the defaults and a browser that starts', async ({
    profile,
  }) => {
    const damaged = '{"showHomeButton": tr';
    mkdirSync(storageOf(profile), { recursive: true });
    writeFileSync(path.join(storageOf(profile), 'settings.json'), damaged);

    await run(profile, async (_app, ui) => {
      expect(await slice(ui, 'settings')).toEqual(DEFAULT_SETTINGS);
      await expect(ui.getByRole('tab')).toHaveText(['New tab']);
      // A change is saved as a good file again.
      await invoke(ui, 'settings:set', { showHomeButton: true });
    });
    // Set aside, never deleted.
    expect(readFileSync(path.join(storageOf(profile), 'settings.json.corrupt'), 'utf8')).toBe(
      damaged,
    );
    expect(
      JSON.parse(readFileSync(path.join(storageOf(profile), 'settings.json'), 'utf8')),
    ).toMatchObject({ showHomeButton: true });
  });
});

test.describe('the last session', () => {
  /**
   * Somewhere a person might leave a window: not where a new one opens, and not the whole of the screen. It
   * fits the smallest screen the tests run on, 1024 by 768 less a menu bar and a Dock. A place that does not fit
   * is not kept: the system moves the window as it is put there, or the browser does when it brings it back.
   */
  const PLACE: Place = { x: 60, y: 60, width: 880, height: 600 };

  test('comes back after a relaunch: the window where it was, its tabs with their histories, and nothing visited twice', async ({
    profile,
  }) => {
    await run(profile, async (app, ui) => {
      await moveWindow(app, PLACE);
      await visit(app, ui, HELLO);
      await visit(app, ui, SECOND);
      const { activeId } = await slice(ui, 'tabs');
      await invoke(ui, 'tab:pin', { id: activeId ?? '', pinned: true });
      await invoke(ui, 'tab:new', { url: ICON, background: true });
      await pageByUrl(app, ICON);
      await expect.poll(() => urlsIn(ui)).toEqual([ICON, SECOND, HELLO]);
      await expect
        .poll(() => tabsIn(ui))
        .toEqual([`> pinned Second page ${SECOND}`, `Icon check ${ICON}`]);

      // A private window is the one used last when the browser quits, and leaves nothing behind.
      await invoke(ui, 'command:run', { id: 'window.newPrivate' });
      await expect.poll(() => windowUis(app).length).toBe(2);
      const privateUi = windowUis(app).find((page) => page !== ui);
      await privateUi?.waitForSelector('ori-root [role="tab"]');
      if (privateUi) {
        await visit(app, privateUi, LINKS);
      }
    });
    expect(savedSession(profile)).toMatchObject({
      version: 1,
      windows: [{ bounds: PLACE, tabs: [{ pinned: true, active: true }, { pinned: false }] }],
      place: { bounds: PLACE },
    });
    expect(JSON.stringify(savedSession(profile))).not.toContain(LINKS);
    // Where each page is and what it is called: nothing of what a page held, which could be a form's password.
    expect(JSON.stringify(savedSession(profile))).not.toContain('pageState');

    await run(profile, async (app, ui) => {
      expect(windowUis(app)).toHaveLength(1);
      expect((await slice(ui, 'window')).private).toBe(false);
      await expect.poll(() => placeOf(app)).toEqual(PLACE);

      // The tab on show loads its page. The other is in the strip with its title, and loads when it is shown.
      await pageByUrl(app, SECOND);
      await expect
        .poll(() => tabsIn(ui))
        .toEqual([`> pinned Second page ${SECOND}`, `Icon check ${ICON}`]);
      expect(app.windows().map((page) => page.url())).not.toContain(ICON);

      // Its way back is there.
      const [first, second] = (await slice(ui, 'tabs')).tabs;
      expect(first?.canGoBack).toBe(true);
      await invoke(ui, 'nav:back', { id: first?.id ?? '' });
      await pageByUrl(app, HELLO);
      await invoke(ui, 'tab:activate', { id: second?.id ?? '' });
      await pageByUrl(app, ICON);

      // Coming back, stepping back and being shown again are no visits. Going somewhere new is one.
      await visit(app, ui, LINKS);
      await expect.poll(() => urlsIn(ui)).toEqual([LINKS, ICON, SECOND, HELLO]);
    });
  });

  test('leaving writes what the last moment changed, however often the way out is taken meanwhile', async ({
    profile,
  }) => {
    const app = await launchApp(profile);
    const ui = await uiOf(app);
    await visit(app, ui, HELLO);
    // What a page is called arrives a moment after the page, and is part of what is kept of a tab: a way out
    // taken before it keeps the tab without one.
    await expect.poll(() => tabsIn(ui)).toEqual([`> Hello fixture ${HELLO}`]);
    const running = app.process();
    const left = app.waitForEvent('close', { timeout: 20_000 });
    // In one turn of the main process, so that no write that was waiting anyway can have put it on disk: a new
    // tab, and then the way out twice over, as a key that is held down takes it. The second time arrives while
    // the files are being written, and must wait for them like the first.
    await chooseMenuItemsAtOnce(app, ['tab.new', 'app.quit', 'app.quit']).catch(unlessGone);
    await left;
    // It ended by itself, and not by falling over.
    expect(running.exitCode).toBe(0);
    expect(savedSession(profile)).toMatchObject({
      windows: [{ tabs: [{ active: false }, { active: true }] }],
    });

    await run(profile, async (_again, restored) => {
      await expect
        .poll(() => tabsIn(restored))
        .toEqual([`Hello fixture ${HELLO}`, `> New tab ${NEW_TAB_URL}`]);
    });
  });

  test('a tab that is not shown in a run keeps its history for the next one', async ({
    profile,
  }) => {
    /** The addresses each saved tab holds, in order. */
    const savedAddresses = (): string[][] => {
      const saved = savedSession(profile) as {
        windows: { tabs: { entries: { url: string }[] }[] }[];
      };
      return (saved.windows[0]?.tabs ?? []).map((tab) => tab.entries.map((entry) => entry.url));
    };

    await run(profile, async (app, ui) => {
      await visit(app, ui, HELLO);
      await visit(app, ui, SECOND);
      await invoke(ui, 'tab:new', { url: ICON });
      await pageByUrl(app, ICON);
    });
    const [first] = savedAddresses();
    expect(first?.slice(-2)).toEqual([HELLO, SECOND]);

    // The first tab stays in the strip, unshown. Something else changes, so the session is written again.
    await run(profile, async (app, ui) => {
      await pageByUrl(app, ICON);
      await visit(app, ui, LINKS);
      expect(app.windows().map((page) => page.url())).not.toContain(SECOND);
    });
    expect(savedAddresses()).toEqual([first, expect.arrayContaining([ICON, LINKS])]);

    await run(profile, async (app, ui) => {
      const [tab] = (await slice(ui, 'tabs')).tabs;
      await invoke(ui, 'tab:activate', { id: tab?.id ?? '' });
      await pageByUrl(app, SECOND);
      await invoke(ui, 'nav:back', { id: tab?.id ?? '' });
      await pageByUrl(app, HELLO);
    });
  });

  test('a page that keeps changing its title does not have the session written each time', async ({
    profile,
  }) => {
    const file = path.join(storageOf(profile), 'session.json');
    await run(profile, async (app, ui) => {
      await visit(app, ui, HELLO);
      await expect
        .poll(() => existsSync(file) && readFileSync(file, 'utf8').includes(HELLO))
        .toBe(true);
      // Whatever the load still had to say has been written by now.
      await ui.waitForTimeout(1500);

      const page = await pageByUrl(app, HELLO);
      await page.evaluate(() => {
        let ticks = 0;
        setInterval(() => {
          document.title = `Tick ${++ticks}`;
        }, 100);
      });
      await expect.poll(async () => (await slice(ui, 'tabs')).tabs[0]?.title).toMatch(/^Tick \d+$/);
      const written = statSync(file).mtimeMs;
      await ui.waitForTimeout(2500);
      expect(statSync(file).mtimeMs).toBe(written);
      expect(readFileSync(file, 'utf8')).not.toContain('Tick');
    });
    // Quitting writes the windows as they are, the title of the moment with them.
    expect(JSON.stringify(savedSession(profile))).toMatch(/Tick \d+/);
  });

  test('with "Continue where you left off" turned off, keeps no tab on disk and opens one new tab where the window was', async ({
    profile,
  }) => {
    await run(profile, async (app, ui) => {
      await invoke(ui, 'settings:set', { restoreTabs: false });
      await visit(app, ui, HELLO);
      await moveWindow(app, PLACE);
    });
    expect(savedSession(profile)).toEqual({
      version: 1,
      windows: [],
      place: { bounds: PLACE, maximized: false },
    });

    await run(profile, async (app, ui) => {
      await expect(ui.getByRole('tab')).toHaveText(['New tab']);
      await expect.poll(() => placeOf(app)).toEqual(PLACE);
    });
  });

  test('turned off from a private window, with no other window open, it leaves no tab on disk either', async ({
    profile,
  }) => {
    await run(profile, async (app, ui) => {
      await visit(app, ui, HELLO);
      await moveWindow(app, PLACE);
      await invoke(ui, 'command:run', { id: 'window.newPrivate' });
      await expect.poll(() => windowUis(app).length).toBe(2);
      const privateUi = windowUis(app).find((page) => page !== ui);
      await privateUi?.waitForSelector('ori-root [role="tab"]');
      if (!privateUi) {
        throw new Error('The private window did not open.');
      }

      // The window with the tab closes: it is the session now, as the last one of its kind to close.
      await invoke(ui, 'command:run', { id: 'window.close' }).catch(() => undefined);
      await expect.poll(() => windowUis(app).length).toBe(1);
      const file = path.join(storageOf(profile), 'session.json');
      await expect
        .poll(() => (existsSync(file) ? readFileSync(file, 'utf8') : ''))
        .toContain(HELLO);

      await invoke(privateUi, 'settings:set', { restoreTabs: false });
    });
    expect(savedSession(profile)).toEqual({
      version: 1,
      windows: [],
      place: { bounds: PLACE, maximized: false },
    });
  });

  test('a maximized window that is minimized when the browser quits comes back maximized', async ({
    profile,
  }) => {
    const maximized = await run(profile, async (app, ui) => {
      await visit(app, ui, HELLO);
      // On a screen smaller than a new window, the window opens as large as the screen: to macOS that is a
      // maximized window already, and maximizing it changes nothing. It starts from a place of its own.
      await moveWindow(app, PLACE);
      await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.maximize());
      const done = await expect
        .poll(
          () => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.isMaximized()),
          {
            timeout: 5000,
          },
        )
        .toBe(true)
        .then(
          () => true,
          () => false,
        );
      if (done) {
        await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.minimize());
        await expect
          .poll(() =>
            app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.isMinimized()),
          )
          .toBe(true);
        // Minimized, the window itself says that it is not maximized.
        expect(
          await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.isMaximized()),
        ).toBe(false);
      }
      return done;
    });
    // A display without a window manager (a bare X server) maximizes nothing: there is nothing to keep then.
    test.skip(!maximized, 'This system did not maximize the window.');
    expect(savedSession(profile)).toMatchObject({
      windows: [{ maximized: true }],
      place: { maximized: true },
    });

    await run(profile, async (app) => {
      await pageByUrl(app, HELLO);
      await expect
        .poll(() => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.isMaximized()))
        .toBe(true);
    });
  });

  test('every window comes back, in the order they were used, and each one shows', async ({
    profile,
  }) => {
    /** The address of the page on show in each saved window, in the order they are kept. */
    const savedPages = (): (string | undefined)[] => {
      const saved = savedSession(profile) as {
        windows: { tabs: { active: boolean; index: number; entries: { url: string }[] }[] }[];
      };
      return saved.windows.map((each) => {
        const tab = each.tabs.find((one) => one.active);
        return tab?.entries[tab.index]?.url;
      });
    };

    await run(profile, async (app, ui) => {
      await visit(app, ui, HELLO);
      await invoke(ui, 'command:run', { id: 'window.new' });
      await expect.poll(() => windowUis(app).length).toBe(2);
      const second = windowUis(app).find((page) => page !== ui);
      await second?.waitForSelector('ori-root [role="tab"]');
      if (!second) {
        throw new Error('The second window did not open.');
      }
      await visit(app, second, SECOND);
    });
    expect(savedPages()).toEqual([HELLO, SECOND]);

    await run(profile, async (app) => {
      await expect.poll(() => windowUis(app).length).toBe(2);
      await pageByUrl(app, HELLO);
      await pageByUrl(app, SECOND);
      await expect
        .poll(() =>
          app.evaluate(({ BaseWindow }) =>
            BaseWindow.getAllWindows().map((each) => each.isVisible()),
          ),
        )
        .toEqual([true, true]);
      // The window used last is the one in front. macOS says which that is: made active, the app gives the
      // keyboard to its front window. Elsewhere `app.focus()` picks a window by another rule.
      if (process.platform === 'darwin') {
        const front = (): Promise<string | undefined> =>
          app.evaluate(({ app: electron, BaseWindow }) => {
            const focused = BaseWindow.getAllWindows().find((each) => each.isFocused());
            if (!focused) {
              electron.focus({ steal: true });
              return undefined;
            }
            const views = focused.contentView.children as { webContents?: { getURL(): string } }[];
            return views
              .map((view) => view.webContents?.getURL() ?? '')
              .find((url) => url !== '' && !url.startsWith('oriel:'));
          });
        let shown = await front();
        for (let attempt = 0; shown === undefined && attempt < 10; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          shown = await front();
        }
        // A locked screen gives no app the keyboard. Continuous integration always does.
        if (shown !== undefined || process.env['CI']) {
          expect(shown, 'the window in front shows the page of the window used last').toBe(SECOND);
        }
      }
    });
    // Coming back changed nothing of which window was used last.
    expect(savedPages()).toEqual([HELLO, SECOND]);
  });

  test('a window closed by closing its last tab is not opened again', async ({ profile }) => {
    await run(profile, async (app, ui) => {
      await visit(app, ui, HELLO);
      // A second window keeps the browser running on every platform when the first one closes.
      await invoke(ui, 'command:run', { id: 'window.newPrivate' });
      await expect.poll(() => windowUis(app).length).toBe(2);
      const { activeId } = await slice(ui, 'tabs');
      await invoke(ui, 'tab:close', { id: activeId ?? '' }).catch(() => undefined);
      await expect.poll(() => windowUis(app).length).toBe(1);
    });
    expect(savedSession(profile)).toMatchObject({ version: 1, windows: [] });

    await run(profile, async (_app, ui) => {
      await expect(ui.getByRole('tab')).toHaveText(['New tab']);
    });
  });
});

test.describe('history on disk', () => {
  test('keeps a visit in its database across a relaunch, until it is removed or cleared', async ({
    profile,
  }) => {
    const sqlite = await run(profile, async (app, ui) => {
      await visit(app, ui, HELLO);
      await expect
        .poll(() => query(ui, 'hello'))
        .toEqual([expect.objectContaining({ url: HELLO, title: 'Hello fixture' })]);
      await visit(app, ui, SECOND);
      await expect.poll(() => urlsIn(ui)).toEqual([SECOND, HELLO]);
      // The database is Node's own, in the main process of this Electron.
      return app.evaluate(() => ({
        node: process.versions.node,
        sqlite: typeof process.getBuiltinModule('node:sqlite')?.DatabaseSync,
      }));
    });
    expect(sqlite.sqlite).toBe('function');
    test.info().annotations.push({ type: 'node:sqlite', description: `Node ${sqlite.node}` });
    expect(existsSync(path.join(storageOf(profile), 'history.sqlite'))).toBe(true);

    await run(profile, async (_app, ui) => {
      expect(await query(ui, 'hello')).toEqual([
        expect.objectContaining({ url: HELLO, title: 'Hello fixture' }),
      ]);
      expect(await indexed(ui)).toEqual(expect.arrayContaining([HELLO, SECOND]));

      const [hello] = await query(ui, 'hello');
      await invoke(ui, 'history:remove', { ids: [hello?.id ?? ''] });
      expect(await urlsIn(ui)).toEqual([SECOND]);
      expect(await indexed(ui)).toEqual([SECOND]);

      await clearData(ui, { range: 'hour', history: true });
      expect(await urlsIn(ui)).toEqual([]);
      expect(await indexed(ui)).toEqual([]);
    });

    await run(profile, async (_app, ui) => {
      expect(await urlsIn(ui)).toEqual([]);
      expect(await indexed(ui)).toEqual([]);
    });
  });

  test('going back, going forward and reloading are no new visits', async ({ app, ui }) => {
    await visit(app, ui, HELLO);
    await visit(app, ui, SECOND);
    const id = (await slice(ui, 'tabs')).activeId ?? '';
    /** The address the tab shows, once its page has loaded. */
    const shown = async (): Promise<string | null> => {
      const tab = (await slice(ui, 'tabs')).tabs.find((each) => each.id === id);
      return tab && !tab.loading ? tab.url : null;
    };

    await invoke(ui, 'nav:back', { id });
    await expect.poll(shown).toBe(HELLO);
    await invoke(ui, 'nav:forward', { id });
    await expect.poll(shown).toBe(SECOND);

    // A mark on the page that only a new document is without.
    const page = await pageByUrl(app, SECOND);
    await page.evaluate(() => document.documentElement.setAttribute('data-before-reload', ''));
    await invoke(ui, 'nav:reload', { id });
    await expect
      .poll(() =>
        page
          .evaluate(() => document.documentElement.hasAttribute('data-before-reload'))
          .catch(() => true),
      )
      .toBe(false);

    // Had any of them been recorded, it would be listed before the two visits. The next page is one.
    await visit(app, ui, ICON);
    await expect.poll(() => urlsIn(ui)).toEqual([ICON, SECOND, HELLO]);
  });

  test('a step back that passes over a page nobody touched is no new visit either', async ({
    app,
    ui,
  }) => {
    const HOP = `${SITE}/hop?to=/second`;
    await visit(app, ui, HELLO);
    const id = (await slice(ui, 'tabs')).activeId ?? '';
    const shown = async (): Promise<string | null> => {
      const tab = (await slice(ui, 'tabs')).tabs.find((each) => each.id === id);
      return tab && !tab.loading ? tab.url : null;
    };
    // The page goes on to the second page by itself. Nobody touched it, so Chromium steps over it.
    await invoke(ui, 'nav:go', { id, url: HOP });
    await expect.poll(shown).toBe(SECOND);
    await expect.poll(() => urlsIn(ui)).toEqual([SECOND, HOP, HELLO]);

    await invoke(ui, 'nav:back', { id });
    await expect.poll(shown).toBe(HELLO);

    await visit(app, ui, ICON);
    await expect.poll(() => urlsIn(ui)).toEqual([ICON, SECOND, HOP, HELLO]);
  });

  test('a page changing its own address does not turn a step under way into a visit', async ({
    app,
    ui,
  }) => {
    await visit(app, ui, HELLO);
    await visit(app, ui, SECOND);
    const id = (await slice(ui, 'tabs')).activeId ?? '';
    await expect.poll(() => urlsIn(ui)).toEqual([SECOND, HELLO]);

    // The page being left writes to its own address once the step is on its way, as a single-page app may:
    // a page is asked before it is left, and the step waits for its answer.
    const second = await pageByUrl(app, SECOND);
    await second.evaluate(() =>
      addEventListener('beforeunload', () => history.replaceState(null, '', '#edited')),
    );
    await invoke(ui, 'nav:back', { id });
    await expect
      .poll(async () => {
        const tab = (await slice(ui, 'tabs')).tabs.find((each) => each.id === id);
        return tab && !tab.loading ? tab.url : null;
      })
      .toBe(HELLO);

    // The page did write its address: the entry the step left behind has it.
    await invoke(ui, 'nav:forward', { id });
    await pageByUrl(app, `${SECOND}#edited`);

    await visit(app, ui, ICON);
    await expect.poll(() => urlsIn(ui)).toEqual([ICON, SECOND, HELLO]);
  });

  test('a page that failed to load is a visit when a step gets to it, and only that once', async ({
    app,
    ui,
  }) => {
    const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const UNSTEADY = `${SITE}/unsteady?id=${key}`;
    const id = (await slice(ui, 'tabs')).activeId ?? '';
    /** What the tab holds once it is at rest: the kind of content, then the address. */
    const shown = async (): Promise<string | null> => {
      const tab = (await slice(ui, 'tabs')).tabs.find((each) => each.id === id);
      return tab && !tab.loading ? `${tab.content.kind} ${tab.url}` : null;
    };

    await invoke(ui, 'nav:go', { id, url: UNSTEADY });
    await expect.poll(shown).toBe(`error ${UNSTEADY}`);
    await visit(app, ui, SECOND);
    await expect.poll(() => urlsIn(ui)).toEqual([SECOND]);

    // The site is back. The step gets to a page the person has not seen yet.
    expect((await fetch(`${SITE}/unsteady/mend?id=${key}`)).ok).toBe(true);
    await invoke(ui, 'nav:back', { id });
    await expect.poll(shown).toBe(`web ${UNSTEADY}`);
    await expect.poll(() => urlsIn(ui)).toEqual([UNSTEADY, SECOND]);

    // From here on it is a page like any other: stepping away and back is no visit.
    await invoke(ui, 'nav:forward', { id });
    await expect.poll(shown).toBe(`web ${SECOND}`);
    await invoke(ui, 'nav:back', { id });
    await expect.poll(shown).toBe(`web ${UNSTEADY}`);
    await visit(app, ui, ICON);
    await expect.poll(() => urlsIn(ui)).toEqual([ICON, UNSTEADY, SECOND]);
  });

  test('a private window records nothing', async ({ app, ui }) => {
    await invoke(ui, 'command:run', { id: 'window.newPrivate' });
    await expect.poll(() => app.windows().filter((page) => UI.test(page.url())).length).toBe(2);
    const privateUi = app.windows().find((page) => UI.test(page.url()) && page !== ui);
    if (!privateUi) {
      throw new Error('The private window has no window UI.');
    }
    await privateUi.waitForSelector('ori-root [role="tab"]');
    expect((await slice(privateUi, 'window')).private).toBe(true);

    await visit(app, privateUi, HELLO);
    await expect
      .poll(async () => (await slice(privateUi, 'tabs')).tabs.map((tab) => tab.title))
      .toEqual(['Hello fixture']);

    expect(await query(ui)).toEqual([]);
    expect(await indexed(ui)).toEqual([]);
    expect(await query(privateUi)).toEqual([]);
    // The normal window still records.
    await visit(app, ui, SECOND);
    await expect.poll(() => urlsIn(ui)).toEqual([SECOND]);
  });
});

test.describe('clearing browsing data', () => {
  test('clears the cookies of the sites visited in the range, and every cookie for all time', async ({
    app,
    ui,
  }) => {
    await visit(app, ui, `${SITE}/cookies/set`);
    await expect.poll(() => cookies(app)).toEqual(['127.0.0.1 fixture']);
    // A site the history knows nothing of.
    await app.evaluate(
      ({ session }, url) =>
        session
          .fromPartition('persist:oriel-browsing')
          .cookies.set({ url, name: 'kept', value: '1', expirationDate: 4_102_444_800 }),
      `${OTHER_SITE}/`,
    );
    await expect.poll(() => cookies(app)).toEqual(['127.0.0.1 fixture', 'localhost kept']);

    // The visited sites are read before the history that names them is cleared.
    await clearData(ui, { range: 'hour', history: true, cookies: true });
    expect(await cookies(app)).toEqual(['localhost kept']);
    expect(await urlsIn(ui)).toEqual([]);

    await clearData(ui, { range: 'all', cookies: true });
    expect(await cookies(app)).toEqual([]);
  });

  test('forgets the site icons with the cache, and keeps the history', async ({
    app,
    profile,
    ui,
  }) => {
    await visit(app, ui, `${SITE}/icon`);
    await expect.poll(async () => (await query(ui))[0]?.favicon ?? '').toMatch(SERVED_ICON);
    await expect.poll(() => existsSync(path.join(storageOf(profile), 'favicons'))).toBe(true);

    await clearData(ui, { range: 'hour', cache: true });
    const [visited] = await query(ui);
    expect(visited).toMatchObject({ url: `${SITE}/icon`, favicon: null });
    expect(existsSync(path.join(storageOf(profile), 'favicons'))).toBe(false);
  });
});
