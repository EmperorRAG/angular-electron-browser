import { describe, expect, it } from 'vitest';

import { MAX_BATCH_TEXTS, MAX_TEXT_LENGTH } from '../../../engines/engine-protocol';
import type { ReadLine } from '../../../engines/reader-protocol';
import {
  type Picture,
  PICTURE_LIMITS,
  type PictureList,
  type Shown,
} from '../../../page-script/picture-shapes';
import type { Timers } from '../../ipc/throttle';
import { PAGE_RETRY_MS, PAGE_TRIES } from '../tab-job';
import type { EngineAnswer } from '../types';
import { cutText, runPictureJob, shownLines } from './picture-job';
import type {
  Fetched,
  PictureBytes,
  PictureCounts,
  PictureJobEnd,
  PixelsRead,
  ReadAnswer,
} from './types';

// ---------------------------------------------------------------------------------------------------------
// Fakes for every part a run is given.

/** Timers that run when they are told to, and say how long each was set for. */
function fakeTimers() {
  let handles = 0;
  const waiting = new Map<number, () => void>();
  const delays: number[] = [];
  const timers: Timers = {
    now: () => 0,
    setTimeout: (run, ms) => {
      handles += 1;
      delays.push(ms);
      waiting.set(handles, run);
      return handles;
    },
    clearTimeout: (handle) => {
      waiting.delete(handle as number);
    },
  };
  return {
    timers,
    delays,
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

/** A picture's bytes: what the fakes know it by is its last byte. */
const pngOf = (mark: number): Uint8Array => new Uint8Array([137, 80, 78, 71, mark]);
const markOf = (bytes: Uint8Array): number => bytes[bytes.length - 1] ?? -1;

const picture = (id: number, url: string | null = null): Picture => ({
  id,
  kind: url === null ? 'canvas' : 'img',
  url,
  width: 800,
  height: 600,
});
const listOf = (pictures: readonly Picture[], more = false): PictureList => ({ pictures, more });
const line = (text: string, y = 10): ReadLine => ({ x: 20, y, w: 100, h: 30, text });

const WORDS: Readonly<Record<string, string>> = {
  こんにちは: 'hello',
  世界: 'world',
  猫: 'cat',
};

interface Options {
  /** What each `pictures` call answers, in order; the last one again past the end. */
  readonly lists?: readonly (PictureList | null)[];
  /** What `pixels` answers for each id; a missing one is the picture's own PNG, marked by its id. */
  readonly pixels?: ReadonlyMap<number, PixelsRead | null>;
  /** What the reader answers for each mark; a missing one reads two lines. */
  readonly reads?: ReadonlyMap<number, ReadAnswer | (() => Promise<ReadAnswer>)>;
  /** What the fetch answers for each address; a missing one is refused. */
  readonly fetched?: ReadonlyMap<string, Fetched>;
  readonly engine?: (texts: readonly string[]) => EngineAnswer | Promise<EngineAnswer>;
  readonly overlay?: (shown: Shown) => boolean | null;
  readonly referrer?: string | null;
}

function setup(options: Options = {}) {
  const clock = fakeTimers();
  const controller = new AbortController();
  const log: string[] = [];
  const shown: Shown[] = [];
  const engineCalls: (readonly string[])[] = [];
  const fetches: { readonly url: string; readonly referrer: string | null }[] = [];
  /** The signal each fetch and each engine call was given, in order. */
  const fetchSignals: AbortSignal[] = [];
  const engineSignals: AbortSignal[] = [];
  const progress: PictureCounts[] = [];
  const lists = [...(options.lists ?? [listOf([picture(1), picture(2)])])];

  const deps = {
    page: {
      pictures: async (): Promise<PictureList | null> => {
        log.push('pictures');
        await Promise.resolve();
        return (lists.length > 1 ? lists.shift() : lists[0]) ?? null;
      },
      pixels: async (id: number): Promise<PixelsRead | null> => {
        log.push(`pixels ${id}`);
        await Promise.resolve();
        const answer = options.pixels?.get(id);
        return answer === undefined
          ? { ok: true, width: 800, height: 600, bytes: pngOf(id) }
          : answer;
      },
      overlay: async (one: Shown): Promise<boolean | null> => {
        log.push(`overlay ${one.id}`);
        await Promise.resolve();
        shown.push(one);
        return options.overlay ? options.overlay(one) : true;
      },
    },
    from: 'ja',
    to: 'en',
    referrer: options.referrer ?? null,
    fetch: async (url: string, referrer: string | null, signal: AbortSignal): Promise<Fetched> => {
      log.push(`fetch ${url}`);
      fetches.push({ url, referrer });
      fetchSignals.push(signal);
      await Promise.resolve();
      return options.fetched?.get(url) ?? { ok: false, why: 'status' };
    },
    reader: {
      read: async (from: string, one: PictureBytes): Promise<ReadAnswer> => {
        log.push(`read ${from} ${one.mime} ${markOf(one.bytes)}`);
        await Promise.resolve();
        const answer = options.reads?.get(markOf(one.bytes)) ?? {
          ok: true,
          width: 400,
          height: 300,
          lines: [line('こんにちは'), line('世界', 50)],
        };
        return typeof answer === 'function' ? answer() : answer;
      },
      close: () => undefined,
    },
    engine: {
      translate: async (
        from: string,
        to: string,
        texts: readonly string[],
        html: boolean,
        signal: AbortSignal,
      ): Promise<EngineAnswer> => {
        log.push(`translate ${from} ${to} ${html} ${texts.length}`);
        engineCalls.push(texts);
        engineSignals.push(signal);
        await Promise.resolve();
        return options.engine
          ? options.engine(texts)
          : { ok: true, texts: texts.map((text) => WORDS[text] ?? text) };
      },
    },
    timers: clock.timers,
    signal: controller.signal,
    progress: (counts: PictureCounts) => {
      progress.push(counts);
    },
  };
  let end: PictureJobEnd | null = null;
  const run = async (): Promise<PictureJobEnd | null> => {
    void runPictureJob(deps).then((value) => {
      end = value;
    });
    for (let i = 0; i < 10; i += 1) {
      await settle();
      clock.fire();
    }
    await settle();
    return end;
  };
  return {
    deps,
    run,
    log,
    shown,
    engineCalls,
    engineSignals,
    fetches,
    fetchSignals,
    progress,
    clock,
    controller,
  };
}

const counts = (fields: Partial<PictureCounts>): PictureCounts => ({
  done: 0,
  total: 0,
  lines: 0,
  skipped: 0,
  more: false,
  ...fields,
});

// ---------------------------------------------------------------------------------------------------------

describe('a run', () => {
  it('reads each picture in order, translates its lines and shows them over it', async () => {
    const t = setup();
    expect(await t.run()).toEqual({ ok: true, counts: counts({ done: 2, total: 2, lines: 4 }) });
    expect(t.log).toEqual([
      'pictures',
      'pixels 1',
      'read ja image/png 1',
      'translate ja en false 2',
      'overlay 1',
      'pixels 2',
      'read ja image/png 2',
      'translate ja en false 2',
      'overlay 2',
    ]);
    expect(t.shown[0]).toEqual({
      id: 1,
      width: 400,
      height: 300,
      lang: 'en',
      lines: [
        { x: 20, y: 10, w: 100, h: 30, text: 'hello' },
        { x: 20, y: 50, w: 100, h: 30, text: 'world' },
      ],
    });
  });

  it('tells its counts as they grow: the pictures found first, then each picture gone through', async () => {
    const t = setup({ lists: [listOf([picture(1), picture(2)], true)] });
    await t.run();
    expect(t.progress).toEqual([
      counts({ total: 2, more: true }),
      counts({ done: 1, total: 2, lines: 2, more: true }),
      counts({ done: 2, total: 2, lines: 4, more: true }),
    ]);
  });

  it('ends at once on a page without pictures', async () => {
    const t = setup({ lists: [listOf([])] });
    expect(await t.run()).toEqual({ ok: true, counts: counts({}) });
    expect(t.log).toEqual(['pictures']);
  });
});

describe('the page', () => {
  it(`is asked for its pictures ${PAGE_TRIES} times, ${PAGE_RETRY_MS} ms apart: then the run has failed with page`, async () => {
    const t = setup({ lists: [null] });
    expect(await t.run()).toEqual({ ok: false, why: 'page', counts: counts({}) });
    expect(t.log).toEqual(Array.from({ length: PAGE_TRIES }, () => 'pictures'));
    expect(t.clock.delays).toEqual(Array.from({ length: PAGE_TRIES - 1 }, () => PAGE_RETRY_MS));
  });

  it('that answers on a later try is read', async () => {
    const t = setup({ lists: [null, null, listOf([picture(1)])] });
    expect(await t.run()).toEqual({ ok: true, counts: counts({ done: 1, total: 1, lines: 2 }) });
  });

  it('whose pixels answer nothing for three pictures running has failed with page', async () => {
    const t = setup({
      lists: [listOf([1, 2, 3, 4].map((id) => picture(id)))],
      pixels: new Map([
        [1, null],
        [2, null],
        [3, null],
      ]),
    });
    expect(await t.run()).toEqual({
      ok: false,
      why: 'page',
      counts: counts({ done: 2, total: 4, skipped: 2 }),
    });
    expect(t.log).not.toContain('pixels 4');
  });

  it('whose pixels answer nothing for a picture now and then skips those pictures and goes on', async () => {
    const t = setup({
      lists: [listOf([1, 2, 3, 4, 5].map((id) => picture(id)))],
      pixels: new Map([
        [1, null],
        [2, null],
        [4, null],
        [5, null],
      ]),
    });
    expect(await t.run()).toEqual({
      ok: true,
      counts: counts({ done: 5, total: 5, lines: 2, skipped: 4 }),
    });
  });

  it('skips a picture that is gone, that is empty, or that it may not read and has no address', async () => {
    const t = setup({
      lists: [listOf([picture(1), picture(2), picture(3), picture(4)])],
      pixels: new Map<number, PixelsRead>([
        [1, { ok: false, why: 'gone' }],
        [2, { ok: false, why: 'empty' }],
        [3, { ok: false, why: 'tainted' }],
      ]),
    });
    expect(await t.run()).toEqual({
      ok: true,
      counts: counts({ done: 4, total: 4, lines: 2, skipped: 3 }),
    });
    expect(t.fetches).toEqual([]);
    expect(t.log.filter((entry) => entry.startsWith('read'))).toEqual(['read ja image/png 4']);
  });

  it('skips a picture with an address that is gone or empty: only one it may not read is fetched again', async () => {
    const t = setup({
      lists: [
        listOf([
          picture(1, 'https://pictures.example/gone.png'),
          picture(2, 'https://pictures.example/empty.png'),
          picture(3),
        ]),
      ],
      pixels: new Map<number, PixelsRead>([
        [1, { ok: false, why: 'gone' }],
        [2, { ok: false, why: 'empty' }],
      ]),
    });
    expect(await t.run()).toEqual({
      ok: true,
      counts: counts({ done: 3, total: 3, lines: 2, skipped: 2 }),
    });
    expect(t.fetches).toEqual([]);
    expect(t.log.filter((entry) => entry.startsWith('read'))).toEqual(['read ja image/png 3']);
  });

  it('that says an overlay was not shown has its picture skipped, and its lines are not counted', async () => {
    const t = setup({ overlay: (one) => (one.id === 1 ? false : true) });
    expect(await t.run()).toEqual({
      ok: true,
      counts: counts({ done: 2, total: 2, lines: 2, skipped: 1 }),
    });
  });

  it('that answers nothing in time to an overlay has its lines counted: the overlay may still land', async () => {
    const t = setup({ overlay: (one) => (one.id === 1 ? null : true) });
    expect(await t.run()).toEqual({
      ok: true,
      counts: counts({ done: 2, total: 2, lines: 4 }),
    });
  });
});

describe('a picture the page may not read', () => {
  it('is fetched again by its address, with the run’s referrer and signal, and read', async () => {
    const url = 'https://pictures.example/1.webp';
    const t = setup({
      lists: [listOf([picture(1, url)])],
      pixels: new Map<number, PixelsRead>([[1, { ok: false, why: 'tainted' }]]),
      fetched: new Map<string, Fetched>([
        [url, { ok: true, picture: { mime: 'image/webp', bytes: pngOf(9) } }],
      ]),
      referrer: 'https://site.example/',
    });
    expect(await t.run()).toEqual({ ok: true, counts: counts({ done: 1, total: 1, lines: 2 }) });
    expect(t.fetches).toEqual([{ url, referrer: 'https://site.example/' }]);
    expect(t.fetchSignals).toEqual([t.deps.signal]);
    expect(t.fetchSignals[0]).toBe(t.deps.signal);
    expect(t.log).toContain('read ja image/webp 9');
  });

  it('that the fetch refuses is skipped', async () => {
    const url = 'https://pictures.example/2.png';
    const t = setup({
      lists: [listOf([picture(1, url), picture(2)])],
      pixels: new Map<number, PixelsRead>([[1, { ok: false, why: 'tainted' }]]),
    });
    expect(await t.run()).toEqual({
      ok: true,
      counts: counts({ done: 2, total: 2, lines: 2, skipped: 1 }),
    });
    expect(t.fetches).toEqual([{ url, referrer: null }]);
  });
});

describe('the reader', () => {
  it('that cannot read a picture has it skipped, and the run goes on', async () => {
    const t = setup({ reads: new Map([[1, { ok: false, why: 'picture' } as const]]) });
    expect(await t.run()).toEqual({
      ok: true,
      counts: counts({ done: 2, total: 2, lines: 2, skipped: 1 }),
    });
  });

  it('that stops, or whose files are missing, ends the run with that', async () => {
    for (const why of ['reader', 'files'] as const) {
      const t = setup({ reads: new Map([[2, { ok: false, why } as const]]) });
      expect(await t.run()).toEqual({
        ok: false,
        why,
        counts: counts({ done: 1, total: 2, lines: 2 }),
      });
    }
  });

  it('that says it stopped when the run was not, or rejects, has stopped working', async () => {
    const stopped = setup({ reads: new Map([[1, { ok: false, why: 'stopped' } as const]]) });
    expect(await stopped.run()).toMatchObject({ ok: false, why: 'reader' });
    const rejects = setup({
      reads: new Map([[1, () => Promise.reject(new Error('gone'))]]),
    });
    expect(await rejects.run()).toMatchObject({ ok: false, why: 'reader' });
  });

  it('that finds no line leaves the picture as it is: nothing is translated or shown, and nothing skipped', async () => {
    const t = setup({
      reads: new Map([[1, { ok: true, width: 10, height: 10, lines: [] } as const]]),
    });
    expect(await t.run()).toEqual({ ok: true, counts: counts({ done: 2, total: 2, lines: 2 }) });
    expect(t.shown.map((one) => one.id)).toEqual([2]);
    expect(t.engineCalls).toHaveLength(1);
  });
});

describe('the engine', () => {
  const many = (count: number): readonly ReadLine[] =>
    Array.from({ length: count }, (_none, at) => line(`猫${at}`, at));

  it(`gets a picture’s lines as plain text, in batches of ${MAX_BATCH_TEXTS} at most, in their order`, async () => {
    const lines = many(PICTURE_LIMITS.lines);
    const t = setup({
      lists: [listOf([picture(1)])],
      reads: new Map([[1, { ok: true, width: 400, height: 300, lines } as const]]),
    });
    expect(await t.run()).toEqual({
      ok: true,
      counts: counts({ done: 1, total: 1, lines: lines.length }),
    });
    expect(t.engineCalls.map((texts) => texts.length)).toEqual([16, 16]);
    expect(t.engineCalls.flat()).toEqual(lines.map((one) => one.text));
    expect(t.shown[0]?.lines.map((one) => one.y)).toEqual(lines.map((one) => one.y));
  });

  it('is not sent a text too long to send, nor one of white space; their lines are not shown', async () => {
    const t = setup({
      lists: [listOf([picture(1)])],
      reads: new Map([
        [
          1,
          {
            ok: true,
            width: 400,
            height: 300,
            lines: [line('猫'), line('x'.repeat(MAX_TEXT_LENGTH + 1), 40), line('  ', 70)],
          } as const,
        ],
      ]),
    });
    expect(await t.run()).toEqual({ ok: true, counts: counts({ done: 1, total: 1, lines: 1 }) });
    expect(t.engineCalls).toEqual([['猫']]);
    expect(t.shown[0]?.lines).toEqual([{ x: 20, y: 10, w: 100, h: 30, text: 'cat' }]);
  });

  it('that fails ends the run with engine; with files when the pair’s files are missing', async () => {
    for (const [answer, why] of [
      [{ ok: false, why: 'engine' }, 'engine'],
      [{ ok: false, why: 'stopped' }, 'engine'],
      [{ ok: false, why: 'files' }, 'files'],
      [{ ok: true, texts: ['one'] }, 'engine'],
    ] as const) {
      const t = setup({ engine: () => answer });
      expect(await t.run()).toEqual({ ok: false, why, counts: counts({ total: 2 }) });
      expect(t.shown).toEqual([]);
    }
  });

  it('gets the run’s own signal with every batch, and the run’s stop reaches it', async () => {
    const t = setup();
    expect(await t.run()).toMatchObject({ ok: true });
    expect(t.engineSignals).toHaveLength(2);
    for (const signal of t.engineSignals) {
      expect(signal).toBe(t.deps.signal);
    }
    const answering = held<EngineAnswer>();
    const stopped = setup({ engine: () => answering.promise });
    const ending = runPictureJob(stopped.deps);
    await settle();
    expect(stopped.engineSignals.map((signal) => signal.aborted)).toEqual([false]);
    stopped.controller.abort();
    expect(stopped.engineSignals.map((signal) => signal.aborted)).toEqual([true]);
    expect(await ending).toMatchObject({ ok: false, why: 'stopped' });
  });

  it('whose call rejects has stopped working: the run ends with engine, and shows nothing', async () => {
    const t = setup({ engine: () => Promise.reject(new Error('gone')) });
    expect(await t.run()).toEqual({ ok: false, why: 'engine', counts: counts({ total: 2 }) });
    expect(t.shown).toEqual([]);
    expect(t.engineCalls).toHaveLength(1);
  });

  it('whose translation is empty leaves that line out; a picture with none left shows nothing', async () => {
    const t = setup({ engine: (texts) => ({ ok: true, texts: texts.map(() => '  ') }) });
    expect(await t.run()).toEqual({ ok: true, counts: counts({ done: 2, total: 2 }) });
    expect(t.shown).toEqual([]);
  });

  it(`whose translation is longer than ${PICTURE_LIMITS.lineLength} characters is cut`, async () => {
    const t = setup({ engine: (texts) => ({ ok: true, texts: texts.map(() => 'a'.repeat(900)) }) });
    await t.run();
    expect(t.shown[0]?.lines[0]?.text).toHaveLength(PICTURE_LIMITS.lineLength);
  });
});

describe('a stop', () => {
  it('in mid-run ends it at once: no further call to the page, the reader or the engine', async () => {
    const reading = held<ReadAnswer>();
    const t = setup({ reads: new Map([[1, () => reading.promise]]) });
    const ending = runPictureJob(t.deps);
    await settle();
    expect(t.log).toEqual(['pictures', 'pixels 1', 'read ja image/png 1']);
    t.controller.abort();
    expect(await ending).toEqual({ ok: false, why: 'stopped', counts: counts({ total: 2 }) });
    reading.release({ ok: true, width: 1, height: 1, lines: [line('猫')] });
    await settle();
    expect(t.log).toEqual(['pictures', 'pixels 1', 'read ja image/png 1']);
  });

  it('while the page is asked again ends the pause', async () => {
    const t = setup({ lists: [null] });
    const ending = runPictureJob(t.deps);
    await settle();
    t.controller.abort();
    expect(await ending).toEqual({ ok: false, why: 'stopped', counts: counts({}) });
    expect(t.log).toEqual(['pictures']);
  });

  it('before the run begins sends nothing', async () => {
    const t = setup();
    t.controller.abort();
    expect(await runPictureJob(t.deps)).toMatchObject({ ok: false, why: 'stopped' });
    expect(t.log).toEqual([]);
  });

  it('while a picture is fetched again ends the run', async () => {
    const url = 'https://pictures.example/3.png';
    const fetching = held<Fetched>();
    const t = setup({
      lists: [listOf([picture(1, url)])],
      pixels: new Map<number, PixelsRead>([[1, { ok: false, why: 'tainted' }]]),
    });
    const given: AbortSignal[] = [];
    t.deps.fetch = (_url, _referrer, signal) => {
      given.push(signal);
      return fetching.promise;
    };
    const ending = runPictureJob(t.deps);
    await settle();
    expect(given.map((signal) => signal.aborted)).toEqual([false]);
    t.controller.abort();
    // The very signal the fetch holds is the one stopped: it can end its request.
    expect(given.map((signal) => signal.aborted)).toEqual([true]);
    expect(await ending).toMatchObject({ ok: false, why: 'stopped' });
    fetching.release({ ok: true, picture: { mime: 'image/png', bytes: pngOf(1) } });
    await settle();
    expect(t.log.filter((entry) => entry.startsWith('read'))).toEqual([]);
  });
});

describe('a translation cut to its length', () => {
  it('keeps a pair of surrogates whole', () => {
    expect(cutText('abc', 5)).toBe('abc');
    expect(cutText('abcdef', 3)).toBe('abc');
    expect(cutText('ab\u{1F600}', 3)).toBe('ab');
    expect(cutText('ab\u{1F600}', 4)).toBe('ab\u{1F600}');
  });

  it('and shown lines keep their boxes, and are as many as an overlay holds at most', () => {
    const lines = Array.from({ length: PICTURE_LIMITS.lines + 3 }, (_none, at) => line('猫', at));
    const translations = new Map(lines.map((_one, at) => [at, ` cat ${at} `]));
    const shown = shownLines(lines, translations);
    expect(shown).toHaveLength(PICTURE_LIMITS.lines);
    expect(shown[1]).toEqual({ x: 20, y: 1, w: 100, h: 30, text: 'cat 1' });
  });
});
