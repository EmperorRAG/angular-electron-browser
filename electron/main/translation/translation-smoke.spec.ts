import { describe, expect, it } from 'vitest';
import { ENGINE_START_MS, type ToEngine } from '../../engines/engine-protocol';
import {
  type EngineSmokeFailure,
  pageScriptLine,
  smokeTranslation,
  startEngineOnce,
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

interface FakeLink {
  readonly link: EngineLink;
  readonly posted: ToEngine[];
  readonly ended: () => boolean;
}

function fakeLink(answer: Answer): FakeLink {
  const posted: ToEngine[] = [];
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
    result = value;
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

  it('says `view` when the view has not opened within the limit, and ends one that opens later', async () => {
    let late: (link: EngineLink) => void = () => undefined;
    const { clock, view, deps } = setup({
      open: () =>
        new Promise((resolve) => {
          late = resolve;
        }),
    });
    expect(await outcome(deps, clock, ENGINE_START_MS)).toBe('view');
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
      result = value;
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
      result = value;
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
      result = value;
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
    expect(await smokeTranslation(deps)).toEqual([
      'oriel:smoke:translation-ok',
      'oriel:smoke:page-script 15',
    ]);
  });

  it('names the step that failed, and nothing the view said', async () => {
    const { deps } = setup({
      answer: { say: { type: 'failed', what: 'start', id: null, pair: null, why: '<b>x</b>' } },
      pageScript: async () => null,
    });
    expect(await smokeTranslation(deps)).toEqual([
      'oriel:smoke:translation-failed refused',
      'oriel:smoke:page-script-failed',
    ]);
  });
});
