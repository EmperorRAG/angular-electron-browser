import {
  type LanguageFiles,
  NO_PICTURES,
  type PictureReader,
  type TabPictures,
} from '@oriel/contract';
import { describe, expect, it } from 'vitest';

import type { ReadLine } from '../../../engines/reader-protocol';
import type { PictureList, Shown } from '../../../page-script/picture-shapes';
import type { Timers } from '../../ipc/throttle';
import { createStore } from '../../store';
import { createTranslation } from '../translation';
import type { EngineAnswer, PackState, PageDoor, PageScript, TabFacts } from '../types';
import { createPictures } from './pictures';
import type {
  Fetched,
  PictureBytes,
  PictureCalls,
  PixelsRead,
  ReadAnswer,
  Readers,
  TabPage,
} from './types';

// ---------------------------------------------------------------------------------------------------------
// Fakes for every part the service is given.

/** Timers that run when they are told to. */
function fakeTimers() {
  let handles = 0;
  const waiting = new Map<number, () => void>();
  const timers: Timers = {
    now: () => 0,
    setTimeout: (run) => {
      handles += 1;
      waiting.set(handles, run);
      return handles;
    },
    clearTimeout: (handle) => {
      waiting.delete(handle as number);
    },
  };
  return {
    timers,
    fire(): void {
      for (const [handle, run] of [...waiting]) {
        waiting.delete(handle);
        run();
      }
    },
  };
}

/** Lets every waiting promise settle. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A promise and its resolve, for a call that is held until a test lets it go. */
function held<T>() {
  let release: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

const READY: LanguageFiles = { kind: 'ready' };
const ABSENT: LanguageFiles = { kind: 'absent' };
const DOWNLOADING: LanguageFiles = { kind: 'downloading', receivedBytes: 0 };
const FAILED: LanguageFiles = { kind: 'failed', reason: 'network' };

const pngOf = (mark: number): Uint8Array => new Uint8Array([137, 80, 78, 71, mark]);
const markOf = (bytes: Uint8Array): number => bytes[bytes.length - 1] ?? -1;
const line = (text: string, y = 10): ReadLine => ({ x: 20, y, w: 100, h: 30, text });

/** A store of files by language, with downloads that start in the very step they are asked for. */
function fakeFiles<T extends { readonly from: string; readonly files: LanguageFiles }>(
  initial: readonly T[],
  writable: boolean,
) {
  const store = createStore<readonly T[]>(initial);
  const calls: string[] = [];
  let starts = true;
  let closed = false;
  const set = (from: string, files: LanguageFiles): void => {
    store.set(store.get().map((one) => (one.from === from ? { ...one, files } : one)));
  };
  return {
    store,
    calls,
    set,
    closed: () => closed,
    /** Downloads that are asked for start, or not. */
    starting: (on: boolean) => {
      starts = on;
    },
    parts: {
      get: () => store.get(),
      subscribe: store.subscribe,
      writable,
      has: (from: string) => store.get().some((one) => one.from === from),
      download: (from: string) => {
        calls.push(`download ${from}`);
        if (starts) {
          set(from, DOWNLOADING);
        }
      },
      cancel: (from: string) => {
        calls.push(`cancel ${from}`);
      },
      remove: (from: string) => {
        calls.push(`remove ${from}`);
      },
      close: () => {
        closed = true;
      },
    },
  };
}

/** A document in a tab, as the fake script sees it. */
interface FakeDocument {
  readonly token: string;
  /** What `pictures` lists, less those gone through, as the script does: those `pixels` was asked for. */
  readonly pictures: readonly number[];
  readonly more: boolean;
  /** The overlays shown, by the picture's id. */
  readonly overlays: Map<number, Shown>;
  /** The pictures `pixels` was asked for, until `clear`. */
  readonly through: Set<number>;
}

/**
 * The page script over documents that each hold one token, and a page as `Translation.pageOf` gives it: calls go
 * one at a time, in the order they were made, and answer `null` once the tab is in another document or the
 * signal was aborted before their turn.
 */
function fakePages() {
  const documents = new Map<string, FakeDocument>();
  const facts = new Map<string, TabFacts>();
  const doors = new Map<string, PageDoor>();
  const queues = new Map<string, Promise<unknown>>();
  const log: string[] = [];
  /** Each call of the script, and the signal of the page's turn it was sent in: `null` outside any turn. */
  const turns: { readonly call: string; readonly signal: AbortSignal | null }[] = [];
  /** The signal of the turn whose work is being started, while it is. */
  let turn: AbortSignal | null = null;
  /** Calls held until a test lets them go, by name. */
  const holds: Partial<Record<'pictures' | 'pixels' | 'overlay', Promise<unknown>>> = {};
  let made = 0;

  const owner = (door: PageDoor, token: string): FakeDocument | null => {
    for (const [tabId, one] of doors) {
      if (one === door) {
        const document = documents.get(tabId);
        return document?.token === token ? document : null;
      }
    }
    return null;
  };

  const script: PictureCalls = {
    pictures: async (door, token) => {
      log.push(`pictures ${token}`);
      turns.push({ call: 'pictures', signal: turn });
      await holds.pictures;
      const document = owner(door, token);
      if (!document) return null;
      const pictures = document.pictures
        .filter((id) => !document.through.has(id))
        .map((id) => ({ id, kind: 'img' as const, url: null, width: 800, height: 600 }));
      return { pictures, more: document.more } satisfies PictureList;
    },
    pixels: async (door, token, id) => {
      log.push(`pixels ${token} ${id}`);
      turns.push({ call: 'pixels', signal: turn });
      await holds.pixels;
      const document = owner(door, token);
      if (!document) return null;
      document.through.add(id);
      return { ok: true, width: 800, height: 600, bytes: pngOf(id) } satisfies PixelsRead;
    },
    overlay: async (door, token, shown) => {
      log.push(`overlay ${token} ${shown.id}`);
      turns.push({ call: 'overlay', signal: turn });
      await holds.overlay;
      const document = owner(door, token);
      if (!document) return null;
      document.overlays.set(shown.id, shown);
      return true;
    },
    clear: async (door, token) => {
      log.push(`clear ${token}`);
      turns.push({ call: 'clear', signal: turn });
      await Promise.resolve();
      const document = owner(door, token);
      document?.overlays.clear();
      document?.through.clear();
      return true;
    },
  };

  const pageOf = (tabId: string): TabPage | null => {
    const document = documents.get(tabId);
    const tab = facts.get(tabId);
    const door = doors.get(tabId);
    if (!document || !tab || !door) {
      return null;
    }
    const { token } = document;
    return {
      facts: tab,
      door,
      token,
      call: <T>(signal: AbortSignal, work: () => Promise<T>): Promise<T | null> => {
        const run = async (): Promise<T | null> => {
          if (signal.aborted || documents.get(tabId)?.token !== token) {
            return null;
          }
          // The script's call says whose turn it is as it starts, before it waits for anything.
          turn = signal;
          const working = work();
          turn = null;
          return working;
        };
        const next = (queues.get(tabId) ?? Promise.resolve()).then(run, run);
        queues.set(
          tabId,
          next.catch(() => undefined),
        );
        return next;
      },
    };
  };

  return {
    script,
    pageOf,
    log,
    turns,
    holds,
    documents,
    doors,
    /** The tab shows a new document, which lists these pictures. */
    show(
      tabId: string,
      pictures: readonly number[] = [1, 2],
      fields: Partial<TabFacts> & { readonly more?: boolean } = {},
    ): FakeDocument {
      made += 1;
      const { more = false, ...rest } = fields;
      const document: FakeDocument = {
        token: `t${made}`,
        pictures,
        more,
        overlays: new Map(),
        through: new Set(),
      };
      documents.set(tabId, document);
      facts.set(tabId, {
        id: tabId,
        url: 'https://manga.example/chapter/1',
        private: false,
        webContentsId: made,
        ...rest,
      });
      if (!doors.has(tabId)) {
        doors.set(tabId, { run: () => Promise.resolve(null) });
      }
      return document;
    },
    /** The tab closed, or its page has no token yet. */
    drop(tabId: string): void {
      documents.delete(tabId);
    },
  };
}

const WORDS: Readonly<Record<string, string>> = { こんにちは: 'hello', 世界: 'world', 猫: 'cat' };

function fakeReader() {
  const reads: string[] = [];
  /** What a read answers for a picture's mark; a missing one reads two lines. */
  const answers = new Map<number, () => ReadAnswer | Promise<ReadAnswer>>();
  let closed = false;
  return {
    reads,
    answers,
    closed: () => closed,
    client: {
      read: async (from: string, picture: PictureBytes): Promise<ReadAnswer> => {
        reads.push(`${from} ${markOf(picture.bytes)}`);
        await Promise.resolve();
        const answer = answers.get(markOf(picture.bytes));
        return answer
          ? answer()
          : { ok: true, width: 400, height: 300, lines: [line('こんにちは'), line('世界', 50)] };
      },
      close: () => {
        closed = true;
      },
    },
  };
}

function fakeEngine() {
  const calls: (readonly string[])[] = [];
  let answer: (texts: readonly string[]) => EngineAnswer | Promise<EngineAnswer> = (texts) => ({
    ok: true,
    texts: texts.map((text) => WORDS[text] ?? text),
  });
  return {
    calls,
    answerWith: (next: typeof answer) => {
      answer = next;
    },
    client: {
      translate: async (_from: string, _to: string, texts: readonly string[]) => {
        calls.push(texts);
        await Promise.resolve();
        return answer(texts);
      },
    },
  };
}

/**
 * Page translation, made for its count of the engine's stops (`sites`), which the pictures service shares: a
 * page in German, which it translates with an engine that answers at once, and the calls its script was asked.
 */
function textTranslation(timers: Timers) {
  const calls: string[] = [];
  const packs = createStore<readonly PackState[]>([
    { from: 'de', to: 'en', sizeBytes: 1, files: READY },
  ]);
  const script: PageScript = {
    probe: () =>
      Promise.resolve({ fresh: true, lang: 'de', sample: 'Hallo Welt, das ist ein Haus' }),
    find: () => Promise.resolve(null),
    collect: () => {
      calls.push('collect');
      return Promise.resolve({ units: [], done: true, partial: false });
    },
    apply: () => Promise.resolve({ written: 0, lost: 0 }),
    restore: () => Promise.resolve(true),
  };
  const translation = createTranslation({
    settings: { offer: () => false, check: () => false },
    packs: {
      get: packs.get,
      subscribe: packs.subscribe,
      writable: true,
      has: (from) => from === 'de',
      download: () => undefined,
      cancel: () => undefined,
      remove: () => undefined,
      files: () => Promise.resolve(null),
      close: () => undefined,
    },
    engine: {
      translate: (_from, _to, texts) => {
        calls.push('translate');
        return Promise.resolve({ ok: true, texts });
      },
      close: () => undefined,
    },
    script,
    check: null,
    doubtful: () => [],
    always: { get: () => [], set: () => undefined },
    timers,
    token: () => 'text',
  });
  return { translation, calls };
}

interface Options {
  readonly readers?: readonly LanguageFiles[];
  readonly pair?: LanguageFiles;
  readonly writable?: boolean;
  /** Whether the readers' store keeps files; `writable` when it is not given. */
  readonly readersWritable?: boolean;
}

function setup(options: Options = {}) {
  const clock = fakeTimers();
  const pages = fakePages();
  const readers = fakeFiles<PictureReader>(
    [{ from: 'ja', sizeBytes: 160_458_632, files: options.readers?.[0] ?? READY }],
    options.readersWritable ?? options.writable ?? true,
  );
  const packs = fakeFiles<PackState>(
    [
      { from: 'ja', to: 'en', sizeBytes: 46_000_000, files: options.pair ?? READY },
      { from: 'de', to: 'en', sizeBytes: 24_000_000, files: READY },
    ],
    options.writable ?? true,
  );
  const reader = fakeReader();
  const engine = fakeEngine();
  const fetches: { readonly url: string; readonly referrer: string | null }[] = [];
  const readersDeps: Readers = { ...readers.parts, files: () => Promise.resolve(null) };
  const text = textTranslation(clock.timers);
  const pictures = createPictures({
    pageOf: pages.pageOf,
    script: pages.script,
    readers: readersDeps,
    packs: packs.parts,
    reader: reader.client,
    engine: engine.client,
    sites: text.translation.sites,
    fetch: (url, referrer): Promise<Fetched> => {
      fetches.push({ url, referrer });
      return Promise.resolve({ ok: false, why: 'status' });
    },
    timers: clock.timers,
  });
  const changes: string[] = [];
  pictures.onChange((tabId) => changes.push(tabId));
  /** Runs every pause of the page's retries, until nothing waits. */
  const drain = async (): Promise<void> => {
    for (let i = 0; i < 10; i += 1) {
      await settle();
      clock.fire();
    }
    await settle();
  };
  return {
    pictures,
    pages,
    readers,
    packs,
    reader,
    engine,
    text,
    fetches,
    changes,
    drain,
    state: (tabId: string): TabPictures => pictures.stateOf(tabId),
  };
}

const state = (fields: Partial<TabPictures>): TabPictures => ({ ...NO_PICTURES, ...fields });

// ---------------------------------------------------------------------------------------------------------

describe('translate', () => {
  it('reads the pictures of the tab’s page: working, then done with its counts, each change told', async () => {
    const t = setup();
    const document = t.pages.show('tab1');
    const seen: TabPictures[] = [];
    t.pictures.onChange((tabId) => seen.push(t.state(tabId)));
    t.pictures.translate('tab1', 'ja');
    expect(t.state('tab1')).toEqual(state({ phase: 'working', from: 'ja' }));
    await t.drain();
    expect(t.state('tab1')).toEqual(
      state({ phase: 'done', from: 'ja', done: 2, total: 2, lines: 4 }),
    );
    expect(seen.map((one) => one.phase)).toEqual([
      'working',
      'working',
      'working',
      'working',
      'done',
    ]);
    expect(document.overlays.get(1)?.lines.map((one) => one.text)).toEqual(['hello', 'world']);
    expect(document.overlays.get(1)?.lang).toBe('en');
    expect(t.reader.reads).toEqual(['ja 1', 'ja 2']);
  });

  it('goes through the tab’s page: every call carries its document’s token', async () => {
    const t = setup();
    t.pages.show('tab1', [7]);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.pages.log).toEqual(['pictures t1', 'pixels t1 7', 'overlay t1 7']);
  });

  it('sends pictures, pixels and overlay in the tab’s turn, under the run’s own signal, which its stop aborts', async () => {
    const t = setup();
    t.pages.show('tab1', [1, 2]);
    const overlaying = held<void>();
    t.pages.holds.overlay = overlaying.promise;
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    const turns = [...t.pages.turns];
    expect(turns.map(({ call }) => call)).toEqual(['pictures', 'pixels', 'overlay']);
    const signal = turns[0]?.signal ?? null;
    expect(signal).not.toBeNull();
    expect(signal?.aborted).toBe(false);
    for (const one of turns) {
      expect(one.signal).toBe(signal);
    }
    // The stop aborts the very signal the run's calls went under: a call that waits its turn is not sent.
    t.pictures.showOriginal('tab1');
    expect(signal?.aborted).toBe(true);
    overlaying.release();
    await t.drain();
    expect(t.pages.turns.slice(turns.length).map(({ call }) => call)).toEqual(['clear']);
  });

  it('takes the newer door of the same document at the next press', async () => {
    const t = setup();
    const document = t.pages.show('tab1', [1]);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1').phase).toBe('done');
    // The tab hands a new door for the same document: the old one opens on nothing now.
    t.pages.doors.set('tab1', { run: () => Promise.resolve(null) });
    t.pages.documents.set('tab1', { ...document, pictures: [1, 2] });
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1')).toEqual(
      state({ phase: 'done', from: 'ja', done: 1, total: 1, lines: 4 }),
    );
    expect(t.pages.log.slice(-3)).toEqual(['pictures t1', 'pixels t1 2', 'overlay t1 2']);
  });

  it('does nothing without a reader or a pair for the language, or for a tab without a page', async () => {
    const t = setup();
    t.pages.show('tab1');
    t.pictures.translate('tab1', 'de');
    t.pictures.translate('tab1', 'fr');
    t.pictures.translate('tab2', 'ja');
    await t.drain();
    expect(t.pages.log).toEqual([]);
    expect(t.changes).toEqual([]);
    expect(t.state('tab1')).toEqual(NO_PICTURES);
  });

  it('does nothing for a language whose reader is here but which has no pair: nothing is fetched', async () => {
    const t = setup();
    t.readers.store.set([...t.readers.store.get(), { from: 'ko', sizeBytes: 1, files: READY }]);
    t.pages.show('tab1');
    t.pictures.translate('tab1', 'ko');
    await t.drain();
    expect(t.state('tab1')).toEqual(NO_PICTURES);
    expect(t.changes).toEqual([]);
    expect(t.pages.log).toEqual([]);
    expect([...t.readers.calls, ...t.packs.calls]).toEqual([]);
  });

  it('does nothing while working or fetching', async () => {
    const t = setup();
    t.pages.show('tab1', [1]);
    const reading = held<void>();
    t.pages.holds.pixels = reading.promise;
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    t.pictures.translate('tab1', 'ja');
    reading.release();
    await t.drain();
    expect(t.pages.log).toEqual(['pictures t1', 'pixels t1 1', 'overlay t1 1']);
    expect(t.state('tab1').phase).toBe('done');

    const u = setup({ readers: [ABSENT] });
    u.pages.show('tab1');
    u.pictures.translate('tab1', 'ja');
    u.pictures.translate('tab1', 'ja');
    expect(u.readers.calls).toEqual(['download ja']);
    expect(u.state('tab1').phase).toBe('fetching');
  });

  it('runs again from done; the lines add up over the runs of one document', async () => {
    const t = setup();
    const document = t.pages.show('tab1', [1, 2, 3], { more: true });
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1')).toEqual(
      state({ phase: 'done', from: 'ja', done: 3, total: 3, lines: 6, more: true }),
    );
    // The page has more pictures now: the next run reads those without an overlay.
    t.pages.documents.set('tab1', { ...document, pictures: [1, 2, 3, 4], more: false });
    const seen: number[] = [];
    t.pictures.onChange((tabId) => seen.push(t.state(tabId).lines));
    t.pictures.translate('tab1', 'ja');
    expect(t.state('tab1')).toEqual(state({ phase: 'working', from: 'ja', lines: 6 }));
    await t.drain();
    // Told as they grow: the earlier runs' lines, and this run's on top.
    expect(seen).toEqual([6, 6, 8, 8]);
    expect(t.state('tab1')).toEqual(
      state({ phase: 'done', from: 'ja', done: 1, total: 1, lines: 8 }),
    );
    expect(t.reader.reads).toEqual(['ja 1', 'ja 2', 'ja 3', 'ja 4']);
  });

  it('fetches again, without a referrer, a picture the page may not read', async () => {
    const t = setup();
    t.pages.show('tab1', [1]);
    t.pages.script.pixels = () => Promise.resolve({ ok: false, why: 'tainted' });
    const listed = t.pages.script.pictures;
    t.pages.script.pictures = async (door, token) => {
      const list = await listed(door, token);
      return (
        list && {
          ...list,
          pictures: list.pictures.map((one) => ({ ...one, url: 'https://cdn.example/1.png' })),
        }
      );
    };
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.fetches).toEqual([{ url: 'https://cdn.example/1.png', referrer: null }]);
    expect(t.state('tab1')).toEqual(
      state({ phase: 'done', from: 'ja', done: 1, total: 1, skipped: 1 }),
    );
  });
});

describe('files that are not here', () => {
  it('are fetched one after the other, the language’s first, and the pictures read once both are ready', async () => {
    const t = setup({ readers: [ABSENT], pair: ABSENT });
    t.pages.show('tab1');
    t.pictures.translate('tab1', 'ja');
    expect(t.state('tab1')).toEqual(state({ phase: 'fetching', from: 'ja', part: 'language' }));
    expect(t.packs.calls).toEqual(['download ja']);
    expect(t.readers.calls).toEqual([]);
    t.packs.set('ja', READY);
    expect(t.state('tab1')).toEqual(state({ phase: 'fetching', from: 'ja', part: 'reader' }));
    expect(t.readers.calls).toEqual(['download ja']);
    t.readers.set('ja', READY);
    expect(t.state('tab1').phase).toBe('working');
    await t.drain();
    expect(t.state('tab1')).toEqual(
      state({ phase: 'done', from: 'ja', done: 2, total: 2, lines: 4 }),
    );
    expect(t.packs.calls).toEqual(['download ja']);
  });

  it('of the language that fails is failed with files at once: the reader is never asked for', () => {
    const t = setup({ readers: [ABSENT], pair: ABSENT });
    t.pages.show('tab1');
    t.pictures.translate('tab1', 'ja');
    t.packs.set('ja', FAILED);
    expect(t.state('tab1')).toEqual(
      state({ phase: 'failed', from: 'ja', problem: 'files', part: 'language' }),
    );
    expect(t.readers.calls).toEqual([]);
    // Try again asks for the language again, and only for it.
    t.pictures.translate('tab1', 'ja');
    expect(t.packs.calls).toEqual(['download ja', 'download ja']);
    expect(t.readers.calls).toEqual([]);
  });

  it('cancelled, the language’s or the reader’s, end the wait: nothing more is asked for', async () => {
    const t = setup({ readers: [ABSENT], pair: ABSENT });
    t.pages.show('tab1');
    t.pictures.translate('tab1', 'ja');
    t.packs.set('ja', ABSENT);
    expect(t.state('tab1')).toEqual(NO_PICTURES);
    expect(t.readers.calls).toEqual([]);
    t.packs.set('ja', READY);
    await t.drain();
    expect(t.readers.calls).toEqual([]);
    expect(t.pages.log).toEqual([]);

    t.pictures.translate('tab1', 'ja');
    expect(t.readers.calls).toEqual(['download ja']);
    t.readers.set('ja', ABSENT);
    expect(t.state('tab1')).toEqual(NO_PICTURES);
    t.readers.set('ja', READY);
    await t.drain();
    expect(t.pages.log).toEqual([]);
  });

  it('cancelled go back to rest, never to an earlier failure', () => {
    const t = setup({ readers: [ABSENT] });
    t.pages.show('tab1');
    t.pictures.translate('tab1', 'ja');
    t.readers.set('ja', FAILED);
    expect(t.state('tab1').phase).toBe('failed');
    t.pictures.translate('tab1', 'ja');
    expect(t.state('tab1').phase).toBe('fetching');
    t.readers.set('ja', ABSENT);
    expect(t.state('tab1')).toEqual(NO_PICTURES);
  });

  it('started in Settings are waited for, not asked for again', async () => {
    const t = setup({ readers: [ABSENT], pair: DOWNLOADING });
    t.pages.show('tab1');
    t.pictures.translate('tab1', 'ja');
    expect(t.packs.calls).toEqual([]);
    expect(t.readers.calls).toEqual([]);
    t.readers.set('ja', DOWNLOADING);
    t.packs.set('ja', READY);
    expect(t.readers.calls).toEqual([]);
    expect(t.state('tab1').phase).toBe('fetching');
    t.readers.set('ja', READY);
    await t.drain();
    expect(t.state('tab1').phase).toBe('done');
  });

  it('are fetched only where missing, and not twice: a download under way is waited for', async () => {
    const t = setup({ readers: [DOWNLOADING], pair: ABSENT });
    t.pages.show('tab1');
    t.pages.show('tab2');
    t.pictures.translate('tab1', 'ja');
    t.pictures.translate('tab2', 'ja');
    expect(t.readers.calls).toEqual([]);
    expect(t.packs.calls).toEqual(['download ja']);
    t.readers.set('ja', READY);
    t.packs.set('ja', READY);
    await t.drain();
    expect(t.state('tab1').phase).toBe('done');
    expect(t.state('tab2').phase).toBe('done');
  });

  it('are fetched in no private tab, and nowhere that keeps nothing: failed with files', async () => {
    const t = setup({ readers: [ABSENT] });
    t.pages.show('tab1', [1], { private: true });
    t.pictures.translate('tab1', 'ja');
    expect(t.state('tab1')).toEqual(
      state({ phase: 'failed', from: 'ja', problem: 'files', part: 'reader' }),
    );
    const u = setup({ pair: ABSENT, writable: false });
    u.pages.show('tab1');
    u.pictures.translate('tab1', 'ja');
    expect(u.state('tab1')).toEqual(
      state({ phase: 'failed', from: 'ja', problem: 'files', part: 'language' }),
    );
    expect([...t.readers.calls, ...t.packs.calls, ...u.readers.calls, ...u.packs.calls]).toEqual(
      [],
    );
  });

  it('are fetched from neither store when the one that is missing a file keeps nothing: failed with files', () => {
    const t = setup({ readers: [ABSENT], readersWritable: false });
    t.pages.show('tab1');
    t.pictures.translate('tab1', 'ja');
    expect(t.state('tab1')).toEqual(
      state({ phase: 'failed', from: 'ja', problem: 'files', part: 'reader' }),
    );
    const u = setup({ pair: ABSENT, writable: false, readersWritable: true });
    u.pages.show('tab1');
    u.pictures.translate('tab1', 'ja');
    expect(u.state('tab1')).toEqual(
      state({ phase: 'failed', from: 'ja', problem: 'files', part: 'language' }),
    );
    expect([...t.readers.calls, ...t.packs.calls, ...u.readers.calls, ...u.packs.calls]).toEqual(
      [],
    );
  });

  it('in a private tab are used when they are here', async () => {
    const t = setup();
    t.pages.show('tab1', [1], { private: true });
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1').phase).toBe('done');
  });

  it('cancelled send the tab back to done with its counts while its boxes are there, else to none', async () => {
    const t = setup();
    t.pages.show('tab1', [1]);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    const done = t.state('tab1');
    expect(done.phase).toBe('done');
    t.readers.set('ja', ABSENT);
    t.pictures.translate('tab1', 'ja');
    expect(t.state('tab1')).toEqual(
      state({ phase: 'fetching', from: 'ja', lines: 2, part: 'reader' }),
    );
    t.readers.set('ja', ABSENT);
    expect(t.state('tab1')).toEqual(done);

    const u = setup({ pair: ABSENT });
    u.pages.show('tab1');
    u.pictures.translate('tab1', 'ja');
    u.packs.set('ja', ABSENT);
    expect(u.state('tab1')).toEqual(NO_PICTURES);
    u.packs.set('ja', READY);
    await u.drain();
    expect(u.state('tab1')).toEqual(NO_PICTURES);
    expect(u.pages.log).toEqual([]);
  });

  it('failed send the tab to failed with files, and Try again fetches anew', async () => {
    const t = setup({ readers: [ABSENT] });
    t.pages.show('tab1');
    t.pictures.translate('tab1', 'ja');
    t.readers.set('ja', FAILED);
    expect(t.state('tab1')).toEqual(
      state({ phase: 'failed', from: 'ja', problem: 'files', part: 'reader' }),
    );
    t.pictures.translate('tab1', 'ja');
    expect(t.readers.calls).toEqual(['download ja', 'download ja']);
    expect(t.state('tab1')).toEqual(state({ phase: 'fetching', from: 'ja', part: 'reader' }));
  });

  it('whose download does not start are failed with files', () => {
    const t = setup({ pair: ABSENT });
    t.packs.starting(false);
    t.pages.show('tab1');
    t.pictures.translate('tab1', 'ja');
    expect(t.state('tab1')).toEqual(
      state({ phase: 'failed', from: 'ja', problem: 'files', part: 'language' }),
    );
    const u = setup({ readers: [ABSENT] });
    u.readers.starting(false);
    u.pages.show('tab1');
    u.pictures.translate('tab1', 'ja');
    expect(u.state('tab1')).toEqual(
      state({ phase: 'failed', from: 'ja', problem: 'files', part: 'reader' }),
    );
  });

  it('name their part: the language’s while it is fetched, then the reader’s, each change told', async () => {
    const t = setup({ readers: [ABSENT], pair: ABSENT });
    t.pages.show('tab1');
    t.pictures.translate('tab1', 'ja');
    const told = t.changes.length;
    expect(t.state('tab1').part).toBe('language');
    t.packs.set('ja', { kind: 'downloading', receivedBytes: 1_000 });
    // Progress of the same part changes nothing of the tab's.
    expect(t.changes.length).toBe(told);
    t.packs.set('ja', READY);
    expect(t.state('tab1').part).toBe('reader');
    expect(t.changes.length).toBe(told + 1);
    t.readers.set('ja', READY);
    expect(t.state('tab1')).toEqual(state({ phase: 'working', from: 'ja' }));
    await t.drain();
    expect(t.state('tab1').part).toBeNull();
  });

  it('name the reader alone when only its files are missing, and the language alone when only its are', () => {
    const t = setup({ readers: [ABSENT] });
    t.pages.show('tab1');
    t.pictures.translate('tab1', 'ja');
    expect(t.state('tab1')).toEqual(state({ phase: 'fetching', from: 'ja', part: 'reader' }));
    expect(t.packs.calls).toEqual([]);
    const u = setup({ pair: ABSENT });
    u.pages.show('tab1');
    u.pictures.translate('tab1', 'ja');
    expect(u.state('tab1')).toEqual(state({ phase: 'fetching', from: 'ja', part: 'language' }));
    expect(u.readers.calls).toEqual([]);
  });

  it('that fail name the part that failed: the reader’s after the language arrived, whatever the reason', () => {
    for (const reason of ['network', 'refused', 'gone', 'mismatch', 'space', 'disk'] as const) {
      const t = setup({ readers: [ABSENT], pair: ABSENT });
      t.pages.show('tab1');
      t.pictures.translate('tab1', 'ja');
      t.packs.set('ja', READY);
      t.readers.set('ja', { kind: 'failed', reason });
      expect(t.state('tab1'), reason).toEqual(
        state({ phase: 'failed', from: 'ja', problem: 'files', part: 'reader' }),
      );
      const u = setup({ readers: [ABSENT], pair: ABSENT });
      u.pages.show('tab1');
      u.pictures.translate('tab1', 'ja');
      u.packs.set('ja', { kind: 'failed', reason });
      expect(u.state('tab1'), reason).toEqual(
        state({ phase: 'failed', from: 'ja', problem: 'files', part: 'language' }),
      );
      expect(u.readers.calls).toEqual([]);
    }
  });

  it('in a private tab name the first part missing: the language’s when both are', () => {
    const t = setup({ readers: [ABSENT], pair: ABSENT });
    t.pages.show('tab1', [1], { private: true });
    t.pictures.translate('tab1', 'ja');
    expect(t.state('tab1')).toEqual(
      state({ phase: 'failed', from: 'ja', problem: 'files', part: 'language' }),
    );
    const u = setup({ pair: ABSENT });
    u.pages.show('tab1', [1], { private: true });
    u.pictures.translate('tab1', 'ja');
    expect(u.state('tab1')).toEqual(
      state({ phase: 'failed', from: 'ja', problem: 'files', part: 'language' }),
    );
    expect([...t.readers.calls, ...t.packs.calls, ...u.readers.calls, ...u.packs.calls]).toEqual(
      [],
    );
  });

  it('started in Settings are named while they are waited for', () => {
    const t = setup({ readers: [DOWNLOADING], pair: READY });
    t.pages.show('tab1');
    t.pictures.translate('tab1', 'ja');
    expect(t.state('tab1')).toEqual(state({ phase: 'fetching', from: 'ja', part: 'reader' }));
    expect(t.readers.calls).toEqual([]);
  });
});

describe('failures', () => {
  it('of the reader are failed with reader, and with site the second time for one site', async () => {
    const t = setup();
    t.reader.answers.set(1, () => ({ ok: false, why: 'reader' }));
    t.pages.show('tab1', [1]);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1')).toEqual(state({ phase: 'failed', from: 'ja', problem: 'reader' }));
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1')).toEqual(state({ phase: 'failed', from: 'ja', problem: 'site' }));
    // Nothing more is read on that site, in any of its tabs.
    t.pictures.translate('tab1', 'ja');
    t.pages.show('tab2', [2], { url: 'https://manga.example/chapter/2' });
    t.pictures.translate('tab2', 'ja');
    await t.drain();
    expect(t.state('tab2')).toEqual(state({ phase: 'failed', from: 'ja', problem: 'site' }));
    expect(t.reader.reads).toEqual(['ja 1', 'ja 1']);
    // Another site is read.
    t.pages.show('tab3', [3], { url: 'https://other.example/' });
    t.pictures.translate('tab3', 'ja');
    await t.drain();
    expect(t.state('tab3').phase).toBe('done');
  });

  it('of the reader in another tab of the site turn failed with reader into failed with site at the next press, told', async () => {
    const t = setup();
    t.reader.answers.set(1, () => ({ ok: false, why: 'reader' }));
    t.pages.show('tab1', [1]);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1')).toEqual(state({ phase: 'failed', from: 'ja', problem: 'reader' }));
    // Another tab of the site uses up the second failure.
    t.pages.show('tab2', [1], { url: 'https://manga.example/chapter/2' });
    t.pictures.translate('tab2', 'ja');
    await t.drain();
    expect(t.state('tab2')).toEqual(state({ phase: 'failed', from: 'ja', problem: 'site' }));
    t.changes.length = 0;
    t.pictures.translate('tab1', 'ja');
    expect(t.state('tab1')).toEqual(state({ phase: 'failed', from: 'ja', problem: 'site' }));
    expect(t.changes).toEqual(['tab1']);
    expect(t.reader.reads).toEqual(['ja 1', 'ja 1']);
  });

  it('of the run itself, which rejects, are failed with reader: the tab is never left working', async () => {
    const t = setup();
    t.pages.show('tab1', [1]);
    let thrown = false;
    // A listener that throws while the run tells its counts makes the run reject.
    t.pictures.onChange((tabId) => {
      const now = t.state(tabId);
      if (!thrown && now.phase === 'working' && now.total > 0) {
        thrown = true;
        throw new Error('a listener that throws');
      }
    });
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(thrown).toBe(true);
    expect(t.state('tab1')).toEqual(state({ phase: 'failed', from: 'ja', problem: 'reader' }));
    expect(t.reader.reads).toEqual([]);
  });

  it('of the page and the files are failed with those, and counted for no site', async () => {
    const t = setup();
    t.pages.show('tab1', [1]);
    t.engine.answerWith(() => ({ ok: false, why: 'files' }));
    for (let round = 0; round < 2; round += 1) {
      t.pictures.translate('tab1', 'ja');
      await t.drain();
      expect(t.state('tab1')).toEqual(state({ phase: 'failed', from: 'ja', problem: 'files' }));
    }
    t.pages.script.pictures = () => Promise.resolve(null);
    for (let round = 0; round < 2; round += 1) {
      t.pictures.translate('tab1', 'ja');
      await t.drain();
      expect(t.state('tab1')).toEqual(state({ phase: 'failed', from: 'ja', problem: 'page' }));
    }
    expect(t.text.translation.sites.blocked('https://manga.example/')).toBe(false);
  });

  it('take every box of the document away, after the calls that went before', async () => {
    const t = setup();
    const document = t.pages.show('tab1', [1, 2]);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(document.overlays.size).toBe(2);
    t.pages.documents.set('tab1', { ...document, pictures: [1, 2, 3] });
    t.reader.answers.set(3, () => ({ ok: false, why: 'reader' }));
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1')).toEqual(state({ phase: 'failed', from: 'ja', problem: 'reader' }));
    expect(document.overlays.size).toBe(0);
    expect(t.pages.log.at(-1)).toBe('clear t1');
    // So Try again reads every picture again.
    t.reader.answers.delete(3);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1')).toEqual(
      state({ phase: 'done', from: 'ja', done: 3, total: 3, lines: 6 }),
    );
    expect(t.reader.reads).toEqual(['ja 1', 'ja 2', 'ja 3', 'ja 1', 'ja 2', 'ja 3']);
  });
});

describe('the engine’s stops, one count with page translation’s', () => {
  const SITE = 'https://manga.example/';

  it('a run that ends with engine counts one: failed with engine, and with site the second time', async () => {
    const t = setup();
    t.pages.show('tab1', [1]);
    t.engine.answerWith(() => ({ ok: false, why: 'engine' }));
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1')).toEqual(state({ phase: 'failed', from: 'ja', problem: 'engine' }));
    expect(t.text.translation.sites.blocked(SITE)).toBe(false);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1')).toEqual(state({ phase: 'failed', from: 'ja', problem: 'site' }));
    expect(t.text.translation.sites.blocked(SITE)).toBe(true);
    // Another site is read.
    t.engine.answerWith((texts) => ({ ok: true, texts }));
    t.pages.show('tab2', [2], { url: 'https://other.example/' });
    t.pictures.translate('tab2', 'ja');
    await t.drain();
    expect(t.state('tab2').phase).toBe('done');
  });

  it('a stop counted by page translation and one by a pictures run make two', async () => {
    const t = setup();
    t.text.translation.sites.stopped('https://manga.example/chapter/9');
    t.pages.show('tab1', [1]);
    t.engine.answerWith(() => ({ ok: false, why: 'engine' }));
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1')).toEqual(state({ phase: 'failed', from: 'ja', problem: 'site' }));
  });

  it('a site the engine stopped for twice gives failed with site at the press: nothing goes to the reader or the engine', async () => {
    const t = setup();
    t.text.translation.sites.stopped(SITE);
    t.text.translation.sites.stopped(SITE);
    t.pages.show('tab1', [1]);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1')).toEqual(state({ phase: 'failed', from: 'ja', problem: 'site' }));
    expect(t.pages.log).toEqual([]);
    expect(t.reader.reads).toEqual([]);
    expect(t.engine.calls).toEqual([]);
    // Nor are its files fetched.
    const u = setup({ readers: [ABSENT] });
    u.text.translation.sites.stopped(SITE);
    u.text.translation.sites.stopped(SITE);
    u.pages.show('tab1', [1]);
    u.pictures.translate('tab1', 'ja');
    expect(u.state('tab1')).toEqual(state({ phase: 'failed', from: 'ja', problem: 'site' }));
    expect(u.readers.calls).toEqual([]);
  });

  it('a stop by the person counts nothing, whatever the engine answers after it', async () => {
    const t = setup();
    t.pages.show('tab1', [1]);
    for (let round = 0; round < 2; round += 1) {
      const answering = held<EngineAnswer>();
      t.engine.answerWith(() => answering.promise);
      t.pictures.translate('tab1', 'ja');
      await t.drain();
      expect(t.engine.calls).toHaveLength(round + 1);
      t.pictures.showOriginal('tab1');
      answering.release({ ok: false, why: 'engine' });
      await t.drain();
      expect(t.state('tab1')).toEqual(NO_PICTURES);
    }
    expect(t.text.translation.sites.blocked(SITE)).toBe(false);
  });

  it('two stops counted through pictures refuse a text translation on that site', async () => {
    const t = setup();
    t.pages.show('tab1', [1]);
    t.engine.answerWith(() => ({ ok: false, why: 'engine' }));
    for (let round = 0; round < 2; round += 1) {
      t.pictures.translate('tab1', 'ja');
      await t.drain();
    }
    const facts: TabFacts = {
      id: 'tab9',
      url: 'https://manga.example/about',
      private: false,
      webContentsId: 9,
    };
    t.text.translation.pageReady(facts, { run: () => Promise.resolve(null) });
    await t.drain();
    t.text.translation.translate('tab9', 'de');
    await t.drain();
    expect(t.text.translation.stateOf('tab9')).toMatchObject({ phase: 'failed', problem: 'site' });
    expect(t.text.calls).toEqual([]);
    // On another site, the text is translated.
    t.text.translation.pageReady(
      { ...facts, id: 'tab8', url: 'https://other.example/' },
      { run: () => Promise.resolve(null) },
    );
    await t.drain();
    t.text.translation.translate('tab8', 'de');
    await t.drain();
    expect(t.text.calls).toEqual(['collect']);
  });
});

describe('show original', () => {
  it('stops the run before a call of it that waits its turn is sent, and takes the boxes away', async () => {
    const t = setup();
    const document = t.pages.show('tab1', [1, 2]);
    const overlaying = held<void>();
    t.pages.holds.overlay = overlaying.promise;
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.pages.log).toEqual(['pictures t1', 'pixels t1 1', 'overlay t1 1']);
    t.pictures.showOriginal('tab1');
    expect(t.state('tab1')).toEqual(NO_PICTURES);
    overlaying.release();
    await t.drain();
    // The clear comes after the overlay under way, and nothing of the run is sent after.
    expect(t.pages.log).toEqual(['pictures t1', 'pixels t1 1', 'overlay t1 1', 'clear t1']);
    expect(document.overlays.size).toBe(0);
    expect(t.reader.reads).toEqual(['ja 1']);
    expect(t.state('tab1')).toEqual(NO_PICTURES);
  });

  it('after a run takes its boxes away, and the next run counts its lines from nothing', async () => {
    const t = setup();
    const document = t.pages.show('tab1', [1]);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    t.pictures.showOriginal('tab1');
    await t.drain();
    expect(document.overlays.size).toBe(0);
    expect(t.state('tab1')).toEqual(NO_PICTURES);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1')).toEqual(
      state({ phase: 'done', from: 'ja', done: 1, total: 1, lines: 2 }),
    );
  });

  it('takes the boxes away wherever a run began, also when no line was counted', async () => {
    const t = setup();
    t.pages.show('tab1', [1]);
    // The page says the overlay was not shown: no line is counted, but a run has begun.
    t.pages.script.overlay = () => Promise.resolve(false);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1')).toEqual(
      state({ phase: 'done', from: 'ja', done: 1, total: 1, skipped: 1 }),
    );
    t.pictures.showOriginal('tab1');
    await t.drain();
    expect(t.pages.log.filter((line) => line.startsWith('clear'))).toEqual(['clear t1']);
    // Once taken away, they are not asked for again.
    t.pictures.showOriginal('tab1');
    await t.drain();
    expect(t.pages.log.filter((line) => line.startsWith('clear'))).toEqual(['clear t1']);
  });

  it('after an overlay that answered nothing in time, is offered: its lines count, and clear is sent', async () => {
    const t = setup();
    t.pages.show('tab1', [1]);
    t.pages.script.overlay = () => Promise.resolve(null);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1')).toEqual(
      state({ phase: 'done', from: 'ja', done: 1, total: 1, lines: 2 }),
    );
    t.pictures.showOriginal('tab1');
    await t.drain();
    expect(t.pages.log.at(-1)).toBe('clear t1');
  });

  it('leaves a site that stays off as it is: failed with site', async () => {
    const t = setup();
    t.text.translation.sites.stopped('https://manga.example/');
    t.text.translation.sites.stopped('https://manga.example/');
    t.pages.show('tab1');
    t.pictures.translate('tab1', 'ja');
    t.changes.length = 0;
    t.pictures.showOriginal('tab1');
    await t.drain();
    expect(t.state('tab1')).toEqual(state({ phase: 'failed', from: 'ja', problem: 'site' }));
    expect(t.changes).toEqual([]);
    expect(t.pages.log).toEqual([]);
  });

  it('sends nothing for a tab it does not know, nor where there is no box', async () => {
    const t = setup({ readers: [ABSENT] });
    t.pages.show('tab1');
    t.pictures.showOriginal('tab1');
    t.pictures.translate('tab1', 'ja');
    t.pictures.showOriginal('tab1');
    expect(t.state('tab1')).toEqual(NO_PICTURES);
    // The tab no longer waits for the download.
    t.readers.set('ja', READY);
    await t.drain();
    expect(t.pages.log).toEqual([]);
    expect(t.state('tab1')).toEqual(NO_PICTURES);
  });
});

describe('a page that is gone', () => {
  it('in mid-run stops it, and is forgotten', async () => {
    const t = setup();
    t.pages.show('tab1', [1, 2]);
    const reading = held<ReadAnswer>();
    t.reader.answers.set(1, () => reading.promise);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    t.changes.length = 0;
    t.pictures.pageGone('tab1');
    expect(t.changes).toEqual(['tab1']);
    expect(t.state('tab1')).toEqual(NO_PICTURES);
    reading.release({ ok: true, width: 1, height: 1, lines: [line('猫')] });
    await t.drain();
    expect(t.engine.calls).toEqual([]);
    expect(t.pages.log).toEqual(['pictures t1', 'pixels t1 1']);
    expect(t.changes).toEqual(['tab1']);
  });

  it('whose state was nothing tells nobody', () => {
    const t = setup();
    t.pictures.pageGone('tab1');
    expect(t.changes).toEqual([]);
  });

  it('that the service was not told of is known by its token: the next document starts afresh', async () => {
    const t = setup();
    t.pages.show('tab1', [1]);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1').lines).toBe(2);
    t.pages.show('tab1', [1]);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1')).toEqual(
      state({ phase: 'done', from: 'ja', done: 1, total: 1, lines: 2 }),
    );
    expect(t.pages.log.at(-1)).toBe('overlay t2 1');
  });
});

describe('the readers', () => {
  it('are the store’s, and download, cancel and remove go to it', () => {
    const t = setup();
    expect(t.pictures.readers.get()).toEqual(t.readers.store.get());
    const seen: unknown[] = [];
    t.pictures.readers.subscribe((value) => seen.push(value));
    t.readers.set('ja', DOWNLOADING);
    expect(seen).toHaveLength(1);
    t.pictures.download('ja');
    t.pictures.cancel('ja');
    t.pictures.remove('ja');
    t.pictures.download('fr');
    expect(t.readers.calls).toEqual(['download ja', 'cancel ja', 'remove ja']);
    expect(t.pictures.writable).toBe(true);
  });

  it('change nothing where nothing is kept on disk', () => {
    const t = setup({ writable: false });
    t.pictures.download('ja');
    t.pictures.cancel('ja');
    t.pictures.remove('ja');
    expect(t.pictures.writable).toBe(false);
    expect(t.readers.calls).toEqual([]);
  });
});

describe('the service', () => {
  it('knows nothing of a tab it was not told of', () => {
    expect(setup().state('tab9')).toEqual(NO_PICTURES);
  });

  it('closed starts nothing at a press: no state, no run, no download', async () => {
    const t = setup();
    t.pages.show('tab1', [1]);
    t.pictures.close();
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    expect(t.state('tab1')).toEqual(NO_PICTURES);
    expect(t.changes).toEqual([]);
    expect(t.pages.log).toEqual([]);
    const u = setup({ readers: [ABSENT], pair: ABSENT });
    u.pages.show('tab1');
    u.pictures.close();
    u.pictures.translate('tab1', 'ja');
    await u.drain();
    expect(u.state('tab1')).toEqual(NO_PICTURES);
    expect(u.changes).toEqual([]);
    expect([...u.readers.calls, ...u.packs.calls]).toEqual([]);
  });

  it('closed stops every run and closes the reader and the readers, not the packs nor the engine', async () => {
    const t = setup();
    t.pages.show('tab1', [1, 2]);
    const reading = held<ReadAnswer>();
    t.reader.answers.set(1, () => reading.promise);
    t.pictures.translate('tab1', 'ja');
    await t.drain();
    t.pictures.close();
    expect(t.reader.closed()).toBe(true);
    expect(t.readers.closed()).toBe(true);
    expect(t.packs.closed()).toBe(false);
    reading.release({ ok: true, width: 1, height: 1, lines: [line('猫')] });
    await t.drain();
    expect(t.engine.calls).toEqual([]);
    t.pictures.translate('tab1', 'ja');
    t.pictures.download('ja');
    await t.drain();
    expect(t.pages.log).toEqual(['pictures t1', 'pixels t1 1']);
    expect(t.readers.calls).toEqual([]);
  });
});
