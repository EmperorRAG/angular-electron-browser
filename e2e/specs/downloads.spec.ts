import type { ElectronApplication, Page } from '@playwright/test';
import type { DownloadState, NoticeEvent, OrielBridge } from '@oriel/contract';
import { execFile } from 'node:child_process';
import { readdir, readFile, rm, stat } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  chooseMenuItem,
  expect,
  giveFocus,
  invoke,
  launchApp,
  MOD,
  pageByUrl,
  pressKey,
  SITE,
  slice,
  test,
  UI,
  uiOf,
} from '../support/app';

const HELLO = `${SITE}/hello`;
const CONTEXT = `${SITE}/context`;
const REPORT = `${SITE}/download/report.txt`;
const SLOW = `${SITE}/download/slow.bin`;
const NO_LENGTH = `${SITE}/download/no-length.bin`;
const INSTALL = `${SITE}/download/install.sh`;
const KIB = 1024;
const SHOW_DOWNLOADS = { label: 'Show downloads', command: 'open.downloads' };
/** News of a download that its row in the list tells too. */
const told = (message: string) => ({ message, action: SHOW_DOWNLOADS, alsoIn: 'downloads' });

/** Where the app saves downloads in a test: `launchApp` points it there. */
const folderOf = (profile: string): string => path.join(profile, 'downloads');
const saved = async (profile: string): Promise<string[]> =>
  (await readdir(folderOf(profile))).sort();

/** Sends the tab on show to an address through the bridge, as the address bar does. */
async function go(ui: Page, url: string): Promise<void> {
  const { activeId } = await slice(ui, 'tabs');
  await invoke(ui, 'nav:go', { id: activeId ?? '', url });
}

/** The window UIs of the app: one per window. */
const windowUis = (app: ElectronApplication): Page[] =>
  app.windows().filter((page) => UI.test(page.url()));

const listed = async (ui: Page): Promise<readonly DownloadState[]> =>
  (await slice(ui, 'downloads')).items;

/** Waits until the list holds `count` downloads, and returns the newest. */
async function newest(ui: Page, count: number): Promise<DownloadState> {
  await expect.poll(async () => (await listed(ui)).length).toBe(count);
  const [first] = await listed(ui);
  if (!first) {
    throw new Error('The list of downloads is empty.');
  }
  return first;
}

/** Waits until the download `id` is in `state`, and returns it. */
async function inState(
  ui: Page,
  id: string,
  state: DownloadState['state'],
): Promise<DownloadState> {
  const find = async (): Promise<DownloadState | undefined> =>
    (await listed(ui)).find((each) => each.id === id);
  await expect.poll(async () => (await find())?.state).toBe(state);
  const found = await find();
  if (!found) {
    throw new Error(`No download ${id}.`);
  }
  return found;
}

/** The mark macOS keeps on a file from the internet, as its own tool reads it, or `''` when the file has none. */
async function quarantineOf(file: string): Promise<string> {
  try {
    const { stdout } = await promisify(execFile)('/usr/bin/xattr', [
      '-p',
      'com.apple.quarantine',
      file,
    ]);
    return stdout.trim();
  } catch {
    return '';
  }
}

/**
 * The mark Windows keeps on a file from the internet, or `''` when the file has none. It is a stream of its own
 * beside the file's content, named after the file with `:Zone.Identifier`.
 */
async function zoneOf(file: string): Promise<string> {
  try {
    return await readFile(`${file}:Zone.Identifier`, 'utf8');
  } catch {
    return '';
  }
}

const received = async (ui: Page, id: string): Promise<number> =>
  (await listed(ui)).find((each) => each.id === id)?.receivedBytes ?? 0;

/** Collects what the main process tells the person from now on. Returns a function that reads it. */
async function watchNotices(ui: Page): Promise<() => Promise<NoticeEvent[]>> {
  await ui.evaluate(() => {
    const scope = globalThis as unknown as { oriel: OrielBridge; notices: NoticeEvent[] };
    scope.notices = [];
    scope.oriel.on('notice', (notice) => scope.notices.push(notice));
  });
  return () => ui.evaluate(() => (globalThis as unknown as { notices: NoticeEvent[] }).notices);
}

/**
 * A site whose download breaks: `/tides.bin` sends 8 KiB of 64 and then resets the connection, until `mend` is
 * called. From then on it sends the whole file. The fixture site has no such route, and needs none: only this
 * spec breaks a download.
 */
async function brokenSite(): Promise<{
  readonly url: string;
  /** The `Range` header of each request so far, or `''` for a request without one. */
  readonly requests: () => readonly string[];
  mend(): void;
  close(): Promise<void>;
}> {
  let mended = false;
  const requests: string[] = [];
  const server = http.createServer((request, response) => {
    requests.push(request.headers.range ?? '');
    // With these headers Chromium could carry a broken transfer on from where it stopped.
    response.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-disposition': 'attachment; filename="tides.bin"',
      'content-length': 64 * KIB,
      'accept-ranges': 'bytes',
      etag: '"tides-1"',
      'last-modified': 'Mon, 01 Jan 2024 00:00:00 GMT',
    });
    if (mended) {
      response.end(Buffer.alloc(64 * KIB, '~'));
    } else {
      response.write(Buffer.alloc(8 * KIB, '~'));
      setTimeout(() => request.socket.resetAndDestroy(), 300);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/tides.bin`,
    requests: () => requests,
    mend() {
      mended = true;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** Has the main process record what it would open or show, instead of starting other apps on this machine. */
async function recordShell(app: ElectronApplication): Promise<() => Promise<string[]>> {
  await app.evaluate(({ shell }) => {
    const scope = globalThis as unknown as { shellCalls: string[] };
    scope.shellCalls = [];
    shell.openPath = (file) => {
      scope.shellCalls.push(`open ${file}`);
      return Promise.resolve('');
    };
    shell.showItemInFolder = (file) => {
      scope.shellCalls.push(`show ${file}`);
    };
  });
  return () => app.evaluate(() => (globalThis as unknown as { shellCalls: string[] }).shellCalls);
}

const OPEN = 0;
const CANCEL = 1;
/** The question before a file that can run programs is opened, as the main process hands it to the system. */
const OPEN_QUESTION =
  'warning: Open “install.sh”? Files of this kind can run programs on your computer or change how it is set' +
  ' up. Open it only if you trust where it came from. [Open | Cancel], Enter: Cancel, Escape: Cancel';

/** What the main process keeps of the questions it was to put before a file is opened. */
interface OpenScope {
  openAsked?: { readonly question: string; readonly window: unknown }[];
  /** The questions that wait for their answer. */
  openHeld?: ((answer: { response: number; checkboxChecked: boolean }) => void)[];
}

/**
 * The question before a file that can run programs is opened is a native dialog, and a test cannot press its
 * buttons. This stands in for it: it notes what was asked, and on which window, and answers with the button the
 * test chose: at once, or (`'later'`) when `answerHeld` says so.
 */
async function answerOpenWith(
  app: ElectronApplication,
  button: typeof OPEN | typeof CANCEL | 'later',
): Promise<void> {
  await app.evaluate(({ dialog }, answer) => {
    const scope = globalThis as unknown as OpenScope;
    const asked = (scope.openAsked ??= []);
    const held = (scope.openHeld ??= []);
    (
      dialog as unknown as { showMessageBox: (...args: unknown[]) => Promise<unknown> }
    ).showMessageBox = (...args) => {
      const options = args.at(-1) as {
        readonly type: string;
        readonly message: string;
        readonly detail: string;
        readonly buttons: readonly string[];
        readonly defaultId: number;
        readonly cancelId: number;
      };
      const { buttons } = options;
      asked.push({
        question:
          `${options.type}: ${options.message} ${options.detail} [${buttons.join(' | ')}],` +
          ` Enter: ${buttons[options.defaultId]}, Escape: ${buttons[options.cancelId]}`,
        window: args.length === 2 ? (args[0] as { readonly id?: unknown }).id : undefined,
      });
      return answer === 'later'
        ? new Promise((resolve) => held.push(resolve))
        : Promise.resolve({ response: answer, checkboxChecked: false });
    };
  }, button);
}

/** The questions put so far, in order. */
const openAsked = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(() =>
    ((globalThis as unknown as OpenScope).openAsked ?? []).map((each) => each.question),
  );

/** The window each question was put on, by the number Electron gave the window. */
const openAskedOn = (app: ElectronApplication): Promise<unknown[]> =>
  app.evaluate(() =>
    ((globalThis as unknown as OpenScope).openAsked ?? []).map((each) => each.window),
  );

/** Answers the questions that were held back. */
const answerHeld = (app: ElectronApplication, button: typeof OPEN | typeof CANCEL): Promise<void> =>
  app.evaluate((_electron, response) => {
    for (const answer of ((globalThis as unknown as OpenScope).openHeld ?? []).splice(0)) {
      answer({ response, checkboxChecked: false });
    }
  }, button);

/** One page menu as the main process built it: its items (`-` for a separator) and where it was to open. */
interface CaughtMenu {
  readonly labels: readonly string[];
  /** The labels of the items that are greyed out. */
  readonly disabled: readonly string[];
  /** Each item's accelerator, `null` or `''` where it has none. */
  readonly accelerators: readonly (string | null)[];
  readonly x: number | undefined;
  readonly y: number | undefined;
  readonly sourceType: string | undefined;
  readonly overWindow: boolean;
}

/** What the main process keeps of the menus it was to show. */
interface MenuScope {
  /** Electron's menus themselves, to choose from. */
  menus: unknown[];
  caught: CaughtMenu[];
  mainErrors: string[];
}

interface ChoosableMenu {
  readonly items: readonly { readonly label: string; click(): void }[];
}

/**
 * A native menu cannot be driven from a test, and on a locked screen it would never close. So the main process
 * keeps each page menu it builds instead of showing it: what it holds and where it would open can be read, and
 * an item can be chosen. Errors the main process does not catch are collected from now on.
 */
async function catchMenus(app: ElectronApplication): Promise<{
  /** Waits for the next menu. */
  next(): Promise<CaughtMenu>;
  /** Chooses an item of the menu caught last. */
  choose(label: string): Promise<void>;
  errors(): Promise<string[]>;
}> {
  await app.evaluate(({ Menu }) => {
    const scope = globalThis as unknown as MenuScope;
    scope.menus = [];
    scope.caught = [];
    scope.mainErrors = [];
    process.on('uncaughtException', (error) => scope.mainErrors.push(String(error)));
    process.on('unhandledRejection', (error) => scope.mainErrors.push(String(error)));
    Menu.prototype.popup = function (this: typeof Menu.prototype, options) {
      scope.menus.push(this);
      scope.caught.push({
        labels: this.items.map((item) => (item.type === 'separator' ? '-' : item.label)),
        disabled: this.items.filter((item) => !item.enabled).map((item) => item.label),
        accelerators: this.items.map((item) => item.accelerator ?? null),
        x: options?.x,
        y: options?.y,
        sourceType: options?.sourceType,
        overWindow: options?.window !== undefined,
      });
    };
  });
  let seen = 0;
  const caught = (): Promise<CaughtMenu[]> =>
    app.evaluate(() => (globalThis as unknown as MenuScope).caught);
  return {
    async next() {
      await expect.poll(async () => (await caught()).length).toBe(seen + 1);
      const menu = (await caught())[seen];
      seen += 1;
      if (!menu) {
        throw new Error('No page menu was built.');
      }
      return menu;
    },
    choose: (label) =>
      app.evaluate((_electron, wanted) => {
        const menu = (globalThis as unknown as MenuScope).menus.at(-1) as ChoosableMenu | undefined;
        const item = menu?.items.find((each) => each.label === wanted);
        if (!item) {
          throw new Error(`The page menu has no item "${wanted}".`);
        }
        item.click();
      }, label),
    errors: () => app.evaluate(() => (globalThis as unknown as MenuScope).mainErrors),
  };
}

/** Where a page's top left corner is in its window. */
function viewOrigin(app: ElectronApplication, url: string): Promise<{ x: number; y: number }> {
  return app.evaluate(({ BaseWindow }, address) => {
    for (const view of BaseWindow.getAllWindows()[0]?.contentView.children ?? []) {
      const contents = (view as unknown as { webContents?: { getURL(): string } }).webContents;
      if (contents?.getURL() === address) {
        const { x, y } = view.getBounds();
        return { x, y };
      }
    }
    throw new Error(`No view shows ${address}.`);
  }, url);
}

/** The run of `group` in `labels`, wherever it starts. */
function hasRun(labels: readonly string[], group: readonly string[]): boolean {
  const start = labels.indexOf(group[0] ?? '');
  return start !== -1 && group.every((label, index) => labels[start + index] === label);
}

const LINK_ITEMS = [
  'Open link in new tab',
  'Open link in new window',
  'Open link in private window',
  'Copy link address',
];
const IMAGE_ITEMS = ['Open image in new tab', 'Save image', 'Copy image', 'Copy image address'];
const FIELD_ITEMS = [
  'Undo',
  'Redo',
  '-',
  'Cut',
  'Copy',
  'Paste',
  'Paste as plain text',
  'Select all',
];

/** Opens `/context` in the tab on show, after `/hello`, so that the page has somewhere to go back to. */
async function openContextPage(app: ElectronApplication, ui: Page): Promise<Page> {
  await go(ui, HELLO);
  await pageByUrl(app, HELLO);
  await go(ui, CONTEXT);
  const page = await pageByUrl(app, CONTEXT);
  await page.waitForSelector('#image');
  await page.waitForFunction(() =>
    Boolean((document.getElementById('image') as HTMLImageElement | null)?.complete),
  );
  return page;
}

/** Right-clicks a part of the page where nothing is: below everything it holds. */
async function rightClickNothing(page: Page): Promise<void> {
  const height = await page.evaluate(() => innerHeight);
  await page.mouse.click(4, height - 4, { button: 'right' });
}

test.describe('downloads', () => {
  test('a download is saved in the downloads folder under its own name, and the page stays', async ({
    app,
    ui,
    profile,
    uiErrors,
  }) => {
    await go(ui, HELLO);
    await pageByUrl(app, HELLO);
    const notices = await watchNotices(ui);
    const text = await (await fetch(REPORT)).text();
    const size = Buffer.byteLength(text);

    await go(ui, REPORT);
    const first = await newest(ui, 1);
    expect(await inState(ui, first.id, 'complete')).toMatchObject({
      fileName: 'report.txt',
      url: REPORT,
      receivedBytes: size,
      totalBytes: size,
      bytesPerSecond: 0,
    });
    expect(await readFile(path.join(folderOf(profile), 'report.txt'), 'utf8')).toBe(text);

    // The tab went nowhere: the address became a download, not a page.
    await expect.poll(async () => (await slice(ui, 'tabs')).tabs[0]?.pendingUrl).toBeNull();
    const { tabs } = await slice(ui, 'tabs');
    expect(tabs).toHaveLength(1);
    expect(tabs[0]).toMatchObject({ url: HELLO, content: { kind: 'web' } });

    // The same file again takes the next free name. Nothing is overwritten.
    await go(ui, REPORT);
    const second = await newest(ui, 2);
    expect(second.id).not.toBe(first.id);
    expect((await inState(ui, second.id, 'complete')).fileName).toBe('report (1).txt');
    expect(await saved(profile)).toEqual(['report (1).txt', 'report.txt']);
    expect(await readFile(path.join(folderOf(profile), 'report (1).txt'), 'utf8')).toBe(text);
    expect(await readFile(path.join(folderOf(profile), 'report.txt'), 'utf8')).toBe(text);
    expect((await listed(ui)).map((each) => each.fileName)).toEqual([
      'report (1).txt',
      'report.txt',
    ]);

    await expect
      .poll(notices)
      .toEqual([told('Downloaded “report.txt”'), told('Downloaded “report (1).txt”')]);
    // Where a file is on disk stays in the main process.
    expect(JSON.stringify(await slice(ui, 'downloads'))).not.toContain(profile);
    expect(uiErrors).toEqual([]);
  });

  test('a download can be paused, resumed, cancelled and started again', async ({
    ui,
    profile,
  }) => {
    const notices = await watchNotices(ui);
    await go(ui, SLOW);
    const { id } = await newest(ui, 1);
    expect(await inState(ui, id, 'in-progress')).toMatchObject({
      fileName: 'slow.bin',
      totalBytes: 256 * KIB,
    });
    await expect.poll(() => received(ui, id)).toBeGreaterThan(0);

    await invoke(ui, 'downloads:pause', { id });
    expect((await inState(ui, id, 'paused')).bytesPerSecond).toBe(0);
    // Nothing more arrives while it is paused.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const whilePaused = await received(ui, id);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(await received(ui, id)).toBe(whilePaused);

    await invoke(ui, 'downloads:resume', { id });
    await inState(ui, id, 'in-progress');
    await expect.poll(() => received(ui, id)).toBeGreaterThan(whilePaused);
    // The file is written under its own name while the download runs.
    expect(await saved(profile)).toEqual(['slow.bin']);

    await invoke(ui, 'downloads:cancel', { id });
    await inState(ui, id, 'cancelled');
    // A cancelled download leaves no part of the file behind.
    await expect.poll(() => saved(profile)).toEqual([]);

    // Started again, it is the same entry, from the beginning.
    await invoke(ui, 'downloads:retry', { id });
    await inState(ui, id, 'in-progress');
    await expect.poll(() => received(ui, id)).toBeGreaterThan(0);
    expect(await listed(ui)).toHaveLength(1);
    expect(await saved(profile)).toEqual(['slow.bin']);
    await invoke(ui, 'downloads:cancel', { id });
    await inState(ui, id, 'cancelled');
    await expect.poll(() => saved(profile)).toEqual([]);

    // A cancel the person asked for is not news.
    expect(await notices()).toEqual([]);
  });

  test('a download without a length completes with a total of 0', async ({ ui, profile }) => {
    await go(ui, NO_LENGTH);
    const { id } = await newest(ui, 1);
    await expect.poll(() => received(ui, id)).toBeGreaterThan(0);
    expect((await listed(ui))[0]?.totalBytes).toBe(0);
    expect(await inState(ui, id, 'complete')).toMatchObject({
      fileName: 'no-length.bin',
      receivedBytes: 64 * KIB,
      totalBytes: 0,
    });
    expect((await stat(path.join(folderOf(profile), 'no-length.bin'))).size).toBe(64 * KIB);
  });

  test('on macOS, a finished download carries the system’s mark for a file from the internet', async ({
    ui,
    profile,
  }) => {
    test.skip(
      process.platform !== 'darwin',
      'Only macOS has a mark that Chromium does not put on by itself.',
    );
    await go(ui, SLOW);
    const { id } = await newest(ui, 1);
    await expect.poll(() => received(ui, id)).toBeGreaterThan(0);
    const file = path.join(folderOf(profile), 'slow.bin');
    // The file is being written, and is nothing to open yet.
    expect(await quarantineOf(file)).toBe('');

    const before = Math.floor(Date.now() / 1000);
    await inState(ui, id, 'complete');
    // Flags that say "a browser downloaded this", the time, the app, and an identifier of the download.
    await expect
      .poll(() => quarantineOf(file))
      .toMatch(/^0081;[0-9a-f]{8};Oriel;[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/);
    const when = Number.parseInt((await quarantineOf(file)).split(';')[1] ?? '', 16);
    expect(when).toBeGreaterThanOrEqual(before - 1);
    expect(when).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
  });

  test('on Windows, a finished download carries the system’s mark for a file from the internet', async ({
    profile,
  }) => {
    test.skip(
      process.platform !== 'win32',
      'Only Windows keeps this mark, in a stream beside the file. Chromium writes it.',
    );
    // The fixture site under a name that is not this computer's: where the mark goes by where a file came
    // from, a file from 127.0.0.1 is no file from the internet.
    const elsewhere = `http://downloads.oriel-test.example:${new URL(SITE).port}`;
    const app = await launchApp(profile, {}, [
      '--host-resolver-rules=MAP downloads.oriel-test.example 127.0.0.1',
    ]);
    try {
      const ui = await uiOf(app);
      await go(ui, `${elsewhere}/download/report.txt`);
      const first = await newest(ui, 1);
      await inState(ui, first.id, 'complete');
      // Zone 3 is the internet: with it the system checks a program before it first runs.
      await expect
        .poll(() => zoneOf(path.join(folderOf(profile), 'report.txt')))
        .toMatch(/^\[ZoneTransfer\]\r?\nZoneId=3\r?\n/);

      // A private window's file is as much a file from the internet, and its mark does not say from where:
      // nothing of what a private window did is written down.
      await invoke(ui, 'command:run', { id: 'window.newPrivate' });
      await expect.poll(() => windowUis(app).length).toBe(2);
      const privateUi = windowUis(app).find((page) => page !== ui);
      if (!privateUi) {
        throw new Error('The private window did not open.');
      }
      await privateUi.waitForSelector('ori-root [role="tab"]');
      await go(privateUi, `${elsewhere}/download/report.txt`);
      const second = await newest(privateUi, 1);
      await inState(privateUi, second.id, 'complete');
      const mark = (): Promise<string> => zoneOf(path.join(folderOf(profile), 'report (1).txt'));
      await expect.poll(mark).toMatch(/^\[ZoneTransfer\]\r?\nZoneId=3\r?\n/);
      expect(await mark()).not.toContain('oriel-test');
    } finally {
      await app.close();
    }
  });

  test('news of a download is told in a window of its own profile, and in no other', async ({
    app,
    ui,
  }) => {
    await invoke(ui, 'command:run', { id: 'window.newPrivate' });
    await expect.poll(() => windowUis(app).length).toBe(2);
    const privateUi = windowUis(app).find((page) => page !== ui);
    if (!privateUi) {
      throw new Error('The private window did not open.');
    }
    await privateUi.waitForSelector('ori-root [role="tab"]');
    expect((await slice(privateUi, 'window')).private).toBe(true);
    const inNormal = await watchNotices(ui);
    const inPrivate = await watchNotices(privateUi);

    // The private window is the one opened last. The normal window's download is still that window's news.
    await go(ui, REPORT);
    const first = await newest(ui, 1);
    await inState(ui, first.id, 'complete');
    await expect.poll(inNormal).toEqual([told('Downloaded “report.txt”')]);
    expect(await inPrivate()).toEqual([]);
    expect(await listed(privateUi)).toEqual([]);

    // The private window's download is told there, and the normal window hears nothing of it.
    await go(privateUi, REPORT);
    const second = await newest(privateUi, 1);
    await inState(privateUi, second.id, 'complete');
    await expect.poll(inPrivate).toEqual([told('Downloaded “report (1).txt”')]);
    expect(await inNormal()).toHaveLength(1);
    expect(await listed(ui)).toHaveLength(1);
  });

  test('removing and clearing change the list and leave the files', async ({ ui, profile }) => {
    await go(ui, REPORT);
    const first = await newest(ui, 1);
    await inState(ui, first.id, 'complete');
    await go(ui, REPORT);
    const second = await newest(ui, 2);
    await inState(ui, second.id, 'complete');
    await go(ui, SLOW);
    const running = await newest(ui, 3);
    await expect.poll(() => received(ui, running.id)).toBeGreaterThan(0);

    await invoke(ui, 'downloads:remove', { id: first.id });
    expect((await listed(ui)).map((each) => each.fileName)).toEqual(['slow.bin', 'report (1).txt']);

    // Clearing takes the finished ones off. The one that runs stays.
    await invoke(ui, 'downloads:clear');
    expect((await listed(ui)).map((each) => each.fileName)).toEqual(['slow.bin']);
    expect(await saved(profile)).toEqual(['report (1).txt', 'report.txt', 'slow.bin']);

    // Removing a running download cancels it first: its part goes, the finished files stay.
    await invoke(ui, 'downloads:remove', { id: running.id });
    expect(await listed(ui)).toEqual([]);
    await expect.poll(() => saved(profile)).toEqual(['report (1).txt', 'report.txt']);
  });

  test('a download that breaks fails, leaves nothing behind and can be started again', async ({
    ui,
    profile,
  }) => {
    const site = await brokenSite();
    try {
      const notices = await watchNotices(ui);
      await go(ui, site.url);
      const { id } = await newest(ui, 1);
      expect(await inState(ui, id, 'failed')).toMatchObject({
        fileName: 'tides.bin',
        error: 'The connection was lost.',
        bytesPerSecond: 0,
      });
      await expect.poll(notices).toEqual([told('Could not download “tides.bin”')]);
      // What had arrived is given up: a cut-off file would pass for the whole one.
      await expect.poll(() => saved(profile)).toEqual([]);

      site.mend();
      expect(site.requests()).toEqual(['']);
      await invoke(ui, 'downloads:retry', { id });
      expect(await inState(ui, id, 'complete')).toMatchObject({
        fileName: 'tides.bin',
        receivedBytes: 64 * KIB,
        totalBytes: 64 * KIB,
      });
      expect(await listed(ui)).toHaveLength(1);
      // It was asked for again from the start, not carried on from the part.
      expect(site.requests()).toEqual(['', '']);
      expect((await stat(path.join(folderOf(profile), 'tides.bin'))).size).toBe(64 * KIB);
      await expect
        .poll(async () => (await notices()).at(-1))
        .toEqual(told('Downloaded “tides.bin”'));
    } finally {
      await site.close();
    }
  });

  test('a finished download is opened and shown by its own path, and says when its file is gone', async ({
    app,
    ui,
    profile,
  }) => {
    const calls = await recordShell(app);
    await go(ui, REPORT);
    const { id } = await newest(ui, 1);
    await inState(ui, id, 'complete');
    const file = path.join(folderOf(profile), 'report.txt');

    await invoke(ui, 'downloads:open', { id });
    await invoke(ui, 'downloads:show', { id });
    // The folder may be reached through a link (/var is /private/var on macOS): compare the files themselves.
    const [opened, shown] = await calls();
    expect(opened?.startsWith('open ')).toBe(true);
    expect(shown?.startsWith('show ')).toBe(true);
    expect(path.basename(opened ?? '')).toBe('report.txt');
    expect(path.dirname((opened ?? '').slice(5))).toBe(path.dirname(file));
    expect((shown ?? '').slice(5)).toBe((opened ?? '').slice(5));

    await rm(file);
    await invoke(ui, 'downloads:open', { id });
    expect(await inState(ui, id, 'failed')).toMatchObject({
      error: 'The file was moved or deleted.',
    });
    expect(await calls()).toHaveLength(2);
  });

  test('a file that can run programs is opened only after a yes, to a question of the system’s own', async ({
    app,
    ui,
    uiErrors,
  }) => {
    const calls = await recordShell(app);
    await go(ui, INSTALL);
    const { id } = await newest(ui, 1);
    await inState(ui, id, 'complete');

    // From the file's name in the toolbar's list, as a person opens it.
    await answerOpenWith(app, CANCEL);
    await ui.getByRole('button', { name: /^Downloads/ }).click();
    const popup = ui.getByRole('dialog', { name: 'Downloads' });
    await popup.getByRole('button', { name: 'install.sh', exact: true }).click();
    await expect.poll(() => openAsked(app)).toEqual([OPEN_QUESTION]);
    // The question is the main process's. The window UI puts none of its own.
    await expect(ui.locator('mat-dialog-container')).toHaveCount(0);
    await ui.keyboard.press('Escape');
    await expect(popup).toBeHidden();

    // A no opened nothing, and is not remembered: the next request asks again.
    expect(await calls()).toEqual([]);
    await answerOpenWith(app, OPEN);
    await invoke(ui, 'downloads:open', { id });
    await expect.poll(calls).toHaveLength(1);
    expect(await openAsked(app)).toEqual([OPEN_QUESTION, OPEN_QUESTION]);

    // A file that runs nothing is opened without a question.
    await go(ui, REPORT);
    const report = await newest(ui, 2);
    await inState(ui, report.id, 'complete');
    await invoke(ui, 'downloads:open', { id: report.id });
    await expect.poll(calls).toHaveLength(2);
    expect((await calls()).map((call) => `${call.slice(0, 5)}${path.basename(call)}`)).toEqual([
      'open install.sh',
      'open report.txt',
    ]);
    expect(await openAsked(app)).toHaveLength(2);
    expect(uiErrors).toEqual([]);
  });

  test('no shortcut works behind the question', async ({ app, ui }) => {
    await go(ui, INSTALL);
    const { id } = await newest(ui, 1);
    await inState(ui, id, 'complete');
    const tabCount = async (): Promise<number> => (await slice(ui, 'tabs')).tabs.length;

    await answerOpenWith(app, 'later');
    await invoke(ui, 'downloads:open', { id });
    expect(await openAsked(app)).toHaveLength(1);

    // What a shortcut would close or leave is out of reach behind the question.
    await pressKey(app, UI, 'T', MOD);
    await chooseMenuItem(app, 'tab.new', true);
    await invoke(ui, 'state:get'); // whatever the keys did has happened by now
    expect(await tabCount()).toBe(1);

    await answerHeld(app, CANCEL);
    await invoke(ui, 'state:get');
    await pressKey(app, UI, 'T', MOD);
    await expect.poll(tabCount).toBe(2);
  });

  test('a window that closes takes its question with it, and nobody has said yes', async ({
    app,
    ui,
  }) => {
    const calls = await recordShell(app);
    await go(ui, INSTALL);
    const { id } = await newest(ui, 1);
    await inState(ui, id, 'complete');
    await invoke(ui, 'command:run', { id: 'window.new' });
    await expect.poll(() => windowUis(app).length).toBe(2);
    const other = windowUis(app).find((page) => page !== ui);
    if (!other) {
      throw new Error('The second window has no UI.');
    }

    // The question stays open on the first window. Asking for the same file again, from either window, puts
    // no second question.
    await answerOpenWith(app, 'later');
    await invoke(ui, 'downloads:open', { id });
    await invoke(ui, 'downloads:open', { id });
    await invoke(other, 'downloads:open', { id });
    expect(await openAsked(app)).toHaveLength(1);

    // The first window closes with its question open. The file is not held for good: asked for in the other
    // window, it is asked about there.
    await answerOpenWith(app, OPEN);
    await invoke(ui, 'command:run', { id: 'window.close' }).catch(() => undefined);
    await expect.poll(() => windowUis(app).length).toBe(1);
    expect(await calls()).toEqual([]);
    await invoke(other, 'downloads:open', { id });
    await expect.poll(calls).toHaveLength(1);
    expect(await openAsked(app)).toHaveLength(2);
    const [first, second] = await openAskedOn(app);
    expect(typeof first).toBe('number');
    expect(typeof second).toBe('number');
    expect(second).not.toBe(first);

    // A late answer for the window that is gone opens nothing more.
    await answerHeld(app, OPEN);
    await invoke(other, 'state:get');
    expect(await calls()).toHaveLength(1);
  });

  test('the list is still there after the browser has been closed and opened again', async ({
    profile,
  }) => {
    const first = await launchApp(profile);
    const before = await uiOf(first);
    await go(before, REPORT);
    const { id } = await newest(before, 1);
    await inState(before, id, 'complete');
    await go(before, SLOW);
    const running = await newest(before, 2);
    await expect.poll(() => received(before, running.id)).toBeGreaterThan(0);
    const kept = await listed(before);
    await first.close();

    const second = await launchApp(profile);
    try {
      const after = await uiOf(second);
      const items = await listed(after);
      expect(items.map((each) => each.id)).toEqual(kept.map((each) => each.id));
      expect(items[1]).toMatchObject({ id, fileName: 'report.txt', state: 'complete' });
      // The one that ran when the browser closed did not finish, and its part is gone.
      expect(items[0]).toMatchObject({
        id: running.id,
        fileName: 'slow.bin',
        state: 'failed',
        error: 'The browser closed before it finished.',
      });
      expect(await saved(profile)).toEqual(['report.txt']);
    } finally {
      await second.close();
    }
  });
});

test.describe('the page menu', () => {
  test('a right-click builds the menu of what was clicked, where it was clicked, with no error', async ({
    app,
    ui,
  }) => {
    const menus = await catchMenus(app);
    const page = await openContextPage(app, ui);

    // macOS selects the text of a link or a word under the pointer, so a selection group may come along too.
    await page.click('#link', { button: 'right' });
    const onLink = await menus.next();
    expect(onLink.labels.slice(0, 4)).toEqual(LINK_ITEMS);
    expect(onLink.labels.at(-1)).toBe('Inspect');
    // It opens over the window, at the place of the click in the window, which is the page's place plus the
    // place in the page.
    const origin = await viewOrigin(app, CONTEXT);
    const link = await page.locator('#link').boundingBox();
    expect(onLink).toMatchObject({ overWindow: true, sourceType: 'mouse' });
    expect(
      Math.abs((onLink.x ?? 0) - (origin.x + (link?.x ?? 0) + (link?.width ?? 0) / 2)),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs((onLink.y ?? 0) - (origin.y + (link?.y ?? 0) + (link?.height ?? 0) / 2)),
    ).toBeLessThanOrEqual(1);
    expect(origin.y).toBeGreaterThan(0);

    await page.click('#image', { button: 'right' });
    const onImage = await menus.next();
    expect(hasRun(onImage.labels, IMAGE_ITEMS)).toBe(true);
    expect(onImage.disabled).toEqual([]);
    expect(onImage.labels.some((label) => label.startsWith('Open link'))).toBe(false);

    await page.evaluate(() => {
      const text = document.getElementById('text');
      const selection = getSelection();
      if (text && selection) {
        selection.selectAllChildren(text);
      }
    });
    await page.click('#text', { button: 'right' });
    const onText = await menus.next();
    expect(onText.labels[0]).toBe('Copy');
    expect(onText.labels[1]).toMatch(/^Search DuckDuckGo for “.+”$/);

    await page.click('#field', { button: 'right' });
    const onField = await menus.next();
    expect(hasRun(onField.labels, FIELD_ITEMS)).toBe(true);
    // The field holds text and nothing was done in it yet.
    expect(onField.disabled).toEqual(expect.arrayContaining(['Undo', 'Redo']));

    await page.evaluate(() => getSelection()?.removeAllRanges());
    await rightClickNothing(page);
    const onPage = await menus.next();
    expect(onPage.labels).toEqual([
      'Back',
      'Forward',
      'Reload',
      '-',
      'Print',
      '-',
      'Translate page…',
      '-',
      'Inspect',
    ]);
    expect(onPage.disabled).toEqual(['Forward']);

    // No menu shows a shortcut: the application menu does that.
    for (const menu of [onLink, onImage, onText, onField, onPage]) {
      expect(menu.accelerators.filter(Boolean)).toEqual([]);
    }
    expect(await menus.errors()).toEqual([]);
  });

  test('the menu’s items open a tab, copy an address, save an image and go back', async ({
    app,
    ui,
    profile,
  }) => {
    const menus = await catchMenus(app);
    const page = await openContextPage(app, ui);
    const { activeId } = await slice(ui, 'tabs');

    await page.click('#link', { button: 'right' });
    await menus.next();
    await menus.choose('Open link in new tab');
    // A new tab next to the page, in the background: the page stays in front.
    await expect.poll(async () => (await slice(ui, 'tabs')).tabs[1]?.url).toBe(`${SITE}/second`);
    const tabs = await slice(ui, 'tabs');
    expect(tabs.tabs).toHaveLength(2);
    expect(tabs.activeId).toBe(activeId);

    await page.click('#link', { button: 'right' });
    await menus.next();
    await menus.choose('Copy link address');
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(`${SITE}/second`);

    // Saving goes through the downloads: a safe name in the downloads folder, and an entry in the list.
    await page.click('#image', { button: 'right' });
    await menus.next();
    await menus.choose('Save image');
    const image = await newest(ui, 1);
    expect(await inState(ui, image.id, 'complete')).toMatchObject({
      fileName: 'image.svg',
      url: `${SITE}/image.svg`,
    });
    expect(await readFile(path.join(folderOf(profile), 'image.svg'), 'utf8')).toContain('<svg');

    await rightClickNothing(page);
    await menus.next();
    await menus.choose('Back');
    await expect
      .poll(async () => {
        const now = await slice(ui, 'tabs');
        return now.tabs.find((each) => each.id === activeId)?.url;
      })
      .toBe(HELLO);
    expect(await menus.errors()).toEqual([]);
  });
});

// A download draws other buttons when it pauses, resumes or finishes, and an entry that leaves a list takes its
// buttons with it. The button that had focus is gone either way: focus stays with the download, or goes next door.
test.describe('focus in the lists of downloads', () => {
  test('stays with a download in the toolbar’s popup while its buttons change', async ({
    app,
    ui,
    focus,
    uiErrors,
  }) => {
    void focus;
    await go(ui, SLOW);
    const { id } = await newest(ui, 1);
    await inState(ui, id, 'in-progress');
    await giveFocus(app, UI);

    await ui.getByRole('button', { name: /^Downloads/ }).click();
    const popup = ui.getByRole('dialog', { name: 'Downloads' });

    // With the pointer: the button that is clicked takes focus, and is gone a moment later.
    await popup.getByRole('button', { name: 'Pause slow.bin' }).click();
    await inState(ui, id, 'paused');
    await expect(popup.getByRole('button', { name: 'Resume slow.bin' })).toBeFocused();

    // With the keyboard, on the button that took its place.
    await ui.keyboard.press('Enter');
    await inState(ui, id, 'in-progress');
    await expect(popup.getByRole('button', { name: 'Pause slow.bin' })).toBeFocused();

    // Nobody asks for the last change: the download finishes.
    await inState(ui, id, 'complete');
    await expect(popup.getByRole('button', { name: 'Show slow.bin in folder' })).toBeFocused();

    // The list empties under the keyboard: focus stays in the popup.
    await invoke(ui, 'downloads:clear');
    await expect(popup.getByRole('button', { name: 'Show all downloads' })).toBeFocused();
    expect(uiErrors).toEqual([]);
  });

  test('stays in the list of the Downloads page when a download finishes or is taken off it', async ({
    app,
    ui,
    focus,
    uiErrors,
  }) => {
    void focus;
    await go(ui, REPORT);
    const report = await newest(ui, 1);
    await inState(ui, report.id, 'complete');
    await go(ui, SLOW);
    const { id } = await newest(ui, 2);
    await inState(ui, id, 'in-progress');
    await go(ui, 'oriel://downloads');
    await giveFocus(app, UI);

    const cancel = ui.getByRole('button', { name: 'Cancel slow.bin' });
    await cancel.focus();
    await expect(cancel).toBeFocused();
    await inState(ui, id, 'complete');
    await expect(ui.getByRole('button', { name: 'Show slow.bin in folder' })).toBeFocused();

    // As another window's page would: the main process is asked, and this page only hears of the change.
    await ui.getByRole('button', { name: 'Remove from list: slow.bin' }).focus();
    await invoke(ui, 'downloads:remove', { id });
    await expect(ui.getByRole('button', { name: 'Remove from list: report.txt' })).toBeFocused();

    await invoke(ui, 'downloads:clear');
    await expect(ui.getByRole('searchbox', { name: 'Search downloads' })).toBeFocused();
    expect(uiErrors).toEqual([]);
  });
});
