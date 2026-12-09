import { describe, expect, it, vi } from 'vitest';
import {
  ENGINE_BATCH_MS,
  ENGINE_IDLE_MS,
  ENGINE_LOAD_MS,
  ENGINE_START_MS,
  MAX_BATCH_LENGTH,
  MAX_BATCH_TEXTS,
  MAX_TEXT_LENGTH,
  maxAnswerLength,
  type ToEngine,
} from '../../engines/engine-protocol';
import { createEngineClient, exactBytes, MAX_VIEWS_PER_CALL } from './engine-client';
import type { EngineAnswer, EngineClientDeps, EngineLink, PairFiles } from './types';

const WASM = new Uint8Array([0, 97, 115, 109]);
const DE: PairFiles = {
  model: new Uint8Array([1]),
  lex: new Uint8Array([2]),
  vocab: new Uint8Array([3]),
};
const JA: PairFiles = {
  model: new Uint8Array([4]),
  lex: new Uint8Array([5]),
  vocab: new Uint8Array([6]),
};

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

/** No reply to a message. */
const SILENT = Symbol('silent');
type Reply = unknown;
type Responder = (message: ToEngine) => Reply;

/** What an engine that works says. */
const working: Responder = (message) => {
  switch (message.type) {
    case 'start':
      return { type: 'ready' };
    case 'load':
      return { type: 'loaded', pair: message.pair };
    case 'translate':
      return {
        type: 'translated',
        id: message.id,
        texts: message.texts.map((text) => text.toUpperCase()),
      };
    case 'drop':
      return SILENT;
  }
};

interface FakeLink {
  readonly link: EngineLink;
  readonly posted: ToEngine[];
  /** Sends `data` to main as the view would. */
  say(data: unknown): void;
  /** Ends the view's process. */
  die(): void;
  readonly ended: () => boolean;
}

function fakeLink(responder: () => Responder): FakeLink {
  const posted: ToEngine[] = [];
  let heard: ((data: unknown) => void) | null = null;
  let ended = false;
  let die = (): void => undefined;
  const gone = new Promise<void>((resolve) => {
    die = resolve;
  });
  const say = (data: unknown): void => {
    heard?.(data);
  };
  return {
    link: {
      post(message) {
        posted.push(message);
        const reply = responder()(message);
        if (reply !== SILENT) {
          queueMicrotask(() => {
            say(reply);
          });
        }
      },
      listen(listener) {
        heard = listener;
      },
      gone,
      end() {
        ended = true;
      },
    },
    posted,
    say,
    die: () => {
      die();
    },
    ended: () => ended,
  };
}

function setup() {
  const clock = fakeClock();
  const links: FakeLink[] = [];
  const files = new Map<string, PairFiles | null>([
    ['de', DE],
    ['ja', JA],
  ]);
  let responder: Responder = working;
  const deps = {
    open: vi.fn(async (): Promise<EngineLink> => {
      const link = fakeLink(() => responder);
      links.push(link);
      return link.link;
    }),
    wasm: vi.fn(async (): Promise<Uint8Array | null> => WASM),
    files: vi.fn(async (from: string): Promise<PairFiles | null> => files.get(from) ?? null),
    timers: clock.timers,
  } satisfies EngineClientDeps;
  const client = createEngineClient(deps);
  return {
    client,
    deps,
    links,
    clock,
    files,
    /** How the engines made from now on answer. */
    respond(next: Responder): void {
      responder = next;
    },
    /** The last link opened. */
    link(): FakeLink {
      const last = links.at(-1);
      if (last === undefined) {
        throw new Error('No link was opened.');
      }
      return last;
    },
  };
}

const never = (): AbortSignal => new AbortController().signal;

/** Follows a promise without waiting for it: `value()` is what it answered, or `undefined` while it waits. */
function follow(promise: Promise<EngineAnswer>) {
  let value: EngineAnswer | undefined;
  let rejected = false;
  promise.then(
    (answer) => {
      value = answer;
    },
    () => {
      rejected = true;
    },
  );
  return { value: () => value, rejected: () => rejected };
}

const types = (posted: readonly ToEngine[]): string[] => posted.map((message) => message.type);

/** An engine that starts and loads, and says nothing to a batch. */
const silentOnBatches: Responder = (message) =>
  message.type === 'translate' ? SILENT : working(message);

describe('createEngineClient', () => {
  it('opens no link before the first translation', () => {
    const { deps } = setup();
    expect(deps.open).not.toHaveBeenCalled();
    expect(deps.wasm).not.toHaveBeenCalled();
  });

  it('opens a link at the first translation: start with the binary, ready, the pair loaded, the batch', async () => {
    const { client, deps, link } = setup();
    const answer = await client.translate('de', 'en', ['Hallo', 'Welt'], false, never());
    expect(answer).toEqual({ ok: true, texts: ['HALLO', 'WELT'] });
    expect(deps.open).toHaveBeenCalledTimes(1);
    expect(deps.files).toHaveBeenCalledWith('de');
    expect(link().posted).toEqual([
      { type: 'start', wasm: WASM },
      {
        type: 'load',
        pair: 'de-en',
        from: 'de',
        to: 'en',
        model: DE.model,
        lex: DE.lex,
        vocab: DE.vocab,
      },
      { type: 'translate', id: 1, pair: 'de-en', html: false, texts: ['Hallo', 'Welt'] },
    ]);
  });

  it('starts the engine that answers by rule when the binary is null', async () => {
    const { client, deps, link } = setup();
    deps.wasm.mockResolvedValue(null);
    await client.translate('de', 'en', ['Hallo'], false, never());
    expect(link().posted[0]).toEqual({ type: 'start', wasm: null });
  });

  it('keeps the link and a loaded pair for the next batch, and ids only grow', async () => {
    const { client, deps, link } = setup();
    await client.translate('de', 'en', ['eins'], false, never());
    await client.translate('de', 'en', ['zwei'], true, never());
    expect(deps.open).toHaveBeenCalledTimes(1);
    expect(deps.files).toHaveBeenCalledTimes(1);
    expect(types(link().posted)).toEqual(['start', 'load', 'translate', 'translate']);
    expect(link().posted[3]).toEqual({
      type: 'translate',
      id: 2,
      pair: 'de-en',
      html: true,
      texts: ['zwei'],
    });
  });

  it('loads a second pair at its first use, on the same link', async () => {
    const { client, deps, link } = setup();
    await client.translate('de', 'en', ['Hallo'], false, never());
    const answer = await client.translate('ja', 'en', ['猫'], false, never());
    expect(answer).toEqual({ ok: true, texts: ['猫'] });
    expect(deps.open).toHaveBeenCalledTimes(1);
    expect(types(link().posted)).toEqual(['start', 'load', 'translate', 'load', 'translate']);
    expect(link().posted[3]).toMatchObject({ type: 'load', pair: 'ja-en', model: JA.model });
  });

  it("answers files when a pair's files are not there, and opens no view for it", async () => {
    const { client, deps, files } = setup();
    files.set('de', null);
    expect(await client.translate('de', 'en', ['Hallo'], false, never())).toEqual({
      ok: false,
      why: 'files',
    });
    expect(deps.open).not.toHaveBeenCalled();
    files.set('de', DE);
    expect(await client.translate('de', 'en', ['Hallo'], false, never())).toEqual({
      ok: true,
      texts: ['HALLO'],
    });
  });

  it('answers an empty batch at once, without a view', async () => {
    const { client, deps } = setup();
    expect(await client.translate('de', 'en', [], false, never())).toEqual({ ok: true, texts: [] });
    expect(deps.open).not.toHaveBeenCalled();
  });

  it('refuses a batch that breaks a limit before anything is sent', async () => {
    const { client, deps } = setup();
    const refused: [string, string, string[]][] = [
      ['de', 'en', Array.from({ length: MAX_BATCH_TEXTS + 1 }, () => 'x')],
      ['de', 'en', ['a'.repeat(MAX_TEXT_LENGTH + 1)]],
      ['de', 'en', ['a'.repeat(MAX_BATCH_LENGTH), 'b']],
      ['DE', 'en', ['Hallo']],
      ['de-en', 'x', ['Hallo']],
      ['', 'en', ['Hallo']],
    ];
    for (const [from, to, texts] of refused) {
      expect(await client.translate(from, to, texts, false, never())).toEqual({
        ok: false,
        why: 'engine',
      });
    }
    expect(await client.translate('de', 'en', [1 as unknown as string], false, never())).toEqual({
      ok: false,
      why: 'engine',
    });
    expect(deps.open).not.toHaveBeenCalled();
    expect(deps.files).not.toHaveBeenCalled();
  });

  it('sends one batch at a time, in the order they were asked for', async () => {
    const t = setup();
    t.respond(silentOnBatches);
    const first = follow(t.client.translate('de', 'en', ['eins'], false, never()));
    const second = follow(t.client.translate('de', 'en', ['zwei'], false, never()));
    await settle();
    expect(types(t.link().posted)).toEqual(['start', 'load', 'translate']);
    expect(t.link().posted[2]).toMatchObject({ id: 1, texts: ['eins'] });
    t.link().say({ type: 'translated', id: 1, texts: ['one'] });
    await settle();
    expect(first.value()).toEqual({ ok: true, texts: ['one'] });
    expect(second.value()).toBeUndefined();
    expect(t.link().posted[3]).toMatchObject({ type: 'translate', id: 2, texts: ['zwei'] });
    t.link().say({ type: 'translated', id: 2, texts: ['two'] });
    await settle();
    expect(second.value()).toEqual({ ok: true, texts: ['two'] });
  });

  describe('the time limits', () => {
    it('gives up on a view that does not open within the start limit, and ends it when it comes', async () => {
      const t = setup();
      let opened = (): void => undefined;
      t.deps.open.mockImplementationOnce(
        () =>
          new Promise<EngineLink>((resolve) => {
            opened = () => {
              const link = fakeLink(() => working);
              t.links.push(link);
              resolve(link.link);
            };
          }),
      );
      const call = follow(t.client.translate('de', 'en', ['Hallo'], false, never()));
      await settle();
      t.clock.advance(ENGINE_START_MS - 1);
      await settle();
      expect(call.value()).toBeUndefined();
      t.clock.advance(1);
      await settle();
      expect(call.value()).toEqual({ ok: false, why: 'engine' });
      opened();
      await settle();
      expect(t.link().ended()).toBe(true);
      expect(t.link().posted).toEqual([]);
    });

    it('ends a link that is not ready within the start limit', async () => {
      const t = setup();
      t.respond(() => SILENT);
      const call = follow(t.client.translate('de', 'en', ['Hallo'], false, never()));
      await settle();
      t.clock.advance(ENGINE_START_MS - 1);
      await settle();
      expect(call.value()).toBeUndefined();
      t.clock.advance(1);
      await settle();
      expect(call.value()).toEqual({ ok: false, why: 'engine' });
      expect(t.link().ended()).toBe(true);
    });

    it('ends a link that has not loaded a pair within the load limit', async () => {
      const t = setup();
      t.respond((message) => (message.type === 'load' ? SILENT : working(message)));
      const call = follow(t.client.translate('de', 'en', ['Hallo'], false, never()));
      await settle();
      t.clock.advance(ENGINE_LOAD_MS - 1);
      await settle();
      expect(call.value()).toBeUndefined();
      t.clock.advance(1);
      await settle();
      expect(call.value()).toEqual({ ok: false, why: 'engine' });
      expect(t.link().ended()).toBe(true);
    });

    it('ends a link whose batch is not answered within the batch limit, and the next call opens a new one', async () => {
      const t = setup();
      t.respond(silentOnBatches);
      const call = follow(t.client.translate('de', 'en', ['Hallo'], false, never()));
      await settle();
      t.clock.advance(ENGINE_BATCH_MS - 1);
      await settle();
      expect(call.value()).toBeUndefined();
      t.clock.advance(1);
      await settle();
      expect(call.value()).toEqual({ ok: false, why: 'engine' });
      expect(t.links[0]?.ended()).toBe(true);

      t.respond(working);
      const again = await t.client.translate('de', 'en', ['Welt'], false, never());
      expect(again).toEqual({ ok: true, texts: ['WELT'] });
      expect(t.deps.open).toHaveBeenCalledTimes(2);
      expect(types(t.link().posted)).toEqual(['start', 'load', 'translate']);
      expect(t.link().posted[2]).toMatchObject({ id: 2 });
    });
  });

  describe('what the view says', () => {
    /** Starts a batch of `texts` and answers it with `reply`. */
    async function answered(reply: (id: number) => unknown, texts = ['Hallo', 'Welt']) {
      const t = setup();
      t.respond(silentOnBatches);
      const call = follow(t.client.translate('de', 'en', texts, false, never()));
      await settle();
      const sent = t.link().posted.at(-1);
      t.link().say(reply(sent?.type === 'translate' ? sent.id : -1));
      await settle();
      return { t, call };
    }

    it('takes an answer of as many texts, each within its bound', async () => {
      const longest = 'x'.repeat(maxAnswerLength(2));
      const { t, call } = await answered(
        (id) => ({ type: 'translated', id, texts: [longest, ''] }),
        ['ab', 'c'],
      );
      expect(call.value()).toEqual({ ok: true, texts: [longest, ''] });
      expect(t.link().ended()).toBe(false);
    });

    const hostile: [string, (id: number) => unknown][] = [
      [
        'an answer past its bound',
        (id) => ({ type: 'translated', id, texts: ['x'.repeat(maxAnswerLength(5) + 1), 'ok'] }),
      ],
      ['too few texts', (id) => ({ type: 'translated', id, texts: ['one'] })],
      ['too many texts', (id) => ({ type: 'translated', id, texts: ['one', 'two', 'three'] })],
      ['an unknown id', (id) => ({ type: 'translated', id: id + 1, texts: ['one', 'two'] })],
      ['an old id', () => ({ type: 'translated', id: 0, texts: ['one', 'two'] })],
      ['a message that fails its guard', (id) => ({ type: 'translated', id, texts: ['one', 2] })],
      ['a key more', (id) => ({ type: 'translated', id, texts: ['one', 'two'], extra: true })],
      ['no message at all', () => 'translated'],
      ['a failure', (id) => ({ type: 'failed', what: 'translate', id, pair: 'de-en' })],
      ['a ready it was not asked for', () => ({ type: 'ready' })],
      ['a loaded it was not asked for', () => ({ type: 'loaded', pair: 'de-en' })],
    ];
    for (const [name, reply] of hostile) {
      it(`ends the link on ${name}, and the call answers engine`, async () => {
        const { t, call } = await answered(reply);
        expect(call.value()).toEqual({ ok: false, why: 'engine' });
        expect(t.link().ended()).toBe(true);
      });
    }

    it('ends the link on a failed start or load', async () => {
      for (const failing of ['start', 'load'] as const) {
        const t = setup();
        t.respond((message) =>
          message.type === failing
            ? { type: 'failed', what: failing, id: null, pair: null }
            : working(message),
        );
        expect(await t.client.translate('de', 'en', ['Hallo'], false, never())).toEqual({
          ok: false,
          why: 'engine',
        });
        expect(t.link().ended()).toBe(true);
      }
    });

    it('ends the link on a loaded of another pair than the one it loads', async () => {
      const t = setup();
      t.respond((message) =>
        message.type === 'load' ? { type: 'loaded', pair: 'ja-en' } : working(message),
      );
      expect(await t.client.translate('de', 'en', ['Hallo'], false, never())).toEqual({
        ok: false,
        why: 'engine',
      });
      expect(t.link().ended()).toBe(true);
    });

    it('ends the link on a message while nothing is asked, and the next call opens a new one', async () => {
      const t = setup();
      await t.client.translate('de', 'en', ['Hallo'], false, never());
      t.link().say({ type: 'ready' });
      expect(t.link().ended()).toBe(true);
      expect(await t.client.translate('de', 'en', ['Welt'], false, never())).toEqual({
        ok: true,
        texts: ['WELT'],
      });
      expect(t.deps.open).toHaveBeenCalledTimes(2);
    });
  });

  describe('a view that fails under several calls', () => {
    it('answers engine only to the call whose batch was out; the calls that waited go to the next view', async () => {
      const t = setup();
      t.respond(silentOnBatches);
      const first = follow(t.client.translate('de', 'en', ['eins'], false, never()));
      const second = follow(t.client.translate('de', 'en', ['zwei'], false, never()));
      await settle();
      t.respond(working);
      t.link().die();
      await settle();
      expect(first.value()).toEqual({ ok: false, why: 'engine' });
      expect(second.value()).toEqual({ ok: true, texts: ['ZWEI'] });
      expect(t.links[0]?.ended()).toBe(true);
      expect(t.deps.open).toHaveBeenCalledTimes(2);
      expect(types(t.link().posted)).toEqual(['start', 'load', 'translate']);
      expect(t.link().posted[2]).toMatchObject({ id: 2, texts: ['zwei'] });
    });

    it('fails only the site whose batch breaks the engine, round after round (two tabs, two sites)', async () => {
      const t = setup();
      // The tests' engine fails a batch with this word in it, as the scripted engine does.
      t.respond((message) =>
        message.type === 'translate' && message.texts.some((text) => text.includes('absturz'))
          ? { type: 'failed', what: 'translate', id: message.id, pair: message.pair }
          : working(message),
      );
      for (const round of [1, 2]) {
        const crashing = follow(t.client.translate('de', 'en', ['absturz'], false, never()));
        const innocent = follow(t.client.translate('de', 'en', ['hallo'], false, never()));
        await settle();
        expect(crashing.value(), `round ${round}`).toEqual({ ok: false, why: 'engine' });
        expect(innocent.value(), `round ${round}`).toEqual({ ok: true, texts: ['HALLO'] });
      }
      expect(t.deps.open).toHaveBeenCalledTimes(3);
    });

    it('answers engine to the call a start failed for; the others wait for the next view', async () => {
      const t = setup();
      let starts = 0;
      // The first view's start fails; the second's waits for the test to answer it.
      t.respond((message) => {
        if (message.type !== 'start') {
          return working(message);
        }
        starts += 1;
        return starts === 1 ? { type: 'failed', what: 'start', id: null, pair: null } : SILENT;
      });
      const first = follow(t.client.translate('de', 'en', ['eins'], false, never()));
      const second = follow(t.client.translate('de', 'en', ['zwei'], false, never()));
      await settle();
      expect(first.value()).toEqual({ ok: false, why: 'engine' });
      expect(second.value()).toBeUndefined();
      expect(t.links).toHaveLength(2);
      t.link().say({ type: 'ready' });
      await settle();
      expect(second.value()).toEqual({ ok: true, texts: ['ZWEI'] });
    });

    it('answers engine to the call a load failed for; the others wait for the next view', async () => {
      const t = setup();
      let loads = 0;
      t.respond((message) => {
        if (message.type !== 'load') {
          return working(message);
        }
        loads += 1;
        return loads === 1
          ? { type: 'failed', what: 'load', id: null, pair: message.pair }
          : SILENT;
      });
      const first = follow(t.client.translate('de', 'en', ['eins'], false, never()));
      const second = follow(t.client.translate('de', 'en', ['zwei'], false, never()));
      await settle();
      expect(first.value()).toEqual({ ok: false, why: 'engine' });
      expect(second.value()).toBeUndefined();
      expect(t.deps.open).toHaveBeenCalledTimes(2);
      t.link().say({ type: 'loaded', pair: 'de-en' });
      await settle();
      expect(second.value()).toEqual({ ok: true, texts: ['ZWEI'] });
    });

    it('sends a call that was between steps when the view failed to the next view', async () => {
      const t = setup();
      await t.client.translate('de', 'en', ['eins'], false, never());
      let filesCame = (): void => undefined;
      t.deps.files.mockImplementationOnce(
        () =>
          new Promise<PairFiles | null>((resolve) => {
            filesCame = () => {
              resolve(JA);
            };
          }),
      );
      const call = follow(t.client.translate('ja', 'en', ['猫'], false, never()));
      await settle();
      t.links[0]?.die();
      await settle();
      filesCame();
      await settle();
      expect(call.value()).toEqual({ ok: true, texts: ['猫'] });
      expect(t.deps.open).toHaveBeenCalledTimes(2);
    });

    it(`gives a call to ${MAX_VIEWS_PER_CALL} views at most, then answers engine: a view that never starts holds nobody`, async () => {
      const t = setup();
      t.respond(() => ({ type: 'failed', what: 'start', id: null, pair: null }));
      const calls = ['eins', 'zwei', 'drei'].map((text) =>
        follow(t.client.translate('de', 'en', [text], false, never())),
      );
      await settle();
      for (const call of calls) {
        expect(call.value()).toEqual({ ok: false, why: 'engine' });
      }
      // The first two had a view of their own. The third waited through two that failed, and had none.
      expect(MAX_VIEWS_PER_CALL).toBe(2);
      expect(t.deps.wasm).toHaveBeenCalledTimes(2);
      expect(t.deps.open).toHaveBeenCalledTimes(2);
    });
  });

  describe('a signal', () => {
    it('that is aborted already answers stopped and opens nothing', async () => {
      const { client, deps } = setup();
      expect(await client.translate('de', 'en', ['Hallo'], false, AbortSignal.abort())).toEqual({
        ok: false,
        why: 'stopped',
      });
      expect(deps.open).not.toHaveBeenCalled();
    });

    it('aborted while the call waits its turn answers stopped at once, and the batch is never sent', async () => {
      const t = setup();
      t.respond(silentOnBatches);
      const first = follow(t.client.translate('de', 'en', ['eins'], false, never()));
      const controller = new AbortController();
      const second = follow(t.client.translate('de', 'en', ['zwei'], false, controller.signal));
      await settle();
      controller.abort();
      await settle();
      expect(second.value()).toEqual({ ok: false, why: 'stopped' });
      t.link().say({ type: 'translated', id: 1, texts: ['one'] });
      await settle();
      expect(first.value()).toEqual({ ok: true, texts: ['one'] });
      expect(types(t.link().posted)).toEqual(['start', 'load', 'translate']);
    });

    it('aborted while its batch is out answers stopped at once; the late answer is dropped, and the next batch waits for it', async () => {
      const t = setup();
      t.respond(silentOnBatches);
      const controller = new AbortController();
      const first = follow(t.client.translate('de', 'en', ['eins'], false, controller.signal));
      await settle();
      controller.abort();
      await settle();
      expect(first.value()).toEqual({ ok: false, why: 'stopped' });

      const second = follow(t.client.translate('de', 'en', ['zwei'], false, never()));
      await settle();
      expect(types(t.link().posted)).toEqual(['start', 'load', 'translate']);
      t.link().say({ type: 'translated', id: 1, texts: ['one'] });
      await settle();
      expect(first.value()).toEqual({ ok: false, why: 'stopped' });
      expect(t.link().ended()).toBe(false);
      expect(t.link().posted[3]).toMatchObject({ type: 'translate', id: 2, texts: ['zwei'] });
      t.link().say({ type: 'translated', id: 2, texts: ['two'] });
      await settle();
      expect(second.value()).toEqual({ ok: true, texts: ['two'] });
    });

    it('aborted while the engine starts answers stopped at once', async () => {
      const t = setup();
      t.respond(() => SILENT);
      const controller = new AbortController();
      const call = follow(t.client.translate('de', 'en', ['eins'], false, controller.signal));
      await settle();
      controller.abort();
      await settle();
      expect(call.value()).toEqual({ ok: false, why: 'stopped' });
    });
  });

  describe('idleness', () => {
    it('ends a link after the idle time without work, and the next call opens a new one', async () => {
      const t = setup();
      await t.client.translate('de', 'en', ['Hallo'], false, never());
      await settle();
      t.clock.advance(ENGINE_IDLE_MS - 1);
      expect(t.link().ended()).toBe(false);
      t.clock.advance(1);
      expect(t.link().ended()).toBe(true);
      expect(await t.client.translate('de', 'en', ['Welt'], false, never())).toEqual({
        ok: true,
        texts: ['WELT'],
      });
      expect(t.deps.open).toHaveBeenCalledTimes(2);
    });

    it('counts the idle time from the end of the last work', async () => {
      const t = setup();
      await t.client.translate('de', 'en', ['eins'], false, never());
      await settle();
      t.clock.advance(ENGINE_IDLE_MS - 10);
      await t.client.translate('de', 'en', ['zwei'], false, never());
      await settle();
      t.clock.advance(ENGINE_IDLE_MS - 1);
      expect(t.link().ended()).toBe(false);
      expect(t.deps.open).toHaveBeenCalledTimes(1);
      t.clock.advance(1);
      expect(t.link().ended()).toBe(true);
    });

    it('does not end a link while a batch is out', async () => {
      const t = setup();
      t.respond(silentOnBatches);
      const call = follow(t.client.translate('de', 'en', ['eins'], false, never()));
      await settle();
      expect(t.clock.waiting()).toBe(1);
      t.link().say({ type: 'translated', id: 1, texts: ['one'] });
      await settle();
      expect(call.value()).toEqual({ ok: true, texts: ['one'] });
      expect(t.clock.waiting()).toBe(1);
    });
  });

  describe('close', () => {
    it('ends the link, answers every waiting call stopped, and every later call', async () => {
      const t = setup();
      t.respond(silentOnBatches);
      const first = follow(t.client.translate('de', 'en', ['eins'], false, never()));
      const second = follow(t.client.translate('de', 'en', ['zwei'], false, never()));
      await settle();
      t.client.close();
      await settle();
      expect(first.value()).toEqual({ ok: false, why: 'stopped' });
      expect(second.value()).toEqual({ ok: false, why: 'stopped' });
      expect(t.link().ended()).toBe(true);
      expect(await t.client.translate('de', 'en', ['drei'], false, never())).toEqual({
        ok: false,
        why: 'stopped',
      });
      expect(t.deps.open).toHaveBeenCalledTimes(1);
      expect(t.clock.waiting()).toBe(0);
    });

    it('ends a link that opens after it', async () => {
      const t = setup();
      let opened = (): void => undefined;
      t.deps.open.mockImplementationOnce(
        () =>
          new Promise<EngineLink>((resolve) => {
            opened = () => {
              const link = fakeLink(() => working);
              t.links.push(link);
              resolve(link.link);
            };
          }),
      );
      const call = follow(t.client.translate('de', 'en', ['eins'], false, never()));
      await settle();
      t.client.close();
      opened();
      await settle();
      expect(call.value()).toEqual({ ok: false, why: 'stopped' });
      expect(t.link().ended()).toBe(true);
      expect(t.link().posted).toEqual([]);
    });
  });

  describe('never rejects', () => {
    it('when the view cannot be opened', async () => {
      const t = setup();
      t.deps.open.mockRejectedValueOnce(new Error('no view'));
      const call = t.client.translate('de', 'en', ['Hallo'], false, never());
      await expect(call).resolves.toEqual({ ok: false, why: 'engine' });
      await expect(t.client.translate('de', 'en', ['Hallo'], false, never())).resolves.toEqual({
        ok: true,
        texts: ['HALLO'],
      });
    });

    it('when the binary fails its check', async () => {
      const t = setup();
      t.deps.wasm.mockRejectedValueOnce(new Error('pin'));
      await expect(t.client.translate('de', 'en', ['Hallo'], false, never())).resolves.toEqual({
        ok: false,
        why: 'engine',
      });
      expect(t.deps.open).not.toHaveBeenCalled();
    });

    it('a binary that fails its check is a failed start: its call answers engine, the next waits for a view', async () => {
      const t = setup();
      t.deps.wasm.mockRejectedValueOnce(new Error('pin'));
      const first = follow(t.client.translate('de', 'en', ['eins'], false, never()));
      const second = follow(t.client.translate('de', 'en', ['zwei'], false, never()));
      await settle();
      expect(first.value()).toEqual({ ok: false, why: 'engine' });
      expect(second.value()).toEqual({ ok: true, texts: ['ZWEI'] });
      expect(t.deps.wasm).toHaveBeenCalledTimes(2);
      expect(t.deps.open).toHaveBeenCalledTimes(1);
    });

    it("when a pair's files cannot be read", async () => {
      const t = setup();
      t.deps.files.mockRejectedValueOnce(new Error('disk'));
      await expect(t.client.translate('de', 'en', ['Hallo'], false, never())).resolves.toEqual({
        ok: false,
        why: 'files',
      });
    });

    it('when posting to the view throws', async () => {
      const t = setup();
      t.respond(() => {
        throw new Error('port closed');
      });
      await expect(t.client.translate('de', 'en', ['Hallo'], false, never())).resolves.toEqual({
        ok: false,
        why: 'engine',
      });
      expect(t.link().ended()).toBe(true);
    });
  });
});

describe('exactBytes', () => {
  it('copies a view that does not cover its whole buffer into a buffer of its own size', () => {
    const whole = new Uint8Array(16).map((_, i) => i);
    const middle = new Uint8Array(whole.buffer, 6, 4);
    const exact = exactBytes(middle);
    expect([...exact]).toEqual([6, 7, 8, 9]);
    expect(exact.byteOffset).toBe(0);
    expect(exact.byteLength).toBe(4);
    expect(exact.buffer.byteLength).toBe(4);
    expect(exactBytes(new Uint8Array(whole.buffer, 0, 4)).buffer.byteLength).toBe(4);
  });

  it('copies a small Buffer out of the shared pool', () => {
    const pooled = Buffer.from([1, 2, 3]);
    expect(pooled.buffer.byteLength).toBeGreaterThan(3);
    const exact = exactBytes(pooled);
    expect([...exact]).toEqual([1, 2, 3]);
    expect(exact.buffer.byteLength).toBe(3);
  });

  it('leaves a view that covers its whole buffer as it is', () => {
    const own = new Uint8Array([1, 2, 3]);
    expect(exactBytes(own)).toBe(own);
  });
});

describe('the bytes that cross the port', () => {
  it('are the binary and the files alone, never the rest of a buffer they look into', async () => {
    const t = setup();
    const pool = new Uint8Array(64).fill(9);
    const window = (offset: number): Uint8Array => new Uint8Array(pool.buffer, offset, 4);
    t.deps.wasm.mockResolvedValueOnce(window(0));
    t.files.set('de', { model: window(8), lex: window(16), vocab: window(32) });
    await t.client.translate('de', 'en', ['Hallo'], false, never());
    const [start, load] = t.link().posted;
    const sent =
      start?.type === 'start' && load?.type === 'load'
        ? [start.wasm, load.model, load.lex, load.vocab]
        : [];
    expect(sent).toHaveLength(4);
    for (const bytes of sent) {
      expect(bytes?.byteLength).toBe(4);
      expect(bytes?.buffer.byteLength).toBe(4);
    }
  });
});
