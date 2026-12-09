import { describe, expect, it } from 'vitest';
import { ENGINE_START_MS, type ToEngine } from '../../engines/engine-protocol';
import { READER_START_MS, type ToReader } from '../../engines/reader-protocol';
import type { ReaderLink } from './pictures/types';
import {
  type EngineSmokeFailure,
  type EngineSmokeResult,
  pageScriptLine,
  type ReaderSmokeDeps,
  refusalOf,
  smokeReader,
  smokeTranslation,
  startEngineOnce,
  startReaderOnce,
  stepsOf,
  timesNote,
  type TranslationSmokeDeps,
} from './translation-smoke';
import type { EngineLink } from './types';

const WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);

/** Lets every promise and every reply of a fake link run. */
const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

/** Timers on a clock that moves only when told to. */
function fakeClock() {
  let now = 0;
  let handles = 0;
  const waiting = new Map<number, { readonly at: number; readonly run: () => void }>();
  return {
    timers: {
      now: () => now,
      setTimeout: (run: () => void, ms: number): unknown => {
        handles += 1;
        waiting.set(handles, { at: now + ms, run });
        return handles;
      },
      clearTimeout: (handle: unknown): void => {
        waiting.delete(handle as number);
      },
    },
    /** Moves the clock on by `ms`, running each timer whose time comes. */
    advance(ms: number): void {
      const until = now + ms;
      for (;;) {
        const next = [...waiting]
          .filter(([, timer]) => timer.at <= until)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (next === undefined) {
          break;
        }
        waiting.delete(next[0]);
        now = next[1].at;
        next[1].run();
      }
      now = until;
    },
    waiting: () => waiting.size,
  };
}

/** What the view says to `start`: a message, or nothing at all. */
type Answer = { readonly say: unknown } | 'silent' | 'dies' | 'throws';

/** A view's link whose messages are `M`: the engine's (`EngineLink`) or the reader's (`ReaderLink`). */
interface Link<M> {
  post(message: M): void;
  listen(heard: (data: unknown) => void): void;
  readonly gone: Promise<void>;
  end(): void;
}

interface FakeLink<M = ToEngine> {
  readonly link: Link<M>;
  readonly posted: M[];
  readonly ended: () => boolean;
}

function fakeLink<M = ToEngine>(answer: Answer): FakeLink<M> {
  const posted: M[] = [];
  let heard: ((data: unknown) => void) | null = null;
  let ended = false;
  let die = (): void => undefined;
  const gone = new Promise<void>((resolve) => {
    die = resolve;
  });
  return {
    link: {
      post(message) {
        if (answer === 'throws') {
          throw new Error('The port is closed.');
        }
        posted.push(message);
        if (answer === 'dies') {
          queueMicrotask(die);
        } else if (answer !== 'silent') {
          queueMicrotask(() => heard?.(answer.say));
        }
      },
      listen(listener) {
        heard = listener;
      },
      gone,
      end() {
        ended = true;
        die();
      },
    },
    posted,
    ended: () => ended,
  };
}

/** A smoke start whose parts are fakes; every part works unless told otherwise. */
function setup(parts: Partial<TranslationSmokeDeps> & { readonly answer?: Answer } = {}) {
  const clock = fakeClock();
  const view = fakeLink(parts.answer ?? { say: { type: 'ready' } });
  let opened = 0;
  let read = 0;
  const deps: TranslationSmokeDeps = {
    wasm: async () => {
      read += 1;
      return WASM;
    },
    open: async () => {
      opened += 1;
      return view.link;
    },
    pageScript: async () => '(() => {\n})();\n',
    now: clock.timers.now,
    timers: clock.timers,
    ...parts,
  };
  return { clock, view, deps, opened: () => opened, read: () => read };
}

/** Runs a start to its end, moving the clock on by `ms` once the parts have had their turn. */
async function outcome(
  deps: TranslationSmokeDeps,
  clock: ReturnType<typeof fakeClock>,
  ms = 0,
): Promise<EngineSmokeFailure | null | 'pending'> {
  let result: EngineSmokeFailure | null | 'pending' = 'pending';
  void startEngineOnce(deps).then((value) => {
    result = value.failure;
  });
  await settle();
  clock.advance(ms);
  await settle();
  return result;
}

describe('startEngineOnce', () => {
  it('starts the engine with the binary, hears `ready`, and ends the view', async () => {
    const { clock, view, deps } = setup();
    expect(await outcome(deps, clock)).toBeNull();
    expect(view.posted).toEqual([{ type: 'start', wasm: WASM }]);
    expect(view.posted[0]?.type === 'start' && view.posted[0].wasm).toBe(WASM);
    expect(view.ended()).toBe(true);
    expect(clock.waiting()).toBe(0);
  });

  it('says `binary` when the binary cannot be read, and opens no view', async () => {
    const { clock, deps, opened } = setup({
      wasm: () => Promise.reject(new Error('The engine binary is not the pinned one.')),
    });
    expect(await outcome(deps, clock)).toBe('binary');
    expect(opened()).toBe(0);
    expect(clock.waiting()).toBe(0);
  });

  it('says `binary` when no binary is given: the engine that answers by rule proves nothing', async () => {
    const { clock, deps, opened } = setup({ wasm: async () => null });
    expect(await outcome(deps, clock)).toBe('binary');
    expect(opened()).toBe(0);
  });

  it('says `view` when the view does not open', async () => {
    const { clock, deps } = setup({
      open: () => Promise.reject(new Error('ERR_FILE_NOT_FOUND (-6) loading oriel://engines/')),
    });
    expect(await outcome(deps, clock)).toBe('view');
    expect(clock.waiting()).toBe(0);
  });

  it('says `slow` when the view has not opened within the limit, and ends one that opens later', async () => {
    let late: (link: EngineLink) => void = () => undefined;
    const { clock, view, deps } = setup({
      open: () =>
        new Promise((resolve) => {
          late = resolve;
        }),
    });
    expect(await outcome(deps, clock, ENGINE_START_MS)).toBe('slow');
    late(view.link);
    await settle();
    expect(view.ended()).toBe(true);
    expect(view.posted).toEqual([]);
  });

  it('says `refused` when the view fails its start, and ends the view', async () => {
    const { clock, view, deps } = setup({
      answer: { say: { type: 'failed', what: 'start', id: null, pair: null } },
    });
    expect(await outcome(deps, clock)).toBe('refused');
    expect(view.ended()).toBe(true);
    expect(clock.waiting()).toBe(0);
  });

  it.each([
    ['a message with a field too many', { type: 'ready', note: 'hello' }],
    ['another message', { type: 'loaded', pair: 'de-en' }],
    ['no message at all', 'ready'],
    ['nothing', null],
  ])('says `refused` for %s in place of `ready`', async (_name, said) => {
    const { clock, view, deps } = setup({ answer: { say: said } });
    expect(await outcome(deps, clock)).toBe('refused');
    expect(view.ended()).toBe(true);
  });

  it('says `gone` when the view dies before it answers', async () => {
    const { clock, deps } = setup({ answer: 'dies' });
    expect(await outcome(deps, clock)).toBe('gone');
    expect(clock.waiting()).toBe(0);
  });

  it('says `start` when the port takes no message', async () => {
    const { clock, view, deps } = setup({ answer: 'throws' });
    expect(await outcome(deps, clock)).toBe('start');
    expect(view.ended()).toBe(true);
  });

  it('waits for `ready` exactly as long as the protocol gives a start, then says `timeout`', async () => {
    const { clock, view, deps } = setup({ answer: 'silent' });
    let result: EngineSmokeFailure | null | 'pending' = 'pending';
    void startEngineOnce(deps).then((value) => {
      result = value.failure;
    });
    await settle();
    clock.advance(ENGINE_START_MS - 1);
    await settle();
    expect(result).toBe('pending');
    expect(view.ended()).toBe(false);
    clock.advance(1);
    await settle();
    expect(result).toBe('timeout');
    expect(view.ended()).toBe(true);
  });

  it('gives the binary, the view and the answer one limit together', async () => {
    let read: (bytes: Uint8Array) => void = () => undefined;
    const { clock, view, deps } = setup({
      answer: 'silent',
      wasm: () =>
        new Promise((resolve) => {
          read = resolve;
        }),
    });
    let result: EngineSmokeFailure | null | 'pending' = 'pending';
    void startEngineOnce(deps).then((value) => {
      result = value.failure;
    });
    await settle();
    clock.advance(ENGINE_START_MS - 10);
    read(WASM);
    await settle();
    expect(view.posted).toHaveLength(1);
    clock.advance(10);
    await settle();
    expect(result).toBe('timeout');
  });

  it('says `binary` when the binary has not been read within the limit', async () => {
    const { clock, deps, opened } = setup({ wasm: () => new Promise(() => undefined) });
    expect(await outcome(deps, clock, ENGINE_START_MS)).toBe('binary');
    expect(opened()).toBe(0);
  });

  it('takes a limit of its own', async () => {
    const { clock, deps } = setup({ answer: 'silent', limitMs: 50 });
    expect(await outcome(deps, clock, 50)).toBe('timeout');
  });

  it('decides on the first message alone', async () => {
    const { clock, view, deps } = setup({ answer: 'silent' });
    const tap: { heard: ((data: unknown) => void) | null } = { heard: null };
    const link: EngineLink = {
      ...view.link,
      listen(listener) {
        tap.heard = listener;
      },
    };
    let result: EngineSmokeFailure | null | 'pending' = 'pending';
    void startEngineOnce({ ...deps, open: async () => link }).then((value) => {
      result = value.failure;
    });
    await settle();
    tap.heard?.({ type: 'ready' });
    tap.heard?.({ type: 'failed', what: 'start', id: null, pair: null });
    await settle();
    expect(result).toBeNull();
    expect(clock.waiting()).toBe(0);
  });
});

describe('pageScriptLine', () => {
  it('says the size of the text in UTF-8, as the file has it', async () => {
    expect(await pageScriptLine(async () => 'abc')).toBe('oriel:smoke:page-script 3');
    expect(await pageScriptLine(async () => 'é\n')).toBe('oriel:smoke:page-script 3');
    expect(await pageScriptLine(async () => '')).toBe('oriel:smoke:page-script 0');
  });

  it('says that the text could not be read', async () => {
    expect(await pageScriptLine(async () => null)).toBe('oriel:smoke:page-script-failed');
    expect(await pageScriptLine(() => Promise.reject(new Error('ENOENT')))).toBe(
      'oriel:smoke:page-script-failed',
    );
  });
});

describe('smokeTranslation', () => {
  it("says the engine's line, then the page script's", async () => {
    const { deps } = setup();
    expect((await smokeTranslation(deps)).lines).toEqual([
      'oriel:smoke:translation-ok',
      'oriel:smoke:page-script 15',
    ]);
  });

  it('names the step that failed and the times of the steps that ended, and nothing the view said', async () => {
    const { deps } = setup({
      answer: { say: { type: 'failed', what: 'start', id: null, pair: null, why: '<b>x</b>' } },
      pageScript: async () => null,
    });
    expect(await smokeTranslation(deps)).toEqual({
      lines: [
        'oriel:smoke:translation-failed refused binary 0 view 0 ready 0',
        'oriel:smoke:page-script-failed',
      ],
      notes: ['oriel:smoke:translation-times binary 0 view 0 ready 0'],
    });
  });

  it("says in the failure's line itself how long each step took until the start stopped", async () => {
    const clock = fakeClock();
    const view = fakeLink('silent');
    let smoke: Awaited<ReturnType<typeof smokeTranslation>> | null = null;
    void smokeTranslation({
      wasm: () => later(clock, 12, () => WASM),
      open: () => later(clock, 640, () => view.link),
      pageScript: async () => 'x',
      now: clock.timers.now,
      timers: clock.timers,
    }).then((value) => {
      smoke = value;
    });
    await settle();
    clock.advance(12);
    await settle();
    clock.advance(640);
    await settle();
    clock.advance(ENGINE_START_MS);
    await settle();
    expect(smoke).toEqual({
      lines: [
        'oriel:smoke:translation-failed timeout binary 12 view 640',
        'oriel:smoke:page-script 1',
      ],
      notes: ['oriel:smoke:translation-times binary 12 view 640'],
    });
  });
});

/** A value that comes `ms` after it was asked for, on the fake clock. */
function later<T>(clock: ReturnType<typeof fakeClock>, ms: number, value: () => T): Promise<T> {
  return new Promise((resolve, reject) => {
    clock.timers.setTimeout(() => {
      try {
        resolve(value());
      } catch (error) {
        reject(error);
      }
    }, ms);
  });
}

/** An error as Electron's `loadURL` rejects with one, whose message holds text that must not be repeated. */
const loadError = (errno: unknown, code: unknown): Error =>
  Object.assign(
    new Error(
      'ERR_FILE_NOT_FOUND (-6) loading oriel://engines/engine.html from /Users/someone/secret',
    ),
    { errno, code },
  );

describe('why the view did not open', () => {
  it("says `view` when `open` rejects, with the error's number and name in a note and nothing else of it", async () => {
    const { deps } = setup({
      open: () => Promise.reject(loadError(-6, 'ERR_FILE_NOT_FOUND')),
    });
    const smoke = await smokeTranslation(deps);
    expect(smoke.lines[0]).toBe('oriel:smoke:translation-failed view binary 0 view 0');
    expect(smoke.notes).toEqual([
      'oriel:smoke:translation view -6 ERR_FILE_NOT_FOUND',
      'oriel:smoke:translation-times binary 0 view 0',
    ]);
    const said = [...smoke.lines, ...smoke.notes].join('\n');
    expect(said).not.toMatch(/secret|someone|loading|engine\.html|oriel:\/\//);
  });

  it.each([
    ['an errno that is text', '-6', 'ERR_FILE_NOT_FOUND'],
    ['an errno that is not whole', -6.5, 'ERR_FILE_NOT_FOUND'],
    ['an errno that is not finite', Number.NEGATIVE_INFINITY, 'ERR_FILE_NOT_FOUND'],
    ['an errno that is not a number', Number.NaN, 'ERR_FILE_NOT_FOUND'],
    ['an errno too large to print as digits', 2 ** 60, 'ERR_FILE_NOT_FOUND'],
    ['no errno', undefined, 'ERR_FILE_NOT_FOUND'],
    ['a code in small letters', -6, 'err_file_not_found'],
    ['a code with other signs', -6, 'ERR-FILE NOT FOUND'],
    ['a code of a page', -6, 'ERR_<b>X</b>'],
    ['a code too long', -6, 'E'.repeat(65)],
    ['an empty code', -6, ''],
    ['a code that is a number', -6, 6],
    ['no code', -6, undefined],
  ])('says `unknown` for %s', async (_name, errno, code) => {
    const { deps } = setup({ open: () => Promise.reject(loadError(errno, code)) });
    const smoke = await smokeTranslation(deps);
    expect(smoke.lines[0]).toBe('oriel:smoke:translation-failed view binary 0 view 0');
    expect(smoke.notes[0]).toBe('oriel:smoke:translation view unknown');
  });

  it.each([
    ['a text', 'ERR_FILE_NOT_FOUND'],
    ['nothing', null],
    ['undefined', undefined],
    ['a number', -6],
  ])('says `unknown` when what was thrown is %s', (_name, thrown) => {
    expect(refusalOf(thrown)).toBe('unknown');
  });

  it('says `unknown` for an error whose fields cannot be read', () => {
    const error = Object.defineProperty({}, 'errno', {
      get() {
        throw new Error('no');
      },
    });
    expect(refusalOf(error)).toBe('unknown');
  });

  it('takes the longest code and the largest number it may', () => {
    expect(refusalOf({ errno: Number.MAX_SAFE_INTEGER, code: 'E'.repeat(64) })).toBe(
      `${Number.MAX_SAFE_INTEGER} ${'E'.repeat(64)}`,
    );
    expect(refusalOf({ errno: 0, code: 'ERR_ABORTED' })).toBe('0 ERR_ABORTED');
  });

  it('gives no such note when the view opened', async () => {
    const { deps } = setup();
    expect((await smokeTranslation(deps)).notes).toEqual([
      'oriel:smoke:translation-times binary 0 view 0 ready 0',
    ]);
  });
});

describe('the times of the steps', () => {
  it('notes how long each step took, in whole milliseconds, when the engine started', async () => {
    const clock = fakeClock();
    const view = fakeLink('silent');
    const tap: { heard: ((data: unknown) => void) | null } = { heard: null };
    const link: EngineLink = {
      ...view.link,
      listen(listener) {
        tap.heard = listener;
      },
    };
    let smoke: Awaited<ReturnType<typeof smokeTranslation>> | null = null;
    void smokeTranslation({
      wasm: () => later(clock, 12, () => WASM),
      open: () => later(clock, 640, () => link),
      pageScript: async () => 'x',
      now: () => clock.timers.now() + 0.4,
      timers: clock.timers,
    }).then((value) => {
      smoke = value;
    });
    await settle();
    clock.advance(12);
    await settle();
    clock.advance(640);
    await settle();
    clock.advance(310);
    tap.heard?.({ type: 'ready' });
    await settle();
    expect(smoke).toEqual({
      lines: ['oriel:smoke:translation-ok', 'oriel:smoke:page-script 1'],
      notes: ['oriel:smoke:translation-times binary 12 view 640 ready 310'],
    });
  });

  it('writes the steps in their order', () => {
    expect(timesNote({ binary: 3, view: 0, ready: 1 })).toBe(
      'oriel:smoke:translation-times binary 3 view 0 ready 1',
    );
  });

  it.each<[string, Partial<TranslationSmokeDeps> & { readonly answer?: Answer }, number, string]>([
    ['binary', { wasm: () => Promise.reject(new Error('not pinned')) }, 0, 'binary 0'],
    ['binary', { wasm: () => new Promise(() => undefined) }, ENGINE_START_MS, ''],
    ['slow', { open: () => new Promise(() => undefined) }, ENGINE_START_MS, 'binary 0'],
    ['view', { open: () => Promise.reject(loadError(-3, 'ERR_ABORTED')) }, 0, 'binary 0 view 0'],
    ['start', { answer: 'throws' }, 0, 'binary 0 view 0'],
    [
      'refused',
      { answer: { say: { type: 'failed', what: 'start', id: null, pair: null } } },
      0,
      'binary 0 view 0 ready 0',
    ],
    ['gone', { answer: 'dies' }, 0, 'binary 0 view 0'],
    ['timeout', { answer: 'silent' }, ENGINE_START_MS, 'binary 0 view 0'],
  ])(
    'notes the steps that ended when the start fails with `%s`',
    async (failure, parts, ms, steps) => {
      const { clock, deps } = setup(parts);
      let result: EngineSmokeResult | null = null;
      void startEngineOnce(deps).then((value) => {
        result = value;
      });
      await settle();
      clock.advance(ms);
      await settle();
      expect(result).not.toBeNull();
      const { failure: said, times } = result as unknown as EngineSmokeResult;
      expect(said).toBe(failure);
      expect(timesNote(times)).toBe(`oriel:smoke:translation-times${steps ? ` ${steps}` : ''}`);
    },
  );

  it('leaves out the opening of a view that opened after the limit', async () => {
    const { clock, view, deps } = setup({
      open: () => later(clock, ENGINE_START_MS + 5, () => view.link),
    });
    let result: EngineSmokeResult | null = null;
    void startEngineOnce(deps).then((value) => {
      result = value;
    });
    await settle();
    clock.advance(ENGINE_START_MS + 5);
    await settle();
    const { failure, times } = result as unknown as EngineSmokeResult;
    expect(failure).toBe('slow');
    expect(times).toEqual({ binary: 0 });
    expect(view.ended()).toBe(true);
  });
});

/** A reader's smoke start whose parts are fakes; every part works unless told otherwise. */
function setupReader(parts: Partial<ReaderSmokeDeps> & { readonly answer?: Answer } = {}) {
  const clock = fakeClock();
  const view = fakeLink<ToReader>(parts.answer ?? { say: { type: 'ready' } });
  let opened = 0;
  const deps: ReaderSmokeDeps = {
    wasm: async () => WASM,
    open: async () => {
      opened += 1;
      return view.link;
    },
    now: clock.timers.now,
    timers: clock.timers,
    ...parts,
  };
  return { clock, view, deps, opened: () => opened };
}

/** Runs a reader's start to its end, moving the clock on by `ms` once the parts have had their turn. */
async function readerOutcome(
  deps: ReaderSmokeDeps,
  clock: ReturnType<typeof fakeClock>,
  ms = 0,
): Promise<EngineSmokeResult | null> {
  let result: EngineSmokeResult | null = null;
  void startReaderOnce(deps).then((value) => {
    result = value;
  });
  await settle();
  clock.advance(ms);
  await settle();
  return result;
}

describe('the picture reader', () => {
  it('starts the reader with its binary, hears `ready`, and ends the view', async () => {
    const { clock, view, deps } = setupReader();
    expect((await readerOutcome(deps, clock))?.failure).toBeNull();
    expect(view.posted).toEqual([{ type: 'start', wasm: WASM }]);
    expect(view.posted[0]?.type === 'start' && view.posted[0].wasm).toBe(WASM);
    expect(view.ended()).toBe(true);
    expect(clock.waiting()).toBe(0);
  });

  it('says its own line, and its times in a note of its own', async () => {
    const { deps } = setupReader();
    expect(await smokeReader(deps)).toEqual({
      lines: ['oriel:smoke:reader-ok'],
      notes: ['oriel:smoke:reader-times binary 0 view 0 ready 0'],
    });
  });

  it.each<[string, unknown]>([
    ["the reader's `failed`", { type: 'failed', what: 'start', id: null, from: null }],
    ['`ready` with a field too many', { type: 'ready', note: 'hello' }],
    [
      "the engine's `failed`, which the reader's guard does not take",
      {
        type: 'failed',
        what: 'start',
        id: null,
        pair: null,
      },
    ],
    ['another message', { type: 'loaded', from: 'ja' }],
    ['no message at all', 'ready'],
  ])("says `refused` for %s, through the reader's own guard", async (_name, said) => {
    const { clock, view, deps } = setupReader({ answer: { say: said } });
    expect((await readerOutcome(deps, clock))?.failure).toBe('refused');
    expect(view.ended()).toBe(true);
    expect(clock.waiting()).toBe(0);
  });

  it('says `binary` when no binary is given: the reader that answers by rule proves nothing', async () => {
    const { clock, deps, opened } = setupReader({ wasm: async () => null });
    expect((await readerOutcome(deps, clock))?.failure).toBe('binary');
    expect(opened()).toBe(0);
  });

  it('says `binary` when the binary is not the pinned one, and opens no view', async () => {
    const { clock, deps, opened } = setupReader({
      wasm: () => Promise.reject(new Error('The reader binary is not the pinned one.')),
    });
    expect((await readerOutcome(deps, clock))?.failure).toBe('binary');
    expect(opened()).toBe(0);
  });

  it('says `gone` when the view dies before it answers, and `start` when its port takes nothing', async () => {
    const dies = setupReader({ answer: 'dies' });
    expect((await readerOutcome(dies.deps, dies.clock))?.failure).toBe('gone');
    const throws = setupReader({ answer: 'throws' });
    expect((await readerOutcome(throws.deps, throws.clock))?.failure).toBe('start');
    expect(throws.view.ended()).toBe(true);
  });

  it("waits for `ready` exactly as long as the reader's protocol gives a start, longer than the engine's", async () => {
    const { clock, view, deps } = setupReader({ answer: 'silent' });
    expect(READER_START_MS).toBeGreaterThan(ENGINE_START_MS);
    let result: EngineSmokeResult | null = null;
    void startReaderOnce(deps).then((value) => {
      result = value;
    });
    await settle();
    clock.advance(ENGINE_START_MS);
    await settle();
    expect(result).toBeNull();
    clock.advance(READER_START_MS - ENGINE_START_MS - 1);
    await settle();
    expect(result).toBeNull();
    expect(view.ended()).toBe(false);
    clock.advance(1);
    await settle();
    expect((result as unknown as EngineSmokeResult).failure).toBe('timeout');
    expect(view.ended()).toBe(true);
    expect(clock.waiting()).toBe(0);
  });

  it('says `slow` for a view that never opens, and ends one that opens after the limit', async () => {
    const { clock, view, deps } = setupReader({
      open: () => later(clock, READER_START_MS + 5, () => view.link),
    });
    const result = await readerOutcome(deps, clock, READER_START_MS + 5);
    expect(result?.failure).toBe('slow');
    expect(result?.times).toEqual({ binary: 0 });
    expect(view.ended()).toBe(true);
    expect(view.posted).toEqual([]);
  });

  it('takes a limit of its own', async () => {
    const { clock, deps } = setupReader({ answer: 'silent', limitMs: 50 });
    expect((await readerOutcome(deps, clock, 50))?.failure).toBe('timeout');
  });

  it("says in its failure's line the step and how long each step took until then", async () => {
    const clock = fakeClock();
    const view = fakeLink<ToReader>('silent');
    let smoke: Awaited<ReturnType<typeof smokeReader>> | null = null;
    void smokeReader({
      wasm: () => later(clock, 15, () => WASM),
      open: () => later(clock, 640, () => view.link),
      now: clock.timers.now,
      timers: clock.timers,
    }).then((value) => {
      smoke = value;
    });
    await settle();
    clock.advance(15);
    await settle();
    clock.advance(640);
    await settle();
    clock.advance(READER_START_MS);
    await settle();
    expect(smoke).toEqual({
      lines: ['oriel:smoke:reader-failed timeout binary 15 view 640'],
      notes: ['oriel:smoke:reader-times binary 15 view 640'],
    });
  });

  it('times a start that went through', async () => {
    const clock = fakeClock();
    const view = fakeLink<ToReader>('silent');
    const tap: { heard: ((data: unknown) => void) | null } = { heard: null };
    const link: ReaderLink = {
      ...view.link,
      listen(listener) {
        tap.heard = listener;
      },
    };
    let smoke: Awaited<ReturnType<typeof smokeReader>> | null = null;
    void smokeReader({
      wasm: () => later(clock, 20, () => WASM),
      open: () => later(clock, 55, () => link),
      now: clock.timers.now,
      timers: clock.timers,
    }).then((value) => {
      smoke = value;
    });
    await settle();
    clock.advance(20);
    await settle();
    clock.advance(55);
    await settle();
    clock.advance(90);
    tap.heard?.({ type: 'ready' });
    await settle();
    expect(smoke).toEqual({
      lines: ['oriel:smoke:reader-ok'],
      notes: ['oriel:smoke:reader-times binary 20 view 55 ready 90'],
    });
  });

  it("says `view` with the error's number and name in its own note, and nothing else of it", async () => {
    const { deps } = setupReader({
      open: () => Promise.reject(loadError(-6, 'ERR_FILE_NOT_FOUND')),
    });
    const smoke = await smokeReader(deps);
    expect(smoke).toEqual({
      lines: ['oriel:smoke:reader-failed view binary 0 view 0'],
      notes: [
        'oriel:smoke:reader view -6 ERR_FILE_NOT_FOUND',
        'oriel:smoke:reader-times binary 0 view 0',
      ],
    });
    expect([...smoke.lines, ...smoke.notes].join('\n')).not.toMatch(
      /secret|someone|loading|engine\.html|oriel:\/\//,
    );
  });

  it('says a failure with no step ended by the step alone', async () => {
    const { clock, deps } = setupReader({ wasm: () => new Promise(() => undefined) });
    let smoke: Awaited<ReturnType<typeof smokeReader>> | null = null;
    void smokeReader(deps).then((value) => {
      smoke = value;
    });
    await settle();
    clock.advance(READER_START_MS);
    await settle();
    expect(smoke).toEqual({
      lines: ['oriel:smoke:reader-failed binary'],
      notes: ['oriel:smoke:reader-times'],
    });
  });
});

describe('stepsOf', () => {
  it('writes the steps that ended in their order', () => {
    expect(stepsOf({ ready: 1, binary: 3, view: 0 })).toBe('binary 3 view 0 ready 1');
    expect(stepsOf({ view: 7 })).toBe('view 7');
    expect(stepsOf({})).toBe('');
  });

  it('names the note it is asked for', () => {
    expect(timesNote({ binary: 3 }, 'oriel:smoke:reader-times')).toBe(
      'oriel:smoke:reader-times binary 3',
    );
  });
});
