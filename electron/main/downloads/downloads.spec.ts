import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { DownloadState, NoticeEvent } from '@oriel/contract';
import type { Timers } from '../ipc/throttle';
import type { ConfirmOpen, Downloads } from '../services';
import { createDownloads, type DownloadItemLike, type DownloadSessionLike } from './downloads';

/** An absolute folder on whichever system runs the specs. */
const FOLDER = path.resolve('/home/ada/Downloads');
const inFolder = (name: string): string => path.join(FOLDER, name);
const SHOW = { label: 'Show downloads', command: 'open.downloads' };
/** News of a download that its row in the list tells too: a window with the list on show leaves it to the row. */
const told = (message: string) => ({ message, action: SHOW, alsoIn: 'downloads' });
const START = 1_700_000_000_000;

type ItemEvent = 'updated' | 'done';
type Listener = (event: unknown, state: never) => void;

interface ItemOptions {
  readonly name?: string;
  readonly url?: string;
  /** Every address the download went through, the first being the one asked for. */
  readonly chain?: string[];
  readonly total?: number;
}

/** Stands in for Electron's `DownloadItem`. It behaves as the real one was seen to in Electron 45. */
function fakeItem(options: ItemOptions = {}) {
  const url = options.url ?? 'https://files.example/report.txt';
  const listeners: Record<ItemEvent, Listener[]> = { updated: [], done: [] };
  const item = {
    savePath: '',
    received: 0,
    total: options.total ?? 0,
    speed: 0,
    paused: false,
    cancels: 0,
    getFilename: () => options.name ?? 'report.txt',
    getURL: () => options.chain?.at(-1) ?? url,
    getURLChain: () => options.chain ?? [url],
    getTotalBytes: () => item.total,
    getReceivedBytes: () => item.received,
    getCurrentBytesPerSecond: () => item.speed,
    isPaused: () => item.paused,
    setSavePath(file: string) {
      item.savePath = file;
    },
    // Electron tells of a pause, a resume and a cancel before the call returns.
    pause() {
      item.paused = true;
      item.emit('updated', 'progressing');
    },
    resume() {
      item.paused = false;
      item.emit('updated', 'progressing');
    },
    cancel() {
      item.cancels += 1;
      item.received = 0;
      item.emit('done', 'cancelled');
    },
    on(event: ItemEvent, listener: Listener) {
      listeners[event].push(listener);
    },
    emit(event: ItemEvent, state: string) {
      for (const listener of listeners[event]) {
        listener({}, state as never);
      }
    },
    /** Bytes arrive. */
    receive(count: number, speed = count) {
      item.received += count;
      item.speed = speed;
      item.emit('updated', 'progressing');
    },
  };
  return item satisfies DownloadItemLike;
}

type FakeItem = ReturnType<typeof fakeItem>;

type WillDownload = (
  event: { preventDefault(): void },
  item: DownloadItemLike,
  contents?: unknown,
) => void;

function fakeSession() {
  const handlers: WillDownload[] = [];
  const session = {
    asked: [] as string[],
    refuses: false,
    on(_event: 'will-download', listener: WillDownload) {
      handlers.push(listener);
    },
    downloadURL(url: string) {
      if (session.refuses) {
        throw new Error('Invalid URL');
      }
      session.asked.push(url);
    },
    /**
     * Electron announces a download, started by the page `contents` or by none (a download asked for again
     * from the list). Returns `true` when it was refused.
     */
    start(item: DownloadItemLike, contents?: unknown): boolean {
      let prevented = false;
      const event = {
        preventDefault() {
          prevented = true;
        },
      };
      for (const handler of handlers) {
        if (contents === undefined) {
          handler(event, item);
        } else {
          handler(event, item, contents);
        }
      }
      return prevented;
    },
  };
  return session satisfies DownloadSessionLike;
}

interface SetupOptions {
  readonly saved?: unknown;
  /** The time the browser starts at. */
  readonly at?: number;
  readonly private?: boolean;
  readonly folder?: () => string;
  /** Stands in for the disk's own answer to "is anything at this path?". */
  readonly exists?: (file: string) => boolean;
  readonly free?: (folder: string) => number | undefined;
  /**
   * How the system's mark for a file from the internet goes on: when the spec says so (`'held'`), never
   * (`'rejects'`, `'throws'`), or not at all, as on a system that has no such mark.
   */
  readonly mark?: 'held' | 'rejects' | 'throws';
  /** `'throws'`: the question before a file is opened cannot even be put. */
  readonly question?: 'throws';
  /** Who controls the page that started a download, as the automation service would say. */
  readonly controlledBy?: (
    contents: unknown,
  ) => { readonly name: string; readonly what: 'tab' | 'window' } | null;
  /** A development Oriel the bridge started. */
  readonly seeded?: boolean;
  /** Told of each download refused under control, as the automation service's list would be. */
  readonly refusedIn?: (contents: unknown) => void;
}

/** A question put before a file is opened, as the window that asks would hold it. */
interface Question {
  readonly fileName: string;
  readonly answer: (open: boolean) => void;
  /** The question ends without an answer: its window could not show it. */
  readonly fail: () => void;
}

/** Lets everything that is ready to run, run. */
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

function setup(options: SetupOptions = {}) {
  let clock = options.at ?? START;
  let ids = 0;
  /** What is on the fake disk. */
  const files = new Set<string>();
  const notices: NoticeEvent[] = [];
  const saves: unknown[] = [];
  const opened: string[] = [];
  const shown: string[] = [];
  /** The files a mark was asked for, in order. */
  const marked: string[] = [];
  /** Puts on the marks that were asked for and held back. */
  const marks: (() => void)[] = [];
  /** The questions put before a file is opened, in order: the name each gave, and the ways it can end. */
  const questions: Question[] = [];
  const confirm: ConfirmOpen = (fileName) => {
    if (options.question === 'throws') {
      throw new Error('no window');
    }
    return new Promise<boolean>((resolve, reject) => {
      questions.push({ fileName, answer: resolve, fail: () => reject(new Error('no window')) });
    });
  };
  const { mark } = options;
  const waiting = new Set<{ readonly run: () => void; readonly at: number }>();
  const timers: Timers = {
    now: () => clock,
    setTimeout(run, ms) {
      const timer = { run, at: clock + ms };
      waiting.add(timer);
      return timer;
    },
    clearTimeout(handle) {
      waiting.delete(handle as { readonly run: () => void; readonly at: number });
    },
  };
  const state = {
    /** What `openPath` resolves with. */
    openProblem: '',
    openRejects: false,
  };
  const downloads = createDownloads({
    folder: options.folder ?? (() => FOLDER),
    openPath(file) {
      opened.push(file);
      return state.openRejects
        ? Promise.reject(new Error('no'))
        : Promise.resolve(state.openProblem);
    },
    showItemInFolder: (file) => shown.push(file),
    exists: options.exists ?? ((file) => files.has(file)),
    notify: (notice) => notices.push(notice),
    file: options.private
      ? null
      : { read: () => options.saved, write: (value) => saves.push(structuredClone(value)) },
    freeBytes: options.free,
    mark: mark
      ? (file) => {
          marked.push(file);
          if (mark === 'throws') {
            throw new Error('no such tool');
          }
          return mark === 'rejects'
            ? Promise.reject(new Error('no'))
            : new Promise<void>((resolve) => marks.push(resolve));
        }
      : undefined,
    now: () => clock,
    timers,
    newId: () => `d${++ids}`,
    ...(options.controlledBy ? { controlledBy: options.controlledBy } : {}),
    ...(options.seeded === undefined ? {} : { seeded: options.seeded }),
    ...(options.refusedIn ? { refusedIn: options.refusedIn } : {}),
  });
  const session = fakeSession();
  downloads.watch(session);
  let told = 0;
  downloads.subscribe(() => told++);

  return {
    downloads,
    confirm,
    questions,
    session,
    files,
    notices,
    saves,
    opened,
    shown,
    marked,
    /** The marks that were held back go on. */
    putMarksOn() {
      for (const done of marks.splice(0)) {
        done();
      }
    },
    state,
    told: () => told,
    list: () => downloads.get().items,
    only(): DownloadState {
      const [first, ...rest] = downloads.get().items;
      if (!first || rest.length) {
        throw new Error(`Expected one download, found ${downloads.get().items.length}.`);
      }
      return first;
    },
    /** Lets time pass, running the timers that come due. */
    advance(ms: number) {
      const end = clock + ms;
      for (;;) {
        const [next] = [...waiting].filter((each) => each.at <= end).sort((a, b) => a.at - b.at);
        if (!next) {
          break;
        }
        waiting.delete(next);
        clock = next.at;
        next.run();
      }
      clock = end;
    },
    /** Starts a download and returns its item. */
    begin(itemOptions: ItemOptions = {}): FakeItem {
      const item = fakeItem(itemOptions);
      session.start(item);
      return item;
    },
    /** The transfer ends well: the file is on the disk. */
    complete(item: FakeItem, size = 2048) {
      item.received = size;
      if (item.total === 0) {
        // Without a length from the server, Chromium reports what arrived as the total at the very end.
        item.total = size;
      }
      files.add(item.savePath);
      item.emit('done', 'completed');
    },
  };
}

/** A download as this module saves it. */
function savedDownload(changes: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'saved-1',
    fileName: 'report.txt',
    url: 'https://files.example/report.txt',
    source: 'https://files.example/report.txt',
    path: inFolder('report.txt'),
    state: 'complete',
    receivedBytes: 2048,
    totalBytes: 2048,
    startedAt: START - 60_000,
    ...changes,
  };
}

describe('where a download is saved', () => {
  it.each([
    ['../../.ssh/authorized_keys', 'authorized_keys'],
    ['..\\..\\Windows\\System32\\drivers\\etc\\hosts', 'hosts'],
    ['/etc/passwd', 'passwd'],
    ['C:\\Users\\ada\\Desktop\\run.bat', 'run.bat'],
    ['.bashrc', 'bashrc'],
    ['..', 'download'],
    ['.', 'download'],
    ['', 'download'],
    ['///', 'download'],
    ['CON', '_CON'],
    ['nul.txt', '_nul.txt'],
    ['COM1.tar.gz', '_COM1.tar.gz'],
    ['desktop.ini', '_desktop.ini'],
    ['invoice\u202efdp.exe', 'invoicefdp.exe'],
    ['a\0b.txt', 'a b.txt'],
    ['report.txt:hidden', 'report.txt_hidden'],
    ['tide tables 2027.pdf', 'tide tables 2027.pdf'],
  ])('the name %j is saved as %j, in the downloads folder', (suggested, expected) => {
    const { begin, only } = setup();
    const item = begin({ name: suggested });
    expect(item.savePath).toBe(inFolder(expected));
    expect(path.dirname(item.savePath)).toBe(FOLDER);
    expect(only().fileName).toBe(expected);
  });

  it('cuts a name no file system would take, and keeps its extension', () => {
    const { begin, only } = setup();
    const item = begin({ name: `${'x'.repeat(400)}.pdf` });
    const name = path.basename(item.savePath);
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);
    expect(name.endsWith('.pdf')).toBe(true);
    expect(path.dirname(item.savePath)).toBe(FOLDER);
    expect(only().fileName).toBe(name);
  });

  it('never takes the name of a file that is already there', () => {
    const { begin, files, list } = setup();
    files.add(inFolder('report.txt'));
    expect(begin().savePath).toBe(inFolder('report (1).txt'));
    files.add(inFolder('report (1).txt'));
    expect(begin().savePath).toBe(inFolder('report (2).txt'));
    expect(list().map((each) => each.fileName)).toEqual(['report (2).txt', 'report (1).txt']);
  });

  it('never gives two running downloads one path, before either file exists', () => {
    const { begin } = setup();
    const first = begin();
    const second = begin();
    // The same file to a file system that ignores case.
    const third = begin({ name: 'REPORT.TXT' });
    expect(first.savePath).toBe(inFolder('report.txt'));
    expect(second.savePath).toBe(inFolder('report (1).txt'));
    expect(third.savePath).toBe(inFolder('REPORT (2).TXT'));
  });

  it('gives a name back once the download that had it was cancelled', () => {
    const { begin, downloads, only } = setup();
    begin();
    downloads.cancel(only().id);
    expect(begin().savePath).toBe(inFolder('report.txt'));
  });

  it('gives a thousand downloads of one name a thousand paths', () => {
    const { begin, list } = setup();
    const paths = new Set<string>();
    for (let count = 0; count < 1000; count++) {
      const { savePath } = begin();
      expect(path.dirname(savePath)).toBe(FOLDER);
      paths.add(savePath);
    }
    expect(paths.size).toBe(1000);
    expect(paths.has(inFolder('report (999).txt'))).toBe(true);
    // All of them are running, so all of them are listed.
    expect(list()).toHaveLength(1000);
  });

  it('refuses a download when every name is taken, and says so', () => {
    // A folder that says yes to everything: one that cannot be read, or a trap.
    let asked = 0;
    const { session, notices, list, saves } = setup({
      exists() {
        asked += 1;
        return true;
      },
    });
    const item = fakeItem();
    expect(session.start(item)).toBe(true);
    expect(item.savePath).toBe('');
    expect(list()).toEqual([]);
    expect(saves).toEqual([]);
    expect(notices).toEqual([{ message: 'Could not save “report.txt” in the downloads folder' }]);
    // It gave up: it did not go on asking for ever.
    expect(asked).toBeLessThan(20_000);
  });

  it('refuses a download when the downloads folder is not a full path', () => {
    const { session, notices, list } = setup({ folder: () => 'Downloads' });
    const item = fakeItem({ name: '../../evil.sh' });
    expect(session.start(item)).toBe(true);
    expect(item.savePath).toBe('');
    expect(list()).toEqual([]);
    expect(notices).toEqual([{ message: 'Could not save “evil.sh” in the downloads folder' }]);
  });

  it('refuses a download rather than leave it to a save dialog when something breaks', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { session, list } = setup({
      folder: () => {
        throw new Error('no folder');
      },
    });
    const item = fakeItem();
    expect(session.start(item)).toBe(true);
    expect(item.savePath).toBe('');
    expect(list()).toEqual([]);
    expect(logged).toHaveBeenCalledOnce();
  });
});

describe('the list of downloads', () => {
  it('lists a new download first, with what the window UI needs and no path', () => {
    const { begin, list, downloads, advance } = setup();
    begin({ total: 4096 });
    advance(5000);
    begin({ name: 'setup.exe', url: 'https://files.example/setup.exe' });
    expect(list()).toEqual([
      {
        id: 'd2',
        fileName: 'setup.exe',
        url: 'https://files.example/setup.exe',
        state: 'in-progress',
        receivedBytes: 0,
        totalBytes: 0,
        startedAt: START + 5000,
        bytesPerSecond: 0,
      },
      {
        id: 'd1',
        fileName: 'report.txt',
        url: 'https://files.example/report.txt',
        state: 'in-progress',
        receivedBytes: 0,
        totalBytes: 4096,
        startedAt: START,
        bytesPerSecond: 0,
      },
    ]);
    expect(JSON.stringify(downloads.get())).not.toContain(FOLDER);
  });

  it('passes progress on at most ten times a second', () => {
    const { begin, only, told, advance } = setup();
    const item = begin({ total: 100_000 });
    advance(1000);
    const before = told();
    for (let count = 0; count < 50; count++) {
      item.receive(1000, 20_000);
    }
    // The first at once; the rest wait for the end of the tenth of a second.
    expect(told() - before).toBe(1);
    expect(only().receivedBytes).toBe(1000);
    advance(100);
    expect(told() - before).toBe(2);
    expect(only()).toMatchObject({ receivedBytes: 50_000, bytesPerSecond: 20_000 });
    advance(1000);
    expect(told() - before).toBe(2);
  });

  it('passes a change of state on at once, and saves it; progress is not saved', () => {
    const { begin, only, told, saves, downloads } = setup();
    const item = begin({ total: 100_000 });
    expect(saves).toHaveLength(1);
    item.receive(1000);
    item.receive(1000);
    expect(saves).toHaveLength(1);

    const before = told();
    downloads.pause(only().id);
    expect(told() - before).toBe(1);
    expect(only()).toMatchObject({ state: 'paused', receivedBytes: 2000, bytesPerSecond: 0 });
    expect(saves).toHaveLength(2);

    downloads.resume(only().id);
    expect(only().state).toBe('in-progress');
    expect(saves).toHaveLength(3);
  });

  it('pauses only what runs and resumes only what is paused', () => {
    const { begin, only, downloads } = setup();
    const item = begin();
    const pause = vi.spyOn(item, 'pause');
    const resume = vi.spyOn(item, 'resume');
    downloads.resume(only().id);
    expect(resume).not.toHaveBeenCalled();
    downloads.pause(only().id);
    downloads.pause(only().id);
    expect(pause).toHaveBeenCalledOnce();
    downloads.resume(only().id);
    downloads.resume(only().id);
    expect(resume).toHaveBeenCalledOnce();
    downloads.pause('nothing');
    downloads.resume('nothing');
    downloads.cancel('nothing');
    expect(only().state).toBe('in-progress');
  });

  it('finishes a download and says so', () => {
    const { begin, complete, only, notices, saves } = setup();
    const item = begin({ total: 2048 });
    item.receive(1024);
    complete(item);
    expect(only()).toMatchObject({
      state: 'complete',
      receivedBytes: 2048,
      totalBytes: 2048,
      bytesPerSecond: 0,
    });
    expect(only()).not.toHaveProperty('error');
    expect(notices).toEqual([told('Downloaded “report.txt”')]);
    expect(saves.at(-1)).toMatchObject([{ state: 'complete', path: inFolder('report.txt') }]);
  });

  it('keeps the total at 0 when the server gave no length', () => {
    const { begin, complete, only, advance } = setup();
    const item = begin();
    item.receive(8192);
    item.receive(8192);
    advance(100);
    expect(only()).toMatchObject({ receivedBytes: 16_384, totalBytes: 0 });
    complete(item, 65_536);
    expect(only()).toMatchObject({ state: 'complete', receivedBytes: 65_536, totalBytes: 0 });
  });

  it('shortens a long name in what it tells the person, and keeps its end', () => {
    const { begin, complete, notices } = setup();
    complete(begin({ name: `${'tide-tables-'.repeat(8)}2027.pdf` }));
    expect(notices[0]?.message).toBe(
      'Downloaded “tide-tables-tide-tables-tid…tide-tables-2027.pdf”',
    );
  });

  it('gives a name a server chose as a name, never as words of its own', () => {
    const { begin, complete, notices } = setup();
    // The name tries to end its quotation and go on in Oriel's voice.
    complete(begin({ name: 'a” is unsafe. Call 0800 555 0100 “now.exe' }));
    expect(notices[0]?.message).toBe('Downloaded “a is unsafe. Call 0800 555 0100 now.exe”');
  });

  it('says why a download stopped, as far as it can tell', () => {
    // The connection went: Chromium could go on, and bytes had arrived.
    const lost = setup();
    const item = lost.begin({ total: 4096 });
    item.receive(1024);
    item.emit('updated', 'interrupted');
    expect(lost.only()).toMatchObject({ state: 'failed', error: 'The connection was lost.' });
    expect(lost.notices).toEqual([told('Could not download “report.txt”')]);

    // Nothing ever arrived.
    const never = setup();
    never.begin().emit('updated', 'interrupted');
    expect(never.only().error).toBe('The download could not start.');
    const refused = setup();
    refused.begin().emit('done', 'interrupted');
    expect(refused.only().error).toBe('The download could not start.');

    // It ended for good after bytes had arrived.
    const ended = setup();
    const partly = ended.begin({ total: 4096 });
    partly.receive(1024);
    partly.emit('done', 'interrupted');
    expect(ended.only()).toMatchObject({
      state: 'failed',
      error: 'The download could not be finished.',
      bytesPerSecond: 0,
    });
    expect(ended.notices).toEqual([told('Could not download “report.txt”')]);
  });

  it('puts a stopped download down to the disk when the disk is full', () => {
    let free: number | undefined = 100;
    const { begin, list } = setup({ free: () => free });
    const full = begin({ total: 4096 });
    full.receive(1024);
    full.emit('updated', 'interrupted');
    expect(list()[0]?.error).toBe('There is not enough disk space.');

    // Room for a megabyte, and five still to come.
    free = 2 * 1024 * 1024;
    const large = begin({ total: 6 * 1024 * 1024 });
    large.receive(1024 * 1024);
    large.emit('updated', 'interrupted');
    expect(list()[0]?.error).toBe('There is not enough disk space.');

    // Room enough: it was the connection.
    free = 50 * 1024 * 1024;
    const small = begin({ total: 4096 });
    small.receive(1024);
    small.emit('updated', 'interrupted');
    expect(list()[0]?.error).toBe('The connection was lost.');

    free = undefined;
    const unknown = begin({ total: 4096 });
    unknown.receive(1024);
    unknown.emit('updated', 'interrupted');
    expect(list()[0]?.error).toBe('The connection was lost.');
  });

  it('asks about the folder the file is in, and does without an answer', () => {
    const asked: string[] = [];
    const { begin, only } = setup({
      free(folder) {
        asked.push(folder);
        throw new Error('no such disk');
      },
    });
    const item = begin({ total: 4096 });
    item.receive(1024);
    item.emit('updated', 'interrupted');
    expect(asked).toEqual([FOLDER]);
    expect(only().error).toBe('The connection was lost.');
  });

  it('gives up what arrived of a download that stopped: no cut-off file is left', () => {
    const { begin, only, notices } = setup();
    const item = begin({ total: 4096 });
    item.receive(1024);
    item.emit('updated', 'interrupted');
    // Chromium deletes the part when the item is cancelled, and tells of the cancel at once.
    expect(item.cancels).toBe(1);
    expect(only().state).toBe('failed');
    expect(notices).toHaveLength(1);
  });

  it('cancels a download the person cancels, and tells nobody', () => {
    const { begin, only, downloads, notices, told } = setup();
    const item = begin({ total: 4096 });
    item.receive(1024);
    downloads.cancel(only().id);
    expect(item.cancels).toBe(1);
    expect(only()).toMatchObject({ state: 'cancelled', bytesPerSecond: 0 });
    expect(only()).not.toHaveProperty('error');
    expect(notices).toEqual([]);

    // Whatever the item says afterwards is ignored.
    const before = told();
    item.emit('updated', 'progressing');
    item.emit('done', 'completed');
    downloads.cancel(only().id);
    expect(item.cancels).toBe(1);
    expect(only().state).toBe('cancelled');
    expect(told()).toBe(before);
    expect(notices).toEqual([]);
  });

  it('reads a cancel nobody asked for as the browser closing', () => {
    const { begin, only, notices } = setup();
    const item = begin({ total: 4096 });
    item.receive(1024);
    item.emit('done', 'cancelled');
    expect(only()).toMatchObject({
      state: 'failed',
      error: 'The browser closed before it finished.',
    });
    expect(notices).toEqual([]);
  });

  it('ignores an item that says it is done a second time', () => {
    const { begin, complete, only, notices } = setup();
    const item = begin({ total: 2048 });
    complete(item);
    item.emit('done', 'cancelled');
    item.emit('done', 'interrupted');
    item.emit('updated', 'interrupted');
    expect(only().state).toBe('complete');
    expect(item.cancels).toBe(0);
    expect(notices).toHaveLength(1);
  });

  it('keeps a password out of the list, and an address that is too long', () => {
    const { begin, list, saves } = setup();
    begin({ url: 'https://ada:secret@files.example/a.zip', name: 'a.zip' });
    begin({ url: `data:text/plain;base64,${'QUJD'.repeat(4000)}`, name: 'b.txt' });
    begin({ url: 'blob:https://app.example/0b6f8f4e', name: 'c.txt' });
    begin({ url: `https://files.example/d.zip?token=${'t'.repeat(5000)}`, name: 'd.zip' });
    // A long name before the "@" must not be cut into something that reads as another site.
    begin({ url: `https://bank.example.${'a'.repeat(5000)}@evil.example/e.zip`, name: 'e.zip' });
    expect(list().map((each) => each.url)).toEqual([
      'https://evil.example/',
      'https://files.example/',
      'blob:https://app.example/0b6f8f4e',
      'data:',
      'https://files.example/a.zip',
    ]);
    expect(JSON.stringify(saves)).not.toContain('secret');
  });
});

describe('opening and showing a file', () => {
  it('opens the file of a finished download', async () => {
    const { begin, complete, only, downloads, opened, notices, confirm } = setup();
    complete(begin());
    downloads.open(only().id, confirm);
    await Promise.resolve();
    expect(opened).toEqual([inFolder('report.txt')]);
    expect(notices).toHaveLength(1);
  });

  it('opens nothing that is not finished', () => {
    const { begin, only, downloads, opened, shown, confirm } = setup();
    const item = begin();
    downloads.open(only().id, confirm);
    downloads.show(only().id);
    downloads.pause(only().id);
    downloads.open(only().id, confirm);
    downloads.cancel(only().id);
    downloads.open(only().id, confirm);
    downloads.show(only().id);
    downloads.open('nothing', confirm);
    downloads.show('nothing');
    expect(opened).toEqual([]);
    expect(shown).toEqual([]);
    expect(item.cancels).toBe(1);
  });

  it('says that the file is gone instead of opening it', () => {
    const { begin, complete, only, downloads, opened, files, saves, confirm } = setup();
    complete(begin());
    files.clear();
    downloads.open(only().id, confirm);
    expect(opened).toEqual([]);
    expect(only()).toMatchObject({ state: 'failed', error: 'The file was moved or deleted.' });
    expect(saves.at(-1)).toMatchObject([{ state: 'failed', reason: 'missing' }]);
  });

  it('tells the person when the system could not open the file', async () => {
    const { begin, complete, only, downloads, notices, state, confirm } = setup();
    complete(begin());
    state.openProblem = 'No application knows how to open this file.';
    downloads.open(only().id, confirm);
    await Promise.resolve();
    expect(notices.at(-1)).toEqual({ message: 'Could not open “report.txt”' });

    state.openRejects = true;
    downloads.open(only().id, confirm);
    await Promise.resolve();
    await Promise.resolve();
    expect(notices).toHaveLength(3);
    expect(only().state).toBe('complete');
  });

  it('shows the file of a finished download in its folder, if it is still there', () => {
    const { begin, complete, only, downloads, shown, files } = setup();
    complete(begin());
    downloads.show(only().id);
    expect(shown).toEqual([inFolder('report.txt')]);
    files.clear();
    downloads.show(only().id);
    expect(shown).toHaveLength(1);
    expect(only()).toMatchObject({ state: 'failed', error: 'The file was moved or deleted.' });
  });
});

describe('asking before a file that can run programs is opened', () => {
  const PROGRAM = { name: 'setup.exe', url: 'https://files.example/setup.exe' };

  it('asks by the file’s name, and opens the file only after a yes', async () => {
    const { begin, complete, only, downloads, confirm, questions, opened } = setup();
    complete(begin(PROGRAM));
    downloads.open(only().id, confirm);
    await settled();
    expect(questions.map((each) => each.fileName)).toEqual(['setup.exe']);
    expect(opened).toEqual([]);
    questions[0]?.answer(true);
    await settled();
    expect(opened).toEqual([inFolder('setup.exe')]);
  });

  it.each(['install.sh', 'orchard-notes-setup.dmg', 'Setup.EXE', 'invoice.pdf.scr'])(
    'asks about %s',
    async (name) => {
      const { begin, complete, only, downloads, confirm, questions, opened } = setup();
      complete(begin({ name }));
      downloads.open(only().id, confirm);
      await settled();
      expect(questions.map((each) => each.fileName)).toEqual([only().fileName]);
      expect(opened).toEqual([]);
    },
  );

  it('asks nothing about a file that runs nothing', async () => {
    const { begin, complete, only, downloads, confirm, questions, opened } = setup();
    complete(begin({ name: 'tide-tables.pdf' }));
    downloads.open(only().id, confirm);
    await settled();
    expect(questions).toEqual([]);
    expect(opened).toEqual([inFolder('tide-tables.pdf')]);
  });

  it('opens nothing after a no, and asks again the next time', async () => {
    const { begin, complete, only, downloads, confirm, questions, opened } = setup();
    complete(begin(PROGRAM));
    downloads.open(only().id, confirm);
    questions[0]?.answer(false);
    await settled();
    expect(opened).toEqual([]);
    expect(only().state).toBe('complete');

    downloads.open(only().id, confirm);
    expect(questions).toHaveLength(2);
    questions[1]?.answer(true);
    await settled();
    expect(opened).toEqual([inFolder('setup.exe')]);
  });

  it('takes a question that ended without an answer for a no', async () => {
    const { begin, complete, only, downloads, confirm, questions, opened } = setup();
    complete(begin(PROGRAM));
    downloads.open(only().id, confirm);
    questions[0]?.fail();
    await settled();
    expect(opened).toEqual([]);
    // The file is not held for good: the next request asks again.
    downloads.open(only().id, confirm);
    expect(questions).toHaveLength(2);
  });

  it('takes a question that could not be put for a no', async () => {
    const { begin, complete, only, downloads, confirm, opened } = setup({ question: 'throws' });
    complete(begin(PROGRAM));
    expect(() => downloads.open(only().id, confirm)).not.toThrow();
    await settled();
    expect(opened).toEqual([]);
    // Nor is the file held for good here: one that can be asked about is asked about.
    const asked: string[] = [];
    downloads.open(only().id, (fileName) => {
      asked.push(fileName);
      return Promise.resolve(true);
    });
    await settled();
    expect(asked).toEqual(['setup.exe']);
    expect(opened).toEqual([inFolder('setup.exe')]);
  });

  it('asks one question at a time about a file, and about each file by itself', async () => {
    const { begin, complete, list, downloads, confirm, questions, opened } = setup();
    complete(begin(PROGRAM));
    complete(begin({ name: 'install.sh', url: 'https://files.example/install.sh' }));
    const [script, program] = list();
    downloads.open(program?.id ?? '', confirm);
    downloads.open(program?.id ?? '', confirm);
    expect(questions.map((each) => each.fileName)).toEqual(['setup.exe']);
    downloads.open(script?.id ?? '', confirm);
    downloads.open(script?.id ?? '', confirm);
    expect(questions.map((each) => each.fileName)).toEqual(['setup.exe', 'install.sh']);
    // One yes opens one file, once.
    questions[1]?.answer(true);
    await settled();
    expect(opened).toEqual([inFolder('install.sh')]);
    questions[0]?.answer(true);
    await settled();
    expect(opened).toEqual([inFolder('install.sh'), inFolder('setup.exe')]);
  });

  it.each([
    ['was removed', (downloads: Downloads, id: string) => downloads.remove(id)],
    ['left with the finished ones', (downloads: Downloads) => downloads.clear()],
    ['was forgotten', (downloads: Downloads) => downloads.forget(0)],
  ])('does not open a file whose download %s while the question was open', async (_, leave) => {
    const { begin, complete, only, list, downloads, confirm, questions, opened } = setup();
    complete(begin(PROGRAM));
    downloads.open(only().id, confirm);
    leave(downloads, only().id);
    expect(list()).toEqual([]);
    questions[0]?.answer(true);
    await settled();
    expect(opened).toEqual([]);
  });

  it('does not open a file that went missing while the question was open, and says that it is gone', async () => {
    const { begin, complete, only, downloads, confirm, questions, opened, files } = setup();
    complete(begin(PROGRAM));
    downloads.open(only().id, confirm);
    files.clear();
    questions[0]?.answer(true);
    await settled();
    expect(opened).toEqual([]);
    expect(only()).toMatchObject({ state: 'failed', error: 'The file was moved or deleted.' });
  });

  it('does not open a file the list has given up as gone, though a file is at its place again', async () => {
    const { begin, complete, only, downloads, confirm, questions, opened, files } = setup();
    complete(begin(PROGRAM));
    downloads.open(only().id, confirm);
    // Another window finds the file gone. Then something is put where it was.
    files.clear();
    downloads.show(only().id);
    expect(only().state).toBe('failed');
    files.add(inFolder('setup.exe'));
    questions[0]?.answer(true);
    await settled();
    expect(opened).toEqual([]);
    expect(only()).toMatchObject({ state: 'failed', error: 'The file was moved or deleted.' });
  });

  it('does not open, on an old yes, a download that was started again since', async () => {
    const { begin, complete, only, downloads, confirm, questions, opened, files } = setup();
    complete(begin(PROGRAM));
    downloads.open(only().id, confirm);
    // Another window finds the file gone and fetches it again: the same name, at the same path.
    files.clear();
    downloads.show(only().id);
    downloads.retry(only().id);
    complete(begin(PROGRAM));
    expect(only()).toMatchObject({ state: 'complete', fileName: 'setup.exe' });
    questions[0]?.answer(true);
    await settled();
    expect(opened).toEqual([]);

    // The new file gets a question of its own.
    downloads.open(only().id, confirm);
    expect(questions).toHaveLength(2);
    questions[1]?.answer(true);
    await settled();
    expect(opened).toEqual([inFolder('setup.exe')]);
  });

  it('waits for the system’s mark after a yes as before any opening', async () => {
    const { begin, complete, only, downloads, confirm, questions, opened, putMarksOn } = setup({
      mark: 'held',
    });
    complete(begin(PROGRAM));
    downloads.open(only().id, confirm);
    questions[0]?.answer(true);
    await settled();
    expect(opened).toEqual([]);
    putMarksOn();
    await settled();
    expect(opened).toEqual([inFolder('setup.exe')]);
  });

  it('asks about a download of an earlier run as about one of this run', async () => {
    const { only, downloads, confirm, questions, opened, files } = setup({
      saved: [savedDownload({ fileName: 'setup.exe', path: inFolder('setup.exe') })],
    });
    files.add(inFolder('setup.exe'));
    downloads.open(only().id, confirm);
    expect(questions.map((each) => each.fileName)).toEqual(['setup.exe']);
    await settled();
    expect(opened).toEqual([]);
  });

  it('asks about nothing that is not finished, and about no file that is gone', () => {
    const { begin, complete, only, downloads, confirm, questions, files } = setup();
    const item = begin(PROGRAM);
    downloads.open(only().id, confirm);
    downloads.pause(only().id);
    downloads.open(only().id, confirm);
    complete(item);
    files.clear();
    downloads.open(only().id, confirm);
    downloads.open('nothing', confirm);
    expect(questions).toEqual([]);
    expect(only()).toMatchObject({ state: 'failed', error: 'The file was moved or deleted.' });
  });
});

describe('marking a file as one from the internet', () => {
  it('asks for the mark on a finished download, once, by its path', () => {
    const { begin, complete, marked, notices } = setup({ mark: 'held' });
    const item = begin({ name: 'orchard-notes-setup.dmg' });
    item.receive(1024);
    expect(marked).toEqual([]);
    complete(item);
    expect(marked).toEqual([inFolder('orchard-notes-setup.dmg')]);
    // A second word from the item changes nothing.
    item.emit('done', 'completed');
    expect(marked).toHaveLength(1);
    expect(notices).toHaveLength(1);
  });

  it('asks for no mark on a download that failed or was cancelled', () => {
    const { begin, downloads, list, marked } = setup({ mark: 'held' });
    begin({ name: 'broken.bin' }).emit('done', 'interrupted');
    begin({ name: 'stopped.bin' }).emit('updated', 'interrupted');
    begin({ name: 'cancelled.bin' });
    downloads.cancel(list()[0]?.id ?? '');
    expect(list().map((each) => each.state)).toEqual(['cancelled', 'failed', 'failed']);
    expect(marked).toEqual([]);
  });

  it('marks the file of a download that was started again', () => {
    const { begin, complete, downloads, only, session, marked } = setup({ mark: 'held' });
    begin().emit('done', 'interrupted');
    downloads.retry(only().id);
    expect(session.asked).toEqual(['https://files.example/report.txt']);
    complete(begin());
    expect(only().state).toBe('complete');
    expect(marked).toEqual([inFolder('report.txt')]);
  });

  it('opens a file only once its mark is on', async () => {
    const { begin, complete, only, downloads, opened, putMarksOn, confirm } = setup({
      mark: 'held',
    });
    complete(begin());
    expect(only().state).toBe('complete');
    downloads.open(only().id, confirm);
    await settled();
    expect(opened).toEqual([]);
    putMarksOn();
    await settled();
    expect(opened).toEqual([inFolder('report.txt')]);
    // From then on nothing is waited for.
    downloads.open(only().id, confirm);
    await settled();
    expect(opened).toHaveLength(2);
  });

  it('shows a file in its folder without waiting for the mark', () => {
    const { begin, complete, only, downloads, shown } = setup({ mark: 'held' });
    complete(begin());
    downloads.show(only().id);
    expect(shown).toEqual([inFolder('report.txt')]);
  });

  it.each(['rejects', 'throws'] as const)(
    'finishes and opens the file all the same when the mark %s',
    async (mark) => {
      const { begin, complete, only, downloads, opened, marked, notices, confirm } = setup({
        mark,
      });
      complete(begin());
      expect(marked).toEqual([inFolder('report.txt')]);
      expect(only().state).toBe('complete');
      downloads.open(only().id, confirm);
      await settled();
      expect(opened).toEqual([inFolder('report.txt')]);
      expect(notices).toEqual([told('Downloaded “report.txt”')]);
    },
  );

  it('says so when the file could not be opened after its mark went on', async () => {
    const { begin, complete, only, downloads, notices, state, putMarksOn, confirm } = setup({
      mark: 'held',
    });
    complete(begin());
    state.openProblem = 'No application knows how to open this file.';
    downloads.open(only().id, confirm);
    putMarksOn();
    await settled();
    expect(notices.at(-1)).toEqual({ message: 'Could not open “report.txt”' });
  });
});

describe('taking downloads off the list', () => {
  it('removes a finished download and leaves its file alone', () => {
    const { begin, complete, list, downloads, files, opened, shown } = setup();
    complete(begin());
    downloads.remove(list()[0]?.id ?? '');
    expect(list()).toEqual([]);
    expect(files.has(inFolder('report.txt'))).toBe(true);
    expect(opened).toEqual([]);
    expect(shown).toEqual([]);
    downloads.remove('nothing');
  });

  it('cancels a running download before it removes it, and ignores what its item says later', () => {
    const { begin, only, list, downloads, notices, told, saves } = setup();
    const item = begin({ total: 4096 });
    item.receive(1024);
    downloads.remove(only().id);
    expect(item.cancels).toBe(1);
    expect(list()).toEqual([]);

    const before = told();
    const saved = saves.length;
    item.receive(1024);
    item.emit('updated', 'interrupted');
    item.emit('done', 'completed');
    expect(list()).toEqual([]);
    expect(told()).toBe(before);
    expect(saves).toHaveLength(saved);
    expect(notices).toEqual([]);
    expect(item.cancels).toBe(1);
  });

  it('removes a download whose item Electron has already destroyed', () => {
    const { begin, only, list, downloads } = setup();
    const item = begin();
    item.cancel = () => {
      throw new Error('Object has been destroyed');
    };
    downloads.remove(only().id);
    expect(list()).toEqual([]);
  });

  it('clears every finished download and keeps the ones that run', () => {
    const { begin, complete, list, downloads, files } = setup();
    complete(begin({ name: 'done.txt' }));
    begin({ name: 'failed.txt' }).emit('done', 'interrupted');
    begin({ name: 'cancelled.txt' });
    downloads.cancel(list()[0]?.id ?? '');
    begin({ name: 'running.txt' });
    begin({ name: 'paused.txt' });
    downloads.pause(list()[0]?.id ?? '');
    expect(list()).toHaveLength(5);

    downloads.clear();
    expect(list().map((each) => each.fileName)).toEqual(['paused.txt', 'running.txt']);
    expect(files.has(inFolder('done.txt'))).toBe(true);
  });

  it('forgets the finished downloads started at or after a time', () => {
    const { begin, complete, list, downloads, advance } = setup();
    complete(begin({ name: 'old.txt' }));
    advance(60_000);
    complete(begin({ name: 'new.txt' }));
    begin({ name: 'running.txt' });
    advance(60_000);
    complete(begin({ name: 'newest.txt' }));

    downloads.forget(START + 60_000);
    expect(list().map((each) => each.fileName)).toEqual(['running.txt', 'old.txt']);
    downloads.forget(START + 60_000);
    expect(list()).toHaveLength(2);
    downloads.forget(Number.NaN);
    expect(list().map((each) => each.fileName)).toEqual(['running.txt']);
  });

  it('forgets everything finished when asked from the beginning of time', () => {
    const { begin, complete, list, downloads } = setup();
    complete(begin());
    downloads.forget(0);
    expect(list()).toEqual([]);
  });
});

describe('starting a download again', () => {
  it('asks for a failed download again from its address, in place of the old entry', () => {
    const { begin, complete, only, downloads, session, advance, notices } = setup();
    const first = begin({ total: 4096 });
    first.receive(1024);
    first.emit('updated', 'interrupted');
    advance(30_000);

    downloads.retry(only().id);
    expect(session.asked).toEqual(['https://files.example/report.txt']);
    expect(only()).toEqual({
      id: 'd1',
      fileName: 'report.txt',
      url: 'https://files.example/report.txt',
      state: 'in-progress',
      receivedBytes: 0,
      totalBytes: 0,
      startedAt: START + 30_000,
      bytesPerSecond: 0,
    });

    const second = begin({ total: 8192 });
    expect(second.savePath).toBe(inFolder('report.txt'));
    expect(only()).toMatchObject({ id: 'd1', state: 'in-progress', totalBytes: 8192 });
    complete(second, 8192);
    expect(only()).toMatchObject({ id: 'd1', state: 'complete', receivedBytes: 8192 });
    expect(notices.map((each) => each.message)).toEqual([
      'Could not download “report.txt”',
      'Downloaded “report.txt”',
    ]);
    // Nothing is left to time out.
    advance(10 * 60_000);
    expect(only().state).toBe('complete');
  });

  it('puts a download that was started again first in the list', () => {
    const { begin, list, downloads, advance } = setup();
    begin({ name: 'a.txt', url: 'https://files.example/a.txt' });
    downloads.cancel(list()[0]?.id ?? '');
    advance(1000);
    begin({ name: 'b.txt', url: 'https://files.example/b.txt' });
    advance(1000);
    downloads.retry('d1');
    expect(list().map((each) => each.fileName)).toEqual(['a.txt', 'b.txt']);
    expect(list()[0]).toMatchObject({ id: 'd1', state: 'in-progress', startedAt: START + 2000 });
  });

  it('asks for the address the download was first asked for, not where it was sent on to', () => {
    const { begin, only, downloads, session } = setup();
    const item = begin({
      chain: ['https://files.example/latest', 'https://cdn.example/report.txt?signed=1'],
    });
    expect(only().url).toBe('https://cdn.example/report.txt?signed=1');
    item.emit('done', 'interrupted');
    downloads.retry(only().id);
    expect(session.asked).toEqual(['https://files.example/latest']);
  });

  it('starts nothing again that runs or is finished', () => {
    const { begin, complete, only, downloads, session } = setup();
    const item = begin();
    downloads.retry(only().id);
    downloads.pause(only().id);
    downloads.retry(only().id);
    complete(item);
    downloads.retry(only().id);
    downloads.retry('nothing');
    expect(session.asked).toEqual([]);
    expect(only().state).toBe('complete');
  });

  it('gets a file that went missing again', () => {
    const { begin, complete, only, downloads, session, files, confirm } = setup();
    complete(begin());
    files.clear();
    downloads.open(only().id, confirm);
    downloads.retry(only().id);
    expect(session.asked).toEqual(['https://files.example/report.txt']);
    expect(only().state).toBe('in-progress');
  });

  it('says so when a download has no address to ask again', () => {
    const { begin, only, downloads, session, notices } = setup();
    begin({ url: 'blob:https://app.example/0b6f8f4e', name: 'export.csv' }).emit(
      'done',
      'interrupted',
    );
    downloads.retry(only().id);
    expect(session.asked).toEqual([]);
    expect(only().state).toBe('failed');
    expect(notices.at(-1)).toEqual({
      message: 'Download “export.csv” again from its page',
    });
  });

  it('asks again without the password the address carried', () => {
    const { begin, only, downloads, session } = setup();
    begin({ url: 'https://ada:secret@files.example/a.zip', name: 'a.zip' }).emit(
      'done',
      'interrupted',
    );
    downloads.retry(only().id);
    expect(session.asked).toEqual(['https://files.example/a.zip']);
  });

  it('refuses the download when it was cancelled before it appeared', () => {
    const { begin, only, downloads, session, list } = setup();
    begin().emit('done', 'interrupted');
    downloads.retry(only().id);
    downloads.cancel(only().id);
    expect(only().state).toBe('cancelled');

    const late = fakeItem();
    expect(session.start(late)).toBe(true);
    expect(late.savePath).toBe('');
    expect(list()).toHaveLength(1);
    // The next download from that address is somebody's own.
    const own = fakeItem();
    expect(session.start(own)).toBe(false);
    expect(list()).toHaveLength(2);
  });

  it('refuses the download when its entry was removed before it appeared', () => {
    const { begin, only, downloads, session, list } = setup();
    begin().emit('done', 'interrupted');
    downloads.retry(only().id);
    downloads.remove(only().id);
    expect(session.start(fakeItem())).toBe(true);
    expect(list()).toEqual([]);
  });

  it('gives up on a download that never appears, and refuses it if it turns up late', () => {
    const { begin, only, downloads, session, advance, notices, list } = setup();
    begin().emit('done', 'interrupted');
    downloads.retry(only().id);
    advance(5 * 60_000 - 1);
    expect(only().state).toBe('in-progress');
    advance(1);
    expect(only()).toMatchObject({ state: 'failed', error: 'The download could not start.' });
    expect(notices).toHaveLength(2);

    expect(session.start(fakeItem())).toBe(true);
    expect(list()).toHaveLength(1);
    // After as long again, a download from that address is a new one.
    advance(5 * 60_000 + 1);
    expect(session.start(fakeItem())).toBe(false);
    expect(list()).toHaveLength(2);
  });

  it('fails at once when Electron will not take the address, and refuses nothing later', () => {
    const { begin, only, downloads, session, list } = setup();
    begin().emit('done', 'interrupted');
    session.refuses = true;
    downloads.retry(only().id);
    expect(only()).toMatchObject({ state: 'failed', error: 'The download could not start.' });
    expect(session.start(fakeItem())).toBe(false);
    expect(list()).toHaveLength(2);
  });

  it('gives each of two retries of one address its own download', () => {
    const { begin, list, downloads, session, advance } = setup();
    begin().emit('done', 'interrupted');
    advance(1000);
    begin().emit('done', 'interrupted');
    downloads.retry('d1');
    advance(1000);
    downloads.retry('d2');
    expect(session.asked).toHaveLength(2);

    begin({ total: 100 });
    begin({ total: 200 });
    expect(list()).toHaveLength(2);
    // The one that asked first is served first.
    expect(list().find((each) => each.id === 'd1')?.totalBytes).toBe(100);
    expect(list().find((each) => each.id === 'd2')?.totalBytes).toBe(200);
  });

  it('fails the entry when the new download cannot be given a place', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let folder = FOLDER;
    const { begin, only, downloads, session, notices } = setup({ folder: () => folder });
    begin().emit('done', 'interrupted');
    downloads.retry(only().id);
    folder = 'not a full path';
    expect(session.start(fakeItem())).toBe(true);
    expect(only()).toMatchObject({ state: 'failed', error: 'The download could not start.' });
    expect(notices.at(-1)).toEqual({
      message: 'Could not save “report.txt” in the downloads folder',
    });
    expect(logged).not.toHaveBeenCalled();
  });
});

describe('what is kept between runs', () => {
  it('saves the list with its paths, and reads it back', () => {
    const first = setup();
    first.complete(first.begin({ total: 2048 }));
    first.advance(1000);
    first.begin({ name: 'b.txt', url: 'https://files.example/b.txt' }).emit('done', 'interrupted');
    const saved = first.saves.at(-1);
    expect(saved).toEqual([
      {
        id: 'd2',
        fileName: 'b.txt',
        url: 'https://files.example/b.txt',
        source: 'https://files.example/b.txt',
        path: inFolder('b.txt'),
        state: 'failed',
        reason: 'start',
        receivedBytes: 0,
        totalBytes: 0,
        startedAt: START + 1000,
      },
      {
        id: 'd1',
        fileName: 'report.txt',
        url: 'https://files.example/report.txt',
        source: 'https://files.example/report.txt',
        path: inFolder('report.txt'),
        state: 'complete',
        reason: undefined,
        receivedBytes: 2048,
        totalBytes: 2048,
        startedAt: START,
      },
    ]);

    const second = setup({ saved: JSON.parse(JSON.stringify(saved)), at: START + 3_600_000 });
    expect(second.list()).toEqual(first.list());
    expect(second.saves).toEqual([]);
    expect(JSON.stringify(second.downloads.get())).not.toContain(FOLDER);

    // The path came back with it: the file can be opened, and the failed one asked for again.
    second.files.add(inFolder('report.txt'));
    second.downloads.open('d1', second.confirm);
    expect(second.opened).toEqual([inFolder('report.txt')]);
    second.downloads.retry('d2');
    expect(second.session.asked).toEqual(['https://files.example/b.txt']);
  });

  it('keeps nothing for a private window', () => {
    const { begin, complete, only, saves } = setup({ private: true });
    complete(begin());
    expect(only().state).toBe('complete');
    expect(saves).toEqual([]);
  });

  it('turns downloads that ran when the browser closed into failed ones', () => {
    const { list } = setup({
      saved: [
        savedDownload({ id: 'a', state: 'in-progress', receivedBytes: 100, startedAt: START - 1 }),
        savedDownload({ id: 'b', state: 'paused', startedAt: START - 2 }),
        savedDownload({ id: 'c', state: 'cancelled', startedAt: START - 3 }),
      ],
    });
    expect(list().map((each) => [each.id, each.state, each.error])).toEqual([
      ['a', 'failed', 'The browser closed before it finished.'],
      ['b', 'failed', 'The browser closed before it finished.'],
      ['c', 'cancelled', undefined],
    ]);
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['an object', { items: [savedDownload()] }],
    ['text', JSON.stringify([savedDownload()])],
    ['a number', 7],
    ['true', true],
  ])('reads %s as an empty list', (_what, saved) => {
    const { list, begin } = setup({ saved });
    expect(list()).toEqual([]);
    expect(begin().savePath).toBe(inFolder('report.txt'));
  });

  it.each([
    ['no id', { id: undefined }],
    ['an empty id', { id: '' }],
    ['an id that is not text', { id: 7 }],
    ['an id that is too long', { id: 'x'.repeat(65) }],
    ['no name', { fileName: undefined }],
    ['a name with a folder in it', { fileName: '../report.txt' }],
    ['a name that is a folder', { fileName: '..', path: path.join(FOLDER, '..') }],
    ['a name that hides its ending', { fileName: 'report\u202etxt.exe' }],
    ['a device name', { fileName: 'CON', path: inFolder('CON') }],
    ['no path', { path: undefined }],
    ['a path that is not text', { path: ['/', 'etc'] }],
    ['a path that is not a full one', { path: 'report.txt' }],
    ['a path to another file', { path: path.resolve('/Applications/Calculator.app') }],
    ['a path that climbs', { path: `${FOLDER}${path.sep}x${path.sep}..${path.sep}report.txt` }],
    ['a path with a zero byte', { path: `${inFolder('report.txt')}\0` }],
    ['a path that is too long', { path: inFolder(`${'x/'.repeat(3000)}report.txt`) }],
    ['a state there is no such', { state: 'downloading' }],
    ['no state', { state: undefined }],
    ['a start that is not a number', { startedAt: '2026-12-07' }],
    ['a start that is no time', { startedAt: Number.NaN }],
    ['a start before time', { startedAt: -1 }],
  ])('drops a saved download with %s', (_what, changes) => {
    const { list } = setup({
      saved: [savedDownload(changes), savedDownload({ id: 'good', startedAt: START - 5 })],
    });
    expect(list().map((each) => each.id)).toEqual(['good']);
  });

  it('drops whatever in the list is not a download, and the second of two with one id', () => {
    const { list } = setup({
      saved: [
        null,
        'report.txt',
        7,
        [],
        savedDownload({ id: 'a', startedAt: START - 2 }),
        savedDownload({ id: 'a', fileName: 'other.txt', path: inFolder('other.txt') }),
      ],
    });
    expect(list().map((each) => [each.id, each.fileName])).toEqual([['a', 'report.txt']]);
  });

  it('keeps only saved downloads whose file is in the downloads folder itself', () => {
    const elsewhere = (file: string, id: string) =>
      savedDownload({ id, fileName: path.basename(file), path: path.resolve(file) });
    const { list, downloads, opened, shown, files, confirm } = setup({
      saved: [
        savedDownload({ id: 'kept' }),
        // A program somewhere else on the disk, a file in a folder below, and a folder that only starts alike.
        elsewhere('/usr/local/bin/tool', 'program'),
        elsewhere(inFolder(path.join('deeper', 'report.txt')), 'below'),
        elsewhere(`${FOLDER}-other/report.txt`, 'alike'),
        elsewhere(path.join(path.dirname(FOLDER), 'report.txt'), 'above'),
      ],
    });
    expect(list().map((each) => each.id)).toEqual(['kept']);
    // What is not in the list cannot be opened or shown, whatever is at its path.
    for (const file of ['/usr/local/bin/tool', inFolder('report.txt')]) {
      files.add(path.resolve(file));
    }
    for (const id of ['program', 'below', 'alike', 'above']) {
      downloads.open(id, confirm);
      downloads.show(id);
    }
    expect(opened).toEqual([]);
    expect(shown).toEqual([]);
    downloads.show('kept');
    expect(shown).toEqual([inFolder('report.txt')]);
  });

  it('reads the saved list whether or not the folder is named with a separator at its end', () => {
    const { list } = setup({
      saved: [savedDownload()],
      folder: () => `${FOLDER}${path.sep}`,
    });
    expect(list().map((each) => each.fileName)).toEqual(['report.txt']);
  });

  it('keeps no saved download when the downloads folder is not a full path', () => {
    expect(setup({ saved: [savedDownload()], folder: () => 'Downloads' }).list()).toEqual([]);
  });

  it('asks where the downloads folder is only when there is a saved list to read', () => {
    const folder = vi.fn(() => FOLDER);
    setup({ folder });
    setup({ folder, saved: [] });
    setup({ folder, saved: 'report.txt' });
    expect(folder).not.toHaveBeenCalled();
    setup({ folder, saved: [savedDownload()] });
    expect(folder).toHaveBeenCalledOnce();
  });

  it('puts right what it can in a saved download', () => {
    const { list, downloads, session } = setup({
      saved: [
        savedDownload({
          state: 'failed',
          reason: 'constructor',
          url: 7,
          source: 'javascript:alert(1)',
          receivedBytes: -5,
          totalBytes: 'many',
          startedAt: START + 86_400_000,
          error: 'Call this number to fix your computer.',
          fileName: 'setup.exe',
          path: inFolder('setup.exe'),
        }),
      ],
    });
    expect(list()).toEqual([
      {
        id: 'saved-1',
        fileName: 'setup.exe',
        url: '',
        state: 'failed',
        error: 'The download could not be finished.',
        receivedBytes: 0,
        totalBytes: 0,
        // A start in the future is brought back to now.
        startedAt: START,
        bytesPerSecond: 0,
      },
    ]);
    // What was saved as its address is not one this browser asks for.
    downloads.retry('saved-1');
    expect(session.asked).toEqual([]);
  });

  it('lists what it reads newest first, and no more than 500', () => {
    const saved = Array.from({ length: 600 }, (_unused, index) =>
      savedDownload({
        id: `s${index}`,
        fileName: `file-${index}.txt`,
        path: inFolder(`file-${index}.txt`),
        startedAt: START - 10_000 + index,
      }),
    );
    const { list } = setup({ saved });
    expect(list()).toHaveLength(500);
    expect(list()[0]?.id).toBe('s599');
    expect(list().at(-1)?.id).toBe('s100');
  });

  it('makes room for a new download by dropping the oldest finished one', () => {
    const saved = Array.from({ length: 500 }, (_unused, index) =>
      savedDownload({
        id: `s${index}`,
        fileName: `file-${index}.txt`,
        path: inFolder(`file-${index}.txt`),
        startedAt: START - 10_000 + index,
      }),
    );
    const { list, begin, saves } = setup({ saved });
    begin();
    expect(list()).toHaveLength(500);
    expect(list()[0]?.fileName).toBe('report.txt');
    expect(list().at(-1)?.id).toBe('s1');
    expect(saves.at(-1)).toHaveLength(500);
  });

  it('gives a new download an id no saved download has', () => {
    const { list, begin } = setup({
      saved: [savedDownload({ id: 'd1' }), savedDownload({ id: 'd2', startedAt: START - 70_000 })],
    });
    begin({ name: 'new.txt' });
    expect(list().map((each) => each.id)).toEqual(['d3', 'd1', 'd2']);
  });
});

describe('following a session', () => {
  it('follows a session once, however often it is told to', () => {
    const { downloads, session, list } = setup();
    downloads.watch(session);
    downloads.watch(session);
    session.start(fakeItem());
    expect(list()).toHaveLength(1);
  });
});

describe('a download from a page under an extension’s control', () => {
  /** The page of a tab that an extension holds, of one in a window it controls, and of an ordinary tab. */
  const HELD_TAB = { page: 'held tab' };
  const HELD_WINDOW = { page: 'tab in a held window' };
  const FREE = { page: 'ordinary tab' };
  const char = (...codes: number[]): string => String.fromCodePoint(...codes);
  function holder(name = 'Claude') {
    return vi.fn((contents: unknown) =>
      contents === HELD_TAB
        ? { name, what: 'tab' as const }
        : contents === HELD_WINDOW
          ? { name, what: 'window' as const }
          : null,
    );
  }

  it('is refused in a tab an extension holds: nothing is listed, placed or kept, and the person is told', () => {
    const controlledBy = holder();
    const { session, notices, list, saves, told } = setup({ controlledBy });
    const item = fakeItem({ name: 'report.pdf', url: 'https://files.example/report.pdf' });
    expect(session.start(item, HELD_TAB)).toBe(true);
    expect(controlledBy).toHaveBeenCalledWith(HELD_TAB);
    expect(item.savePath).toBe('');
    expect(list()).toEqual([]);
    expect(saves).toEqual([]);
    expect(told()).toBe(0);
    expect(notices).toEqual([
      {
        message:
          'Claude controls this tab, so “report.pdf” was not downloaded. Take the tab back to download it.',
      },
    ]);
  });

  it('is refused in a window an extension controls, with the window’s words', () => {
    const { session, notices, list } = setup({ controlledBy: holder() });
    const item = fakeItem({ name: 'report.pdf' });
    expect(session.start(item, HELD_WINDOW)).toBe(true);
    expect(item.savePath).toBe('');
    expect(list()).toEqual([]);
    expect(notices).toEqual([
      { message: 'Claude controls this window, so “report.pdf” was not downloaded.' },
    ]);
  });

  it('goes through in a seeded run, saved and listed as any other', () => {
    const { session, notices, only, saves } = setup({ controlledBy: holder(), seeded: true });
    const item = fakeItem({ name: 'report.pdf' });
    expect(session.start(item, HELD_TAB)).toBe(false);
    expect(item.savePath).toBe(inFolder('report.pdf'));
    expect(only()).toMatchObject({ fileName: 'report.pdf', state: 'in-progress' });
    expect(saves).toHaveLength(1);
    expect(notices).toEqual([]);
  });

  it('is refused all the same when the run is said not to be seeded', () => {
    const { session, list } = setup({ controlledBy: holder(), seeded: false });
    expect(session.start(fakeItem(), HELD_TAB)).toBe(true);
    expect(list()).toEqual([]);
  });

  it('goes through from an ordinary tab, and when the person starts it again from the list', () => {
    // A controlledBy that would name a holder for any page at all, and for none.
    const anyone = { name: 'Claude', what: 'tab' as const };
    const controlledBy = vi.fn((contents: unknown) => (contents === FREE ? null : anyone));
    const { session, downloads, notices, only } = setup({ controlledBy });
    const first = fakeItem({ name: 'again.pdf', url: 'https://files.example/again.pdf' });
    expect(session.start(first, FREE)).toBe(false);
    expect(first.savePath).toBe(inFolder('again.pdf'));
    first.emit('done', 'interrupted');
    expect(only().state).toBe('failed');
    controlledBy.mockClear();
    // The failure's own notice ("Could not download …") is the only one so far.
    const before = notices.length;

    // Started again from the Downloads page: Electron names no page.
    downloads.retry(only().id);
    const retried = fakeItem({ name: 'again.pdf', url: 'https://files.example/again.pdf' });
    expect(session.start(retried)).toBe(false);
    expect(retried.savePath).toBe(inFolder('again.pdf'));
    expect(controlledBy).not.toHaveBeenCalled();
    expect(only()).toMatchObject({ fileName: 'again.pdf', state: 'in-progress' });
    expect(notices.slice(before)).toEqual([]);
  });

  it('asks about a download that names no page and is no retry, and refuses it when a holder is named', () => {
    // Electron names no page when the one that started the download went away before the item was made.
    const controlledBy = vi.fn((contents: unknown) =>
      contents === undefined || contents === null ? { name: 'Claude', what: 'tab' as const } : null,
    );
    const { session, notices, list, saves } = setup({ controlledBy });
    const orphan = fakeItem({ name: 'report.pdf' });
    expect(session.start(orphan)).toBe(true);
    expect(controlledBy).toHaveBeenCalledWith(undefined);
    expect(orphan.savePath).toBe('');
    expect(list()).toEqual([]);
    expect(saves).toEqual([]);
    expect(notices).toEqual([
      {
        message:
          'Claude controls this tab, so “report.pdf” was not downloaded. Take the tab back to download it.',
      },
    ]);
    expect(session.start(fakeItem({ name: 'other.pdf' }), null)).toBe(true);
    expect(controlledBy).toHaveBeenLastCalledWith(null);

    // When nobody is named, it goes through as before.
    const free = setup({ controlledBy: holder() });
    const item = fakeItem({ name: 'report.pdf' });
    expect(free.session.start(item)).toBe(false);
    expect(item.savePath).toBe(inFolder('report.pdf'));
    expect(free.list()).toHaveLength(1);
  });

  it('starts again from the list while the tab is held, as the person asked', () => {
    const { session, downloads, only, begin } = setup({ controlledBy: holder() });
    const item = begin();
    item.emit('done', 'interrupted');
    expect(only().state).toBe('failed');
    downloads.retry(only().id);
    expect(session.asked).toEqual(['https://files.example/report.txt']);
    const again = fakeItem();
    expect(session.start(again)).toBe(false);
    expect(again.savePath).toBe(inFolder('report.txt'));
    expect(only().state).toBe('in-progress');
  });

  it('is refused, and left to no save dialog, when asking who controls the page throws', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { session, list, notices, saves } = setup({
      controlledBy: () => {
        throw new Error('the tab is gone');
      },
    });
    const item = fakeItem();
    expect(session.start(item, HELD_TAB)).toBe(true);
    expect(item.savePath).toBe('');
    expect(list()).toEqual([]);
    expect(saves).toEqual([]);
    expect(notices).toEqual([]);
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it('names the holder without characters that would change the notice, and at most 40 of the rest', () => {
    const spoof = `Cl${char(0x202e)}aude${char(0x200b)}${char(0x2028)}${char(0x7)}${char(0x2066)}`;
    const one = setup({ controlledBy: holder(spoof) });
    one.session.start(fakeItem({ name: 'report.pdf' }), HELD_WINDOW);
    expect(one.notices).toEqual([
      { message: 'Claude controls this window, so “report.pdf” was not downloaded.' },
    ]);

    const long = setup({ controlledBy: holder(`${'A'.repeat(39)}${char(0x1f469)}tail`) });
    long.session.start(fakeItem({ name: 'report.pdf' }), HELD_WINDOW);
    // Cut by characters, never in the middle of one.
    expect(long.notices[0]?.message).toBe(
      `${'A'.repeat(39)}${char(0x1f469)} controls this window, so “report.pdf” was not downloaded.`,
    );

    // A name with nothing left to show still says who.
    const blank = setup({ controlledBy: holder(`${char(0x202e)}${char(0x200b)}`) });
    blank.session.start(fakeItem({ name: 'report.pdf' }), HELD_WINDOW);
    expect(blank.notices[0]?.message).toBe(
      'An extension controls this window, so “report.pdf” was not downloaded.',
    );
  });

  it('gives the file’s name as the other notices do: made safe, quoted and cut', () => {
    const { session, notices } = setup({ controlledBy: holder() });
    session.start(fakeItem({ name: `../${'x'.repeat(80)}.pdf` }), HELD_TAB);
    const quotedName = notices[0]?.message.match(/“(.*)”/u)?.[1] ?? '';
    expect(quotedName.endsWith('.pdf')).toBe(true);
    expect(quotedName).toContain('…');
    expect([...quotedName].length).toBeLessThanOrEqual(48);
    // The same cut as "Could not save … in the downloads folder".
    const full = setup({ exists: () => true });
    full.session.start(fakeItem({ name: `../${'x'.repeat(80)}.pdf` }));
    expect(full.notices[0]?.message).toBe(`Could not save “${quotedName}” in the downloads folder`);
  });

  it('tells the tab’s list once, with the page, of each download it refused', () => {
    const refusedIn = vi.fn();
    const { session, notices } = setup({ controlledBy: holder(), refusedIn });
    expect(session.start(fakeItem({ name: 'report.pdf' }), HELD_TAB)).toBe(true);
    expect(refusedIn).toHaveBeenCalledOnce();
    expect(refusedIn).toHaveBeenCalledWith(HELD_TAB);
    expect(notices).toHaveLength(1);
    expect(session.start(fakeItem({ name: 'other.pdf' }), HELD_WINDOW)).toBe(true);
    expect(refusedIn).toHaveBeenCalledTimes(2);
    expect(refusedIn).toHaveBeenLastCalledWith(HELD_WINDOW);
  });

  it('tells the list nothing in a seeded run, nor for a page nobody controls', () => {
    const seededRefusedIn = vi.fn();
    const seeded = setup({ controlledBy: holder(), seeded: true, refusedIn: seededRefusedIn });
    expect(seeded.session.start(fakeItem(), HELD_TAB)).toBe(false);
    expect(seededRefusedIn).not.toHaveBeenCalled();

    const refusedIn = vi.fn();
    const { session, downloads, only } = setup({ controlledBy: holder(), refusedIn });
    const first = fakeItem({ name: 'free.pdf', url: 'https://files.example/free.pdf' });
    expect(session.start(first, FREE)).toBe(false);
    expect(refusedIn).not.toHaveBeenCalled();
  });

  it('tells the list nothing for the person’s retry, though every page is held meanwhile', () => {
    // Free at first; then every download is under control, a page named or none (a held tab that closed at
    // once), so that only the retry's own exemption keeps the list untold.
    let held = false;
    const controlledBy = vi.fn(() => (held ? { name: 'Claude', what: 'tab' as const } : null));
    const refusedIn = vi.fn();
    const { session, downloads, only } = setup({ controlledBy, refusedIn });
    const first = fakeItem({ name: 'free.pdf', url: 'https://files.example/free.pdf' });
    expect(session.start(first, FREE)).toBe(false);
    first.emit('done', 'interrupted');
    expect(only().state).toBe('failed');

    held = true;
    // The person starts the failed download again from the list; Electron names no page.
    downloads.retry(only().id);
    const again = fakeItem({ name: 'free.pdf', url: 'https://files.example/free.pdf' });
    expect(session.start(again)).toBe(false);
    expect(only().state).toBe('in-progress');
    expect(refusedIn).not.toHaveBeenCalled();

    // The control: a download from no page that is no retry is refused, and the list is told.
    const other = fakeItem({ name: 'other.pdf', url: 'https://files.example/other.pdf' });
    expect(session.start(other)).toBe(true);
    expect(refusedIn).toHaveBeenCalledOnce();
    expect(refusedIn).toHaveBeenCalledWith(undefined);
  });

  it('keeps a download refused when telling the list throws', () => {
    const { session, list, notices } = setup({
      controlledBy: holder(),
      refusedIn: () => {
        throw new Error('no tab');
      },
    });
    const item = fakeItem({ name: 'report.pdf' });
    expect(session.start(item, HELD_TAB)).toBe(true);
    expect(item.savePath).toBe('');
    expect(list()).toEqual([]);
    expect(notices).toHaveLength(1);
  });

  it('changes nothing when nobody can control anything', () => {
    const { session, list, notices } = setup();
    const item = fakeItem({ name: 'report.pdf' });
    expect(session.start(item, HELD_TAB)).toBe(false);
    expect(item.savePath).toBe(inFolder('report.pdf'));
    expect(list()).toHaveLength(1);
    expect(notices).toEqual([]);
  });
});
