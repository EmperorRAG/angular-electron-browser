import type { ElectronApplication, Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_SETTINGS, type OriClearDataRequest } from '@oriel/contract';
import { expect, invoke, launchApp, pageByUrl, SITE, slice, test, UI, uiOf } from '../support/app';

const HELLO = `${SITE}/hello`;
const SECOND = `${SITE}/second`;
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
