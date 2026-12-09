import { describe, expect, it, vi } from 'vitest';

import { MAX_BATCH_LENGTH, MAX_BATCH_TEXTS, MAX_TEXT_LENGTH } from '../../engines/engine-protocol';
import type { Check, CheckVerdict, Doubtful } from '../ai/check-types';
import type { Timers } from '../ipc/throttle';
import {
  aside,
  batchesOf,
  type JobCounts,
  MAX_COLLECTS,
  PAGE_RETRY_MS,
  PAGE_TRIES,
  planUnits,
  runTabJob,
  type TabJobDeps,
} from './tab-job';
import type { Applied, Collected, EngineAnswer, Part, Unit, Write } from './types';

/** Timers that run when they are told to. */
function fakeTimers() {
  let handles = 0;
  const waiting = new Map<number, { readonly ms: number; readonly run: () => void }>();
  const timers: Timers = {
    now: () => 0,
    setTimeout: (run, ms) => {
      handles += 1;
      waiting.set(handles, { ms, run });
      return handles;
    },
    clearTimeout: (handle) => {
      waiting.delete(handle as number);
    },
  };
  return {
    timers,
    delays: () => [...waiting.values()].map((timer) => timer.ms),
    fire(): void {
      for (const [handle, timer] of [...waiting]) {
        waiting.delete(handle);
        timer.run();
      }
    },
  };
}

/** Lets every waiting promise settle. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

const unit = (id: number, ...parts: Part[]): Unit => ({ id, parts });
const collected = (units: readonly Unit[], done = false, partial = false): Collected => ({
  units,
  done,
  partial,
});

const WORDS: Readonly<Record<string, string>> = {
  hallo: 'hello',
  welt: 'world',
  das: 'the',
  ist: 'is',
  ein: 'a',
  haus: 'house',
  und: 'and',
  katze: 'cat',
};
/** The tests' engine: each known word in English, everything else as it is, tags too. */
const english = (text: string): string =>
  text.replace(/\p{L}+/gu, (word) => WORDS[word.toLowerCase()] ?? word);

interface EngineCall {
  readonly texts: readonly string[];
  readonly html: boolean;
  readonly signal: AbortSignal;
}

function setup(
  options: {
    readonly collects?: readonly (Collected | null)[];
    readonly apply?: (writes: readonly Write[]) => Applied | null | Promise<Applied | null>;
    readonly engine?: (call: EngineCall) => EngineAnswer | Promise<EngineAnswer>;
    readonly check?: Check | null;
    readonly checkOn?: () => boolean;
    readonly doubtful?: Doubtful;
    readonly checksLeft?: number;
    readonly restoreFirst?: boolean;
    readonly restore?: () => boolean | Promise<boolean>;
  } = {},
) {
  const clock = fakeTimers();
  const controller = new AbortController();
  const collects = [...(options.collects ?? [collected([unit(1, 'Hallo Welt')], true)])];
  const applied: (readonly Write[])[] = [];
  const engineCalls: EngineCall[] = [];
  const progress: JobCounts[] = [];
  let collectCalls = 0;
  /** Every call to the page, in order. */
  const calls: string[] = [];
  let checksLeft = options.checksLeft ?? 12;
  const deps: TabJobDeps = {
    from: 'de',
    to: 'en',
    webContentsId: 7,
    url: 'https://tides.example/za',
    page: {
      collect: async () => {
        collectCalls += 1;
        calls.push('collect');
        await Promise.resolve();
        return collects.length > 0 ? (collects.shift() ?? null) : collected([], true);
      },
      apply: async (writes) => {
        applied.push(writes);
        calls.push('apply');
        await Promise.resolve();
        return options.apply ? options.apply(writes) : { written: writes.length, lost: 0 };
      },
      restore: async () => {
        calls.push('restore');
        await Promise.resolve();
        return options.restore ? options.restore() : true;
      },
    },
    restoreFirst: options.restoreFirst ?? false,
    engine: {
      translate: async (_from, _to, texts, html, signal) => {
        const call = { texts, html, signal };
        engineCalls.push(call);
        await Promise.resolve();
        return options.engine
          ? options.engine(call)
          : { ok: true, texts: texts.map((text) => english(text)) };
      },
      close: () => undefined,
    },
    check: options.check ?? null,
    checkOn: options.checkOn ?? (() => true),
    doubtful: options.doubtful ?? ((pairs) => pairs.map((_pair, at) => at)),
    takeCheck: () => {
      if (checksLeft <= 0) return false;
      checksLeft -= 1;
      return true;
    },
    timers: clock.timers,
    signal: controller.signal,
    progress: (counts) => progress.push(counts),
  };
  return {
    deps,
    clock,
    controller,
    applied,
    calls,
    engineCalls,
    progress,
    collectCalls: () => collectCalls,
    last: () => progress.at(-1),
  };
}

describe('the plan of a collect’s worth', () => {
  it('sends one text and no element as plain, and a unit with elements as markup', () => {
    const { plans, asks } = planUnits([
      unit(1, 'Hallo Welt'),
      unit(2, 'Das ist ', 1, 'ein Haus', -1, '.'),
    ]);
    expect(plans.map((plan) => plan.mode)).toEqual(['plain', 'markup']);
    expect(asks).toEqual([
      { html: false, text: 'Hallo Welt' },
      { html: true, text: 'Das ist <span x="1">ein Haus</span>.' },
    ]);
  });

  it('sends a unit that cannot be encoded text by text, each text without its white space', () => {
    // Two texts side by side cannot be encoded.
    const { plans, asks } = planUnits([unit(3, 'Hallo ', ' ', 1, ' Welt', -1)]);
    expect(plans).toEqual([
      {
        mode: 'texts',
        unit: unit(3, 'Hallo ', ' ', 1, ' Welt', -1),
        pieces: [
          { text: { lead: '', core: 'Hallo', trail: ' ' }, ask: 0 },
          { text: { lead: ' ', core: '', trail: '' }, ask: null },
          { text: { lead: ' ', core: 'Welt', trail: '' }, ask: 1 },
        ],
      },
    ]);
    expect(asks).toEqual([
      { html: false, text: 'Hallo' },
      { html: false, text: 'Welt' },
    ]);
  });

  it('keeps white space aside at the start and the end of a text, and nowhere else', () => {
    expect(aside(' \u00a0Hallo  Welt\n')).toEqual({
      lead: ' \u00a0',
      core: 'Hallo  Welt',
      trail: '\n',
    });
    expect(aside('   ')).toEqual({ lead: '   ', core: '', trail: '' });
    expect(aside('')).toEqual({ lead: '', core: '', trail: '' });
    expect(planUnits([unit(1, '  Haus ')]).asks).toEqual([{ html: false, text: 'Haus' }]);
  });

  it('sends markup up to MAX_TEXT_LENGTH, and text by text past it', () => {
    const wrap = '<span x="1"></span>'.length;
    const fits = 'a'.repeat(MAX_TEXT_LENGTH - wrap);
    expect(planUnits([unit(1, 1, fits, -1)]).plans[0]?.mode).toBe('markup');
    const over = `${fits}a`;
    const { plans, asks } = planUnits([unit(1, 1, over, -1)]);
    expect(plans[0]?.mode).toBe('texts');
    expect(asks).toEqual([{ html: false, text: over }]);
  });

  it('sends no text longer than MAX_TEXT_LENGTH, as it is sent: its unit stays as it is', () => {
    const edge = 'a'.repeat(MAX_TEXT_LENGTH);
    // Measured without the white space that is kept aside.
    expect(planUnits([unit(1, ` ${edge} `)])).toMatchObject({
      asks: [{ html: false, text: edge }],
      cut: false,
    });
    expect(planUnits([unit(1, `${edge}a`)])).toEqual({ plans: [], asks: [], cut: true });
    // Text by text, one long text keeps the whole unit as it is.
    expect(planUnits([unit(2, 'Hallo', 1, `${edge}a`, -1, ' ')])).toEqual({
      plans: [],
      asks: [],
      cut: true,
    });
  });

  it('sends nothing for a unit of white space alone', () => {
    expect(planUnits([unit(1, '  '), unit(2, ' ', ' ')])).toEqual({
      plans: [],
      asks: [],
      cut: false,
    });
  });
});

describe('batches', () => {
  const plain = (text: string) => ({ html: false, text });
  const markup = (text: string) => ({ html: true, text });

  it('holds at most MAX_BATCH_TEXTS texts', () => {
    const sixteen = Array.from({ length: MAX_BATCH_TEXTS }, () => plain('a'));
    expect(batchesOf(sixteen)).toHaveLength(1);
    expect(batchesOf([...sixteen, plain('a')]).map((batch) => batch.length)).toEqual([
      MAX_BATCH_TEXTS,
      1,
    ]);
  });

  it('holds at most MAX_BATCH_LENGTH characters', () => {
    const half = 'a'.repeat(MAX_BATCH_LENGTH / 2);
    expect(batchesOf([plain(half), plain(half)])).toEqual([[0, 1]]);
    expect(batchesOf([plain(half), plain(`${half}a`)])).toEqual([[0], [1]]);
  });

  it('keeps plain and markup apart, in the order of their first text', () => {
    expect(batchesOf([plain('a'), markup('b'), plain('c'), markup('d')])).toEqual([
      [0, 2],
      [1, 3],
    ]);
    expect(batchesOf([markup('a'), plain('b')])).toEqual([[0], [1]]);
  });
});

describe('one tab’s run', () => {
  it('collects until done, translates and writes each batch’s worth, and counts', async () => {
    const run = setup({
      collects: [
        collected([unit(1, 'Hallo Welt'), unit(2, 'Das ist ', 1, 'ein Haus', -1, '.')]),
        collected([unit(3, 'Katze')], true),
      ],
    });
    const ended = await runTabJob(run.deps);
    expect(ended).toEqual({ kind: 'translated', partial: false });
    expect(run.applied).toEqual([
      [{ id: 1, texts: ['hello world'] }],
      [{ id: 2, texts: ['the is ', 'a house', '.'] }],
      [{ id: 3, texts: ['cat'] }],
    ]);
    // Plain and markup in calls of their own.
    expect(run.engineCalls.map((call) => [call.html, call.texts])).toEqual([
      [false, ['Hallo Welt']],
      [true, ['Das ist <span x="1">ein Haus</span>.']],
      [false, ['Katze']],
    ]);
    expect(run.progress).toContainEqual({
      done: 0,
      total: 2,
      partial: false,
      checked: 0,
      changed: 0,
    });
    expect(run.progress).toContainEqual({
      done: 2,
      total: 3,
      partial: false,
      checked: 0,
      changed: 0,
    });
    expect(run.last()).toEqual({ done: 3, total: 3, partial: false, checked: 0, changed: 0 });
  });

  it('counts only the units the page wrote', async () => {
    const run = setup({
      collects: [collected([unit(1, 'Hallo'), unit(2, 'Welt')], true)],
      apply: () => ({ written: 1, lost: 1 }),
    });
    await runTabJob(run.deps);
    expect(run.last()).toMatchObject({ done: 1, total: 2 });
  });

  it('sends a unit whose markup comes back otherwise again, text by text', async () => {
    const run = setup({
      collects: [
        collected([unit(1, 'Das ist ', 1, 'ein Haus', -1, ' und ', 2, 'Katze', -2)], true),
      ],
      engine: ({ texts, html }) =>
        html
          ? // The tags in another order.
            { ok: true, texts: ['<span x="2">cat</span> and <span x="1">a house</span>'] }
          : { ok: true, texts: texts.map((text) => english(text)) },
    });
    await runTabJob(run.deps);
    expect(run.engineCalls.map((call) => [call.html, call.texts])).toEqual([
      [true, ['Das ist <span x="1">ein Haus</span> und <span x="2">Katze</span>']],
      [false, ['Das ist', 'ein Haus', 'und', 'Katze']],
    ]);
    expect(run.applied).toEqual([[{ id: 1, texts: ['the is ', 'a house', ' and ', 'cat'] }]]);
  });

  it('writes no unit whose text is too long, sends it nowhere, and counts the page as read in part', async () => {
    const long = 'a'.repeat(MAX_TEXT_LENGTH + 1);
    const run = setup({ collects: [collected([unit(1, long), unit(2, 'Haus')], true)] });
    expect(await runTabJob(run.deps)).toEqual({ kind: 'translated', partial: true });
    expect(run.engineCalls.flatMap((call) => call.texts)).toEqual(['Haus']);
    expect(run.applied).toEqual([[{ id: 2, texts: ['house'] }]]);
    expect(run.last()).toMatchObject({ done: 1, total: 2, partial: true });
  });

  it('puts each text’s white space back round its translation, and writes white space alone as it was', async () => {
    const run = setup({
      collects: [collected([unit(1, ' Hallo '), unit(2, 'Das ', ' ', 1, ' Haus', -1)], true)],
    });
    await runTabJob(run.deps);
    expect(run.engineCalls.flatMap((call) => call.texts)).toEqual(['Hallo', 'Das', 'Haus']);
    expect(run.applied).toEqual([
      [
        { id: 1, texts: [' hello '] },
        { id: 2, texts: ['the ', ' ', ' house'] },
      ],
    ]);
  });

  it('cuts a collect’s worth into batches within the engine’s limits', async () => {
    const units = Array.from({ length: MAX_BATCH_TEXTS + 1 }, (_, at) => unit(at + 1, 'Haus'));
    const run = setup({ collects: [collected(units, true)] });
    await runTabJob(run.deps);
    expect(run.engineCalls.map((call) => call.texts.length)).toEqual([MAX_BATCH_TEXTS, 1]);
    expect(run.applied.map((writes) => writes.length)).toEqual([MAX_BATCH_TEXTS, 1]);
  });

  it('says partial when the page does, and only then', async () => {
    const run = setup({
      collects: [collected([unit(1, 'Haus')], false, true), collected([], true)],
    });
    expect(await runTabJob(run.deps)).toEqual({ kind: 'translated', partial: true });
    const whole = setup();
    expect(await runTabJob(whole.deps)).toEqual({ kind: 'translated', partial: false });
  });

  it('ends at once on a page with nothing to translate', async () => {
    const run = setup({ collects: [collected([], true)] });
    expect(await runTabJob(run.deps)).toEqual({ kind: 'translated', partial: false });
    expect(run.engineCalls).toEqual([]);
    expect(run.applied).toEqual([]);
  });
});

describe('a run after a run that failed', () => {
  it('begins with a restore, and reads the page only once the page has said it put everything back', async () => {
    const run = setup({ restoreFirst: true });
    expect(await runTabJob(run.deps)).toEqual({ kind: 'translated', partial: false });
    expect(run.calls).toEqual(['restore', 'collect', 'apply']);
  });

  it('asks the restore again, and goes on once it is answered', async () => {
    let answers = 0;
    const run = setup({ restoreFirst: true, restore: () => ++answers === PAGE_TRIES });
    const ended = runTabJob(run.deps);
    for (let i = 0; i < PAGE_TRIES; i += 1) {
      await settle();
      run.clock.fire();
    }
    expect(await ended).toEqual({ kind: 'translated', partial: false });
    expect(run.calls.slice(0, PAGE_TRIES + 1)).toEqual([
      ...Array.from({ length: PAGE_TRIES }, () => 'restore'),
      'collect',
    ]);
  });

  it('is failed with page when the page never says it put everything back', async () => {
    const run = setup({ restoreFirst: true, restore: () => false });
    const ended = runTabJob(run.deps);
    for (let i = 0; i < PAGE_TRIES; i += 1) {
      await settle();
      run.clock.fire();
    }
    expect(await ended).toEqual({ kind: 'failed', problem: 'page' });
    expect(run.calls).toEqual(Array.from({ length: PAGE_TRIES }, () => 'restore'));
  });

  it('does not begin with a restore otherwise', async () => {
    const run = setup();
    await runTabJob(run.deps);
    expect(run.calls).toEqual(['collect', 'apply']);
  });

  it('ends at a stop while the restore is asked', async () => {
    const run = setup({ restoreFirst: true, restore: () => new Promise<boolean>(() => undefined) });
    const ended = runTabJob(run.deps);
    await settle();
    run.controller.abort();
    expect(await ended).toEqual({ kind: 'stopped' });
    expect(run.calls).toEqual(['restore']);
  });
});

describe('a collect’s worth in more than one engine call', () => {
  /** An engine that answers each call when it is told to, in English. */
  function heldEngine() {
    const waiting: (() => void)[] = [];
    return {
      engine: (call: EngineCall): Promise<EngineAnswer> =>
        new Promise((resolve) => {
          waiting.push(() => {
            resolve({ ok: true, texts: call.texts.map((text) => english(text)) });
          });
        }),
      answer: async () => {
        waiting.shift()?.();
        await settle();
      },
      waiting: () => waiting.length,
    };
  }
  const many = (count: number, from = 1): Unit[] =>
    Array.from({ length: count }, (_, at) => unit(from + at, 'Haus'));

  it('writes the units of each batch as it comes back, and counts them then', async () => {
    const engine = heldEngine();
    const run = setup({
      collects: [collected(many(MAX_BATCH_TEXTS + 1), true)],
      engine: engine.engine,
    });
    const ended = runTabJob(run.deps);
    await settle();
    expect(run.applied).toEqual([]);
    await engine.answer();
    expect(run.applied).toHaveLength(1);
    expect(run.applied[0]?.map((write) => write.id)).toEqual(
      many(MAX_BATCH_TEXTS).map((u) => u.id),
    );
    // While the next batch is still out, the popup can say how far the run has got.
    expect(engine.waiting()).toBe(1);
    expect(run.last()).toMatchObject({ done: MAX_BATCH_TEXTS, total: MAX_BATCH_TEXTS + 1 });
    await engine.answer();
    expect(run.applied.map((writes) => writes.map((write) => write.id))).toEqual([
      many(MAX_BATCH_TEXTS).map((u) => u.id),
      [MAX_BATCH_TEXTS + 1],
    ]);
    expect(await ended).toEqual({ kind: 'translated', partial: false });
    expect(run.last()).toMatchObject({ done: MAX_BATCH_TEXTS + 1, total: MAX_BATCH_TEXTS + 1 });
  });

  it('writes a unit whose texts go in two engine calls whole, once its last text is back', async () => {
    const engine = heldEngine();
    // Its first text fills the first batch, its last goes in the second.
    const split = unit(MAX_BATCH_TEXTS, 'Hallo ', ' ', 1, ' Welt', -1);
    const run = setup({
      collects: [collected([...many(MAX_BATCH_TEXTS - 1), split], true)],
      engine: engine.engine,
    });
    const ended = runTabJob(run.deps);
    await settle();
    await engine.answer();
    expect(run.applied).toEqual([
      many(MAX_BATCH_TEXTS - 1).map((u) => ({ id: u.id, texts: ['house'] })),
    ]);
    await engine.answer();
    expect(run.applied.at(-1)).toEqual([{ id: MAX_BATCH_TEXTS, texts: ['hello ', ' ', ' world'] }]);
    expect(await ended).toEqual({ kind: 'translated', partial: false });
  });

  it('writes the units a batch finished in the page’s order', async () => {
    const engine = heldEngine();
    const run = setup({
      collects: [
        collected([unit(1, 'Hallo'), unit(2, 'Das ist ', 1, 'Haus', -1), unit(3, 'Welt')], true),
      ],
      engine: engine.engine,
    });
    const ended = runTabJob(run.deps);
    await settle();
    // The plain batch holds the first and the third unit; the markup batch the second.
    await engine.answer();
    expect(run.applied).toEqual([
      [
        { id: 1, texts: ['hello'] },
        { id: 3, texts: ['world'] },
      ],
    ]);
    await engine.answer();
    expect(run.applied.at(-1)).toEqual([{ id: 2, texts: ['the is ', 'house'] }]);
    await ended;
  });

  it('offers the sentences of each write to the check before the next batch is back', async () => {
    const engine = heldEngine();
    const asked: string[] = [];
    const run = setup({
      collects: [collected(many(MAX_BATCH_TEXTS + 1), true)],
      engine: engine.engine,
      check: (request) => {
        asked.push(request.source);
        return new Promise<CheckVerdict | null>(() => undefined);
      },
      doubtful: () => [0],
    });
    const ended = runTabJob(run.deps);
    await settle();
    await engine.answer();
    expect(engine.waiting()).toBe(1);
    expect(asked).toEqual(['Haus']);
    await engine.answer();
    await ended;
  });

  it('keeps what earlier batches wrote when a later one fails', async () => {
    let calls = 0;
    const run = setup({
      collects: [collected(many(MAX_BATCH_TEXTS + 1), true)],
      engine: ({ texts }) => {
        calls += 1;
        return calls === 1
          ? { ok: true, texts: texts.map((text) => english(text)) }
          : { ok: false, why: 'engine' };
      },
    });
    expect(await runTabJob(run.deps)).toEqual({ kind: 'failed', problem: 'engine' });
    expect(run.applied).toHaveLength(1);
    expect(run.last()).toMatchObject({ done: MAX_BATCH_TEXTS, total: MAX_BATCH_TEXTS + 1 });
  });
});

describe('the engine fails', () => {
  it.each([
    ['files', 'files'],
    ['engine', 'engine'],
    // `stopped` that this run did not ask for is the engine's own end.
    ['stopped', 'engine'],
  ] as const)('answering %s is failed with %s, and nothing is written', async (why, problem) => {
    const run = setup({ engine: () => ({ ok: false, why }) });
    expect(await runTabJob(run.deps)).toEqual({ kind: 'failed', problem });
    expect(run.applied).toEqual([]);
  });

  it('answering as many texts as were not sent is failed with engine', async () => {
    const run = setup({ engine: () => ({ ok: true, texts: ['a', 'b'] }) });
    expect(await runTabJob(run.deps)).toEqual({ kind: 'failed', problem: 'engine' });
  });

  it('rejecting, which the client never does, is failed with engine', async () => {
    const run = setup({ engine: () => Promise.reject(new Error('no')) });
    expect(await runTabJob(run.deps)).toEqual({ kind: 'failed', problem: 'engine' });
  });
});

describe('the page answers null', () => {
  it('is asked again after a pause, and is failed with page the third time running', async () => {
    const run = setup({ collects: [null, null, null] });
    const ended = runTabJob(run.deps);
    await settle();
    expect(run.collectCalls()).toBe(1);
    expect(run.clock.delays()).toEqual([PAGE_RETRY_MS]);
    run.clock.fire();
    await settle();
    expect(run.collectCalls()).toBe(2);
    run.clock.fire();
    await settle();
    expect(run.collectCalls()).toBe(PAGE_TRIES);
    expect(await ended).toEqual({ kind: 'failed', problem: 'page' });
  });

  it('counts only answers running: one that comes between starts the count again', async () => {
    const run = setup({
      collects: [null, null, collected([unit(1, 'Haus')]), null, null, collected([], true)],
    });
    const ended = runTabJob(run.deps);
    for (let i = 0; i < 6; i += 1) {
      await settle();
      run.clock.fire();
    }
    expect(await ended).toEqual({ kind: 'translated', partial: false });
  });

  it('sends the same writes again when apply answers null', async () => {
    let answers = 0;
    const run = setup({
      apply: () => (++answers < PAGE_TRIES ? null : { written: 1, lost: 0 }),
    });
    const ended = runTabJob(run.deps);
    for (let i = 0; i < PAGE_TRIES; i += 1) {
      await settle();
      run.clock.fire();
    }
    expect(await ended).toEqual({ kind: 'translated', partial: false });
    expect(run.applied).toEqual(
      Array.from({ length: PAGE_TRIES }, () => [{ id: 1, texts: ['hello world'] }]),
    );
    expect(run.last()).toMatchObject({ done: 1 });
  });

  it('counts an apply that answers null like a collect', async () => {
    const run = setup({ apply: () => null });
    const ended = runTabJob(run.deps);
    for (let i = 0; i < PAGE_TRIES; i += 1) {
      await settle();
      run.clock.fire();
    }
    expect(await ended).toEqual({ kind: 'failed', problem: 'page' });
    expect(run.applied).toHaveLength(PAGE_TRIES);
  });

  it('calls collect again when it gives nothing and is not done', async () => {
    const run = setup({
      collects: [collected([]), collected([]), collected([]), collected([unit(1, 'Haus')], true)],
    });
    expect(await runTabJob(run.deps)).toEqual({ kind: 'translated', partial: false });
    expect(run.collectCalls()).toBe(4);
    expect(run.applied).toEqual([[{ id: 1, texts: ['house'] }]]);
  });

  it(`calls collect ${MAX_COLLECTS} times at most, and then counts the page as read in part`, async () => {
    const run = setup({ collects: Array.from({ length: MAX_COLLECTS + 1 }, () => collected([])) });
    expect(await runTabJob(run.deps)).toEqual({ kind: 'translated', partial: true });
    expect(run.collectCalls()).toBe(MAX_COLLECTS);
    expect(run.last()).toMatchObject({ partial: true });
    const last = setup({
      collects: [
        ...Array.from({ length: MAX_COLLECTS - 1 }, () => collected([])),
        collected([unit(1, 'Haus')], true),
      ],
    });
    expect(await runTabJob(last.deps)).toEqual({ kind: 'translated', partial: false });
  });

  it('counts a null that comes at the last collect it may make, and asks no more', async () => {
    const run = setup({
      collects: [...Array.from({ length: MAX_COLLECTS - 1 }, () => collected([])), null, null],
    });
    const ended = runTabJob(run.deps);
    for (let i = 0; i < 4; i += 1) {
      await settle();
      run.clock.fire();
    }
    expect(await ended).toEqual({ kind: 'translated', partial: true });
    expect(run.collectCalls()).toBe(MAX_COLLECTS);
  });
});

describe('a stop', () => {
  it('in mid-run sends no further engine call and no apply', async () => {
    let release: (answer: EngineAnswer) => void = () => undefined;
    const run = setup({
      collects: [collected([unit(1, 'Haus')]), collected([unit(2, 'Katze')], true)],
      engine: ({ texts }) =>
        new Promise<EngineAnswer>((resolve) => {
          release = () => resolve({ ok: true, texts: texts.map((text) => english(text)) });
        }),
    });
    const ended = runTabJob(run.deps);
    await settle();
    expect(run.engineCalls).toHaveLength(1);
    expect(run.engineCalls[0]?.signal).toBe(run.controller.signal);
    run.controller.abort();
    expect(await ended).toEqual({ kind: 'stopped' });
    release({ ok: true, texts: ['house'] });
    await settle();
    expect(run.engineCalls).toHaveLength(1);
    expect(run.applied).toEqual([]);
  });

  it('while the page is asked again ends the wait', async () => {
    const run = setup({ collects: [null] });
    const ended = runTabJob(run.deps);
    await settle();
    expect(run.clock.delays()).toEqual([PAGE_RETRY_MS]);
    run.controller.abort();
    expect(await ended).toEqual({ kind: 'stopped' });
    expect(run.clock.delays()).toEqual([]);
    expect(run.collectCalls()).toBe(1);
  });

  it('answered stopped by the engine is no failure', async () => {
    const run = setup({
      engine: () => {
        run.controller.abort();
        return { ok: false, why: 'stopped' };
      },
    });
    expect(await runTabJob(run.deps)).toEqual({ kind: 'stopped' });
  });
});

describe('the check', () => {
  /** A check that answers when it is told to, and writes down what it was asked. */
  function fakeCheck() {
    const asked: { readonly source: string; readonly translation: string; readonly id: number }[] =
      [];
    const answers: ((verdict: CheckVerdict | null) => void)[] = [];
    let open = 0;
    let most = 0;
    const check: Check = (request, signal) => {
      asked.push({
        source: request.source,
        translation: request.translation,
        id: request.webContentsId,
      });
      expect(request.from).toBe('de');
      expect(request.to).toBe('en');
      expect(signal.aborted).toBe(false);
      open += 1;
      most = Math.max(most, open);
      return new Promise((resolve) => {
        answers.push((verdict) => {
          open -= 1;
          resolve(verdict);
        });
      });
    };
    return {
      check,
      asked,
      most: () => most,
      answer: (verdict: CheckVerdict | null) => answers.shift()?.(verdict),
    };
  }

  it('asks about the doubtful plain sentences of a written batch, one after another', async () => {
    const model = fakeCheck();
    const doubtful = vi.fn<Doubtful>(() => [0, 2]);
    const run = setup({
      collects: [
        collected(
          [
            unit(1, 'Hallo'),
            unit(2, 'Das ist ', 1, 'Haus', -1),
            unit(3, 'Welt'),
            unit(4, ' Katze '),
          ],
          true,
        ),
      ],
      check: model.check,
      doubtful,
    });
    expect(await runTabJob(run.deps)).toEqual({ kind: 'translated', partial: false });
    // Only the plain units, as sources with their translations.
    expect(doubtful).toHaveBeenCalledWith(
      [
        { source: 'Hallo', translation: 'hello' },
        { source: 'Welt', translation: 'world' },
        { source: 'Katze', translation: 'cat' },
      ],
      'de',
      'en',
    );
    await settle();
    expect(model.asked).toEqual([{ source: 'Hallo', translation: 'hello', id: 7 }]);
    model.answer({ ok: true });
    await settle();
    expect(model.asked).toHaveLength(2);
    expect(model.asked[1]).toEqual({ source: 'Katze', translation: 'cat', id: 7 });
    expect(run.last()).toMatchObject({ checked: 1, changed: 0 });
    model.answer({ ok: false, better: 'kitten' });
    await settle();
    expect(model.most()).toBe(1);
    // The correction is written like any other text, and counted once the page has written it.
    expect(run.applied.at(-1)).toEqual([{ id: 4, texts: [' kitten '] }]);
    expect(run.last()).toEqual({ done: 4, total: 4, partial: false, checked: 2, changed: 1 });
  });

  it('counts no verdict that did not come, and no correction the page did not write', async () => {
    const model = fakeCheck();
    const run = setup({
      collects: [collected([unit(1, 'Hallo'), unit(2, 'Welt')], true)],
      check: model.check,
      apply: (writes) => ({
        written: writes[0]?.texts[0] === 'kitten' ? 0 : writes.length,
        lost: 0,
      }),
    });
    await runTabJob(run.deps);
    await settle();
    model.answer(null);
    await settle();
    model.answer({ ok: false, better: 'kitten' });
    await settle();
    expect(run.last()).toMatchObject({ checked: 1, changed: 0 });
  });

  it('queues the sentences of a later batch behind those already waiting', async () => {
    const model = fakeCheck();
    const run = setup({
      collects: [collected([unit(1, 'Hallo')]), collected([unit(2, 'Welt')], true)],
      check: model.check,
    });
    await runTabJob(run.deps);
    await settle();
    expect(model.asked.map((asked) => asked.source)).toEqual(['Hallo']);
    model.answer({ ok: true });
    await settle();
    expect(model.asked.map((asked) => asked.source)).toEqual(['Hallo', 'Welt']);
    expect(model.most()).toBe(1);
  });

  it('asks nothing without a check, or with its switch off', async () => {
    const doubtful = vi.fn<Doubtful>(() => [0]);
    await runTabJob(setup({ check: null, doubtful }).deps);
    const model = fakeCheck();
    await runTabJob(setup({ check: model.check, checkOn: () => false, doubtful }).deps);
    await settle();
    expect(doubtful).not.toHaveBeenCalled();
    expect(model.asked).toEqual([]);
  });

  it('asks the switch again before each sentence', async () => {
    const model = fakeCheck();
    let on = true;
    const run = setup({
      collects: [collected([unit(1, 'Hallo'), unit(2, 'Welt')], true)],
      check: model.check,
      checkOn: () => on,
    });
    await runTabJob(run.deps);
    await settle();
    on = false;
    model.answer({ ok: true });
    await settle();
    expect(model.asked).toHaveLength(1);
  });

  it('sends no more checks than the document has left', async () => {
    const model = fakeCheck();
    const run = setup({
      collects: [collected([unit(1, 'Hallo'), unit(2, 'Welt'), unit(3, 'Haus')], true)],
      check: model.check,
      checksLeft: 2,
    });
    await runTabJob(run.deps);
    for (let i = 0; i < 3; i += 1) {
      await settle();
      model.answer({ ok: true });
    }
    await settle();
    expect(model.asked.map((asked) => asked.source)).toEqual(['Hallo', 'Welt']);
  });

  it('takes no place twice and no place that is not there from the rule', async () => {
    const model = fakeCheck();
    const run = setup({
      collects: [collected([unit(1, 'Hallo'), unit(2, 'Welt')], true)],
      check: model.check,
      doubtful: () => [1, 1, 5, -1, 0.5],
    });
    await runTabJob(run.deps);
    await settle();
    model.answer({ ok: true });
    await settle();
    expect(model.asked.map((asked) => asked.source)).toEqual(['Welt']);
  });

  it('ends with a stop: the sentence under way is not counted, and nothing more is asked or written', async () => {
    const model = fakeCheck();
    const run = setup({
      collects: [collected([unit(1, 'Hallo'), unit(2, 'Welt')], true)],
      check: model.check,
    });
    await runTabJob(run.deps);
    await settle();
    const writes = run.applied.length;
    run.controller.abort();
    model.answer({ ok: false, better: 'hi' });
    await settle();
    expect(model.asked).toHaveLength(1);
    expect(run.applied).toHaveLength(writes);
    expect(run.last()).toMatchObject({ checked: 0, changed: 0 });
  });
});
