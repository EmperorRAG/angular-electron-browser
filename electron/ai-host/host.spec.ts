import { describe, expect, it, vi } from 'vitest';
import type { Engine } from './engine';
import { createScriptedEngine } from './engine-scripted';
import { MAX_SITE_ASKS, callerOf, createHost, phasedEngine, type Host } from './host';
import type { ContextState, ModelBase } from './page-model';
import {
  isFromHost,
  MAX_ASKS,
  MAX_CHECKS,
  type FromHost,
  type FromMain,
  type HostModel,
} from './protocol';

const MODEL: HostModel = { path: '/models/test.gguf', format: 'gemma4', contextTokens: 8192 };
const TIDES = 'https://tides.example';

const Base = function (this: ContextState, initial: ContextState): void {
  this.contextUsage = initial.contextUsage;
  this.contextWindow = initial.contextWindow;
} as unknown as ModelBase;

/** A document, as Electron describes it to the hook. */
const details = (
  frame = 1,
  origin = TIDES,
  tab = 7,
): Record<'webContentsId' | 'renderProcessId', number> &
  Record<'frameToken' | 'securityOrigin', string> => ({
  webContentsId: tab,
  securityOrigin: origin,
  frameToken: frame.toString(16).padStart(32, '0'),
  renderProcessId: 3,
});

const user = (value: string): unknown[] => [{ role: 'user', content: [{ type: 'text', value }] }];

/** Lets everything that is ready to run, run. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** A question of the host's own: may the engine read the file, and has main heard whose text comes next. */
type Own = Extract<FromHost, { type: 'load' | 'busy' }>;
/** What the host says of its engine's loads and unloads. */
type Phase = Extract<FromHost, { type: 'phase' }>;

function setup(engine: Engine = createScriptedEngine({ wait: () => Promise.resolve() })): {
  readonly host: Host;
  /** What the host told main, in order, but for what it said of its engine's loads and unloads. */
  readonly posted: FromHost[];
  /** What it said of those, in order. */
  readonly phases: Phase[];
  /** The kinds of everything it told main, in order. */
  readonly kinds: string[];
  /** The questions of pages that main has not answered. */
  readonly asked: () => Extract<FromHost, { type: 'ask' }>[];
  /**
   * From now on main keeps its answers to the host's own questions back. Until then it says yes to each as it
   * comes, as the main process does.
   */
  readonly hold: () => void;
  /** The host's own questions that main has kept its answer to back, oldest first. */
  readonly own: Own[];
} {
  const posted: FromHost[] = [];
  const phases: Phase[] = [];
  const kinds: string[] = [];
  const own: Own[] = [];
  let holding = false;
  const host: Host = createHost({
    engine,
    Base,
    post: (message) => {
      if (message.type === 'phase') {
        kinds.push(`${message.phase} ${message.done ? 'done' : 'begun'}`);
        phases.push(message);
        return;
      }
      kinds.push(message.type);
      posted.push(message);
      if (message.type !== 'load' && message.type !== 'busy') {
        return;
      }
      if (holding) {
        own.push(message);
      } else {
        // In its own time, as a message between two processes comes.
        queueMicrotask(() => host.receive({ type: 'answer', id: message.id, allowed: true }));
      }
    },
    after: () => () => undefined,
  });
  let answered = 0;
  return {
    host,
    posted,
    phases,
    kinds,
    asked: () => {
      const asks = posted.filter((message) => message.type === 'ask').slice(answered);
      answered += asks.length;
      return asks;
    },
    hold: () => {
      holding = true;
    },
    own,
  };
}

/** A host whose engine runs and that main has named a model to. */
async function running(): Promise<ReturnType<typeof setup>> {
  const made = setup();
  await made.host.start();
  made.host.receive({ type: 'config', model: MODEL });
  // Whatever was in memory is let go of for the model main names. Nothing was: it is over in a moment.
  await settle();
  made.posted.length = 0;
  made.phases.length = 0;
  made.kinds.length = 0;
  return made;
}

/** Answers every question that is with main. */
function answer(made: ReturnType<typeof setup>, allowed: boolean): void {
  for (const ask of made.asked()) {
    made.host.receive({ type: 'answer', id: ask.id, allowed });
  }
}

describe('callerOf', () => {
  it('reads a document as Electron describes it', () => {
    expect(callerOf(details(10))).toEqual({
      webContentsId: 7,
      renderProcessId: 3,
      frameToken: '0000000000000000000000000000000a',
      origin: TIDES,
    });
  });

  it('reads nothing that is not one', () => {
    const wrong: unknown[] = [
      undefined,
      null,
      'tab 7',
      [],
      {},
      { ...details(), webContentsId: -1 },
      { ...details(), webContentsId: '7' },
      { ...details(), renderProcessId: 1.5 },
      { ...details(), frameToken: 'not a token' },
      { ...details(), frameToken: undefined },
      { ...details(), securityOrigin: '' },
      { ...details(), securityOrigin: 'a'.repeat(5000) },
    ];
    for (const each of wrong) {
      expect(callerOf(each), JSON.stringify(each)).toBeNull();
    }
  });
});

describe('an engine that says when it sets about a model’s file', () => {
  /** An engine whose every call is noted, and whose load and unload end when the test says so. */
  function noted(): {
    readonly engine: Engine;
    readonly said: string[];
    readonly end: (how?: Error) => void;
  } {
    const said: string[] = [];
    let ending: { resolve: () => void; reject: (why: Error) => void } | null = null;
    const held = (what: string) => (): Promise<void> => {
      said.push(what);
      return new Promise<void>((resolve, reject) => {
        ending = { resolve, reject };
      });
    };
    const inner: Engine = {
      start: () => Promise.resolve('cpu'),
      load: held('engine loads'),
      unload: held('engine unloads'),
      count: () => Promise.resolve(7),
      ordinary: (text) => Promise.resolve(text === 'plain'),
      generate: () => Promise.resolve({ text: 'Yes.', stop: 'done' }),
      progress: () => 41,
    };
    return {
      engine: phasedEngine(inner, (message) => {
        said.push(message.type === 'phase' ? `${message.phase} ${message.done}` : message.type);
      }),
      said,
      end: (how) => (how ? ending?.reject(how) : ending?.resolve()),
    };
  }

  it('says so before the engine reads the file, and that it is done once the engine is', async () => {
    const { engine, said, end } = noted();
    const loading = engine.load(MODEL);
    await settle();
    expect(said).toEqual(['load false', 'engine loads']);
    end();
    await loading;
    expect(said).toEqual(['load false', 'engine loads', 'load true']);
  });

  it('says the same of letting go of a model', async () => {
    const { engine, said, end } = noted();
    const letting = engine.unload();
    await settle();
    expect(said).toEqual(['unload false', 'engine unloads']);
    end();
    await letting;
    expect(said).toEqual(['unload false', 'engine unloads', 'unload true']);
  });

  it('says that it is done when the engine failed, and fails as the engine did', async () => {
    const { engine, said, end } = noted();
    const loading = engine.load(MODEL);
    await settle();
    end(new Error('no model'));
    await expect(loading).rejects.toThrow('no model');
    expect(said).toEqual(['load false', 'engine loads', 'load true']);
  });

  it('is the engine in everything else, and says nothing for it', async () => {
    const { engine, said } = noted();
    await expect(engine.start()).resolves.toBe('cpu');
    await expect(engine.count([])).resolves.toBe(7);
    await expect(
      engine.generate([], {
        conversation: 1,
        signal: new AbortController().signal,
        schema: null,
        maxTokens: 8,
        prefix: '',
        onText: () => undefined,
        greedy: false,
      }),
    ).resolves.toEqual({ text: 'Yes.', stop: 'done' });
    await expect(engine.ordinary('plain')).resolves.toBe(true);
    await expect(engine.ordinary('<|turn>')).resolves.toBe(false);
    expect(engine.progress()).toBe(41);
    expect(said).toEqual([]);
  });
});

describe('the host', () => {
  it('says that it listens, then how its engine fares', async () => {
    const { host, posted } = setup();
    await host.start();
    expect(posted).toEqual([
      { type: 'ready' },
      { type: 'engine', state: 'ready', device: 'scripted' },
    ]);
    expect(posted.every(isFromHost)).toBe(true);
  });

  it('says so when its engine cannot run here, and answers nobody', async () => {
    const scripted = createScriptedEngine();
    const { host, posted, asked } = setup({
      ...scripted,
      start: () => Promise.reject(new Error('no binary for this computer')),
    });
    await host.start();
    expect(posted).toEqual([
      { type: 'ready' },
      { type: 'engine', state: 'failed', problem: 'native' },
    ]);
    host.receive({ type: 'config', model: MODEL });
    const PageModel = host.modelFor(details());
    await expect(PageModel?.availability({})).resolves.toBe('unavailable');
    expect(asked()).toEqual([]);
  });

  it('keeps the name of what the engine computes on short', async () => {
    const scripted = createScriptedEngine();
    const long = setup({ ...scripted, start: () => Promise.resolve('m'.repeat(500)) });
    await long.host.start();
    expect(long.posted[1]).toEqual({ type: 'engine', state: 'ready', device: 'm'.repeat(64) });
    const none = setup({ ...scripted, start: () => Promise.resolve('') });
    await none.host.start();
    expect(none.posted[1]).toEqual({ type: 'engine', state: 'ready', device: 'unknown' });
    expect([...long.posted, ...none.posted].every(isFromHost)).toBe(true);
  });

  it('uses the model main named before the engine was ready, once it is', async () => {
    const made = setup();
    made.host.receive({ type: 'config', model: MODEL });
    const PageModel = made.host.modelFor(details());
    await expect(PageModel?.availability({})).resolves.toBe('unavailable');
    await made.host.start();
    const asking = PageModel?.availability({});
    await settle();
    answer(made, true);
    await expect(asking).resolves.toBe('available');
  });

  it('turns away a document it cannot read the description of', async () => {
    const { host } = await running();
    expect(host.modelFor({ ...details(), frameToken: 'x' })).toBeNull();
    expect(host.modelFor(undefined)).toBeNull();
  });

  it('asks main before a page is told that the model is there', async () => {
    const made = await running();
    const asking = made.host.modelFor(details())?.availability({});
    await settle();
    expect(made.posted).toEqual([
      {
        type: 'ask',
        id: 1,
        op: 'availability',
        caller: {
          webContentsId: 7,
          renderProcessId: 3,
          frameToken: '00000000000000000000000000000001',
          origin: TIDES,
        },
      },
    ]);
    expect(made.posted.every(isFromHost)).toBe(true);
    answer(made, false);
    await expect(asking).resolves.toBe('unavailable');
  });

  it('asks main before a conversation starts, and names the site while the engine reads its text', async () => {
    const made = await running();
    const PageModel = made.host.modelFor(details());
    const making = PageModel?.create({});
    await settle();
    expect(made.posted.map((message) => message.type)).toEqual(['ask']);
    answer(made, true);
    const model = await making;
    made.posted.length = 0;

    const stream = await model?.prompt(user('Is the tide in?'), {});
    const chunks: string[] = [];
    for await (const chunk of stream ?? []) {
      chunks.push(chunk);
    }
    expect(chunks.join('')).toBe('Echo: Is the tide in?');
    // The fourth question: after the page's, the one about the file and the one before the conversation was
    // counted.
    expect(made.posted).toEqual([{ type: 'busy', id: 4, origin: TIDES }, { type: 'idle' }]);
    expect(made.posted.every(isFromHost)).toBe(true);
  });

  it('asks main before the engine reads the model’s file, and reads nothing until main answers', async () => {
    const scripted = createScriptedEngine({ wait: () => Promise.resolve() });
    const made = setup(scripted);
    const load = vi.spyOn(scripted, 'load');
    await made.host.start();
    made.host.receive({ type: 'config', model: MODEL });
    made.posted.length = 0;
    made.hold();
    let done = false;
    const making = made.host
      .modelFor(details())
      ?.create({})
      .finally(() => {
        done = true;
      });
    await settle();
    answer(made, true);
    await settle();
    expect(made.posted.map((message) => message.type)).toEqual(['ask', 'load']);
    expect(made.posted.every(isFromHost)).toBe(true);
    expect(load).not.toHaveBeenCalled();
    expect(done).toBe(false);

    // Main has looked at the file: it is the checked one.
    const [question] = made.own.splice(0);
    made.host.receive({ type: 'answer', id: question?.id ?? 0, allowed: true });
    await settle();
    expect(load).toHaveBeenCalledWith(MODEL);
    // Now the host says whose text comes next, and waits again.
    expect(made.own.map((message) => message.type)).toEqual(['busy']);
    expect(done).toBe(false);
    made.host.receive({ type: 'answer', id: made.own[0]?.id ?? 0, allowed: true });
    await expect(making).resolves.toBeDefined();
  });

  it('reads no file that main says is not the checked one', async () => {
    const scripted = createScriptedEngine({ wait: () => Promise.resolve() });
    const made = setup(scripted);
    const load = vi.spyOn(scripted, 'load');
    await made.host.start();
    made.host.receive({ type: 'config', model: MODEL });
    made.posted.length = 0;
    made.hold();
    const making = made.host.modelFor(details())?.create({});
    await settle();
    answer(made, true);
    await settle();
    made.host.receive({ type: 'answer', id: made.own[0]?.id ?? 0, allowed: false });
    await expect(making).rejects.toThrow(/^ai-host: unavailable$/);
    expect(load).not.toHaveBeenCalled();
    // Main knows about the file. The host does not say that its engine failed, and names no site.
    expect(made.posted.map((message) => message.type)).toEqual(['ask', 'load']);
  });

  it('gives the engine none of a site’s text until main has answered that it heard whose it is', async () => {
    const scripted = createScriptedEngine({ wait: () => Promise.resolve() });
    const made = setup(scripted);
    await made.host.start();
    made.host.receive({ type: 'config', model: MODEL });
    const making = made.host.modelFor(details())?.create({});
    await settle();
    answer(made, true);
    const model = await making;
    const count = vi.spyOn(scripted, 'count');
    const generate = vi.spyOn(scripted, 'generate');
    made.posted.length = 0;
    made.hold();

    const stream = await model?.prompt(user('Is the tide in?'), {});
    await settle();
    expect(made.posted).toEqual([
      { type: 'busy', id: expect.any(Number) as number, origin: TIDES },
    ]);
    expect(count).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();

    // Whatever main answers, it has heard.
    made.host.receive({ type: 'answer', id: made.own[0]?.id ?? 0, allowed: false });
    const chunks: string[] = [];
    for await (const chunk of stream ?? []) {
      chunks.push(chunk);
    }
    expect(chunks.join('')).toBe('Echo: Is the tide in?');
    expect(made.posted.at(-1)).toEqual({ type: 'idle' });
  });

  it('answers when main asks whether it is there, with how far the engine has got', async () => {
    const made = await running();
    made.host.receive({ type: 'ping' });
    expect(made.posted).toEqual([{ type: 'pong', progress: 0 }]);
    // An answer is written: five pieces, after the five tokens of what was asked.
    const PageModel = made.host.modelFor(details());
    const created = PageModel?.create({});
    answer(made, true);
    const model = await created;
    const stream = await model?.prompt(user('/words 5'), {});
    for await (const chunk of stream ?? []) {
      void chunk;
    }
    made.posted.length = 0;
    made.host.receive({ type: 'ping' });
    made.host.receive({ type: 'ping' });
    expect(made.posted).toEqual([
      { type: 'pong', progress: 10 },
      { type: 'pong', progress: 10 },
    ]);
    expect(made.posted.every(isFromHost)).toBe(true);
  });

  it('says that the engine has got nowhere when the engine says nothing main would take', async () => {
    const scripted = createScriptedEngine({ wait: () => Promise.resolve() });
    const said: unknown[] = [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, '7', undefined];
    for (const progress of said) {
      const made = setup({ ...scripted, progress: () => progress as number });
      made.host.receive({ type: 'ping' });
      expect(made.posted, String(progress)).toEqual([{ type: 'pong', progress: 0 }]);
    }
    const made = setup({
      ...scripted,
      progress: () => {
        throw new Error('no meter');
      },
    });
    made.host.receive({ type: 'ping' });
    expect(made.posted).toEqual([{ type: 'pong', progress: 0 }]);
    // What an engine does say is passed on as it is.
    const far = setup({ ...scripted, progress: () => Number.MAX_SAFE_INTEGER });
    far.host.receive({ type: 'ping' });
    expect(far.posted).toEqual([{ type: 'pong', progress: Number.MAX_SAFE_INTEGER }]);
  });

  it('refuses the conversation main says no to', async () => {
    const made = await running();
    const making = made.host.modelFor(details())?.create({});
    await settle();
    answer(made, false);
    await expect(making).rejects.toThrow(/^ai-host: refused$/);
  });

  it('tells main that no answer is wanted when the page takes its request back', async () => {
    const made = await running();
    const stop = new AbortController();
    const making = made.host.modelFor(details())?.create({ signal: stop.signal });
    await settle();
    const [ask] = made.asked();
    stop.abort();
    await expect(making).rejects.toThrow(/^ai-host: stopped$/);
    expect(made.posted.at(-1)).toEqual({ type: 'cancel', id: ask?.id });
    // An answer that comes all the same is for nobody.
    made.host.receive({ type: 'answer', id: ask?.id ?? 0, allowed: true });
    made.host.receive({ type: 'answer', id: 999, allowed: true });
  });

  it('gives each question its own number', async () => {
    const made = await running();
    void made.host.modelFor(details(1))?.availability({});
    void made.host.modelFor(details(2))?.availability({});
    await settle();
    expect(made.asked().map((ask) => ask.id)).toEqual([1, 2]);
  });

  /** A site of its own for each number. */
  const site = (at: number): string => `https://site${at}.example`;

  it('answers no by itself once too many questions are with main', async () => {
    const made = await running();
    const waiting = Array.from({ length: MAX_ASKS }, (_, at) =>
      made.host.modelFor(details(at + 1, site(at)))?.availability({}),
    );
    await settle();
    expect(made.asked()).toHaveLength(MAX_ASKS);
    await expect(
      made.host.modelFor(details(MAX_ASKS + 1, site(MAX_ASKS)))?.availability({}),
    ).resolves.toBe('unavailable');
    expect(made.asked()).toEqual([]);
    for (const ask of made.posted.filter((message) => message.type === 'ask')) {
      made.host.receive({ type: 'answer', id: ask.id, allowed: true });
    }
    await expect(Promise.all(waiting)).resolves.toHaveLength(MAX_ASKS);
  });

  it('answers a site no by itself once so many of its questions are with main, and other sites still ask', async () => {
    const made = await running();
    const waiting = Array.from({ length: MAX_SITE_ASKS }, (_, at) =>
      made.host.modelFor(details(at + 1))?.availability({}),
    );
    await settle();
    expect(made.asked()).toHaveLength(MAX_SITE_ASKS);
    await expect(made.host.modelFor(details(MAX_SITE_ASKS + 1))?.availability({})).resolves.toBe(
      'unavailable',
    );
    expect(made.asked()).toEqual([]);

    const other = made.host.modelFor(details(MAX_SITE_ASKS + 2, site(1)))?.availability({});
    await settle();
    expect(made.asked().map((ask) => ask.caller.origin)).toEqual([site(1)]);

    // An answer makes room for the site's next question.
    const [first] = made.posted.filter((message) => message.type === 'ask');
    made.host.receive({ type: 'answer', id: first?.id ?? 0, allowed: true });
    await expect(waiting[0]).resolves.toBe('available');
    void made.host.modelFor(details(MAX_SITE_ASKS + 1))?.availability({});
    await settle();
    expect(made.asked().map((ask) => ask.caller.origin)).toEqual([TIDES]);
    void other;
  });

  it('makes room for a site’s next question when one is taken back', async () => {
    const made = await running();
    const stops = Array.from({ length: MAX_SITE_ASKS }, () => new AbortController());
    // Eight documents of the site, each making as many conversations as a document may.
    const making = stops.map((stop, at) =>
      made.host.modelFor(details(1 + (at % 8)))?.create({ signal: stop.signal }),
    );
    await settle();
    expect(made.asked()).toHaveLength(MAX_SITE_ASKS);
    for (const stop of stops) {
      stop.abort();
    }
    await Promise.allSettled(making);
    const asking = made.host.modelFor(details(9))?.availability({});
    await settle();
    expect(made.asked()).toHaveLength(1);
    void asking;
  });

  it('never turns away a question of its own, however many of the pages’ are with main', async () => {
    const made = await running();
    const making = made.host.modelFor(details(1, site(0)))?.create({});
    for (let at = 1; at < MAX_ASKS; at += 1) {
      void made.host.modelFor(details(at + 1, site(at)))?.availability({});
    }
    await settle();
    const asks = made.asked();
    expect(asks).toHaveLength(MAX_ASKS);
    // Main lets the first page in, and another page's question takes the place that answer left: as many
    // as may be are with main again when the host asks about the file.
    made.host.receive({ type: 'answer', id: asks[0]?.id ?? 0, allowed: true });
    void made.host.modelFor(details(MAX_ASKS + 1, site(MAX_ASKS)))?.availability({});
    await expect(making).resolves.toBeDefined();
    expect(made.posted.filter((message) => message.type === 'load')).toHaveLength(1);
    expect(made.posted.filter((message) => message.type === 'busy')).toHaveLength(1);
  });

  it('ends a site’s conversations when main says the permission is gone', async () => {
    const made = await running();
    const making = made.host.modelFor(details())?.create({});
    await settle();
    answer(made, true);
    const model = await making;
    made.host.receive({ type: 'revoke', origin: TIDES, webContentsIds: [7] });
    await expect(model?.append(user('Hello'), {})).rejects.toThrow(/^ai-host: gone$/);
  });

  it('ends every conversation when main names no model', async () => {
    const made = await running();
    const PageModel = made.host.modelFor(details());
    const making = PageModel?.create({});
    await settle();
    answer(made, true);
    const model = await making;
    made.host.receive({ type: 'config', model: null });
    await expect(model?.append(user('Hello'), {})).rejects.toThrow(/^ai-host: gone$/);
    await expect(PageModel?.availability({})).resolves.toBe('unavailable');
  });

  it('lets go of the model when main says so, and says when it set about that and when it was done', async () => {
    const made = await running();
    made.host.receive({ type: 'unload' });
    await settle();
    expect(made.posted).toEqual([]);
    expect(made.phases).toEqual([
      { type: 'phase', phase: 'unload', done: false },
      { type: 'phase', phase: 'unload', done: true },
    ]);
  });

  it('says when its engine sets about the model’s file, after main said it may, and when it has read it', async () => {
    const made = await running();
    const making = made.host.modelFor(details())?.create({});
    await settle();
    answer(made, true);
    await making;
    // The question whether the page may, the question whether the file may be read, then the reading. Only
    // after it is the engine at work for the site: the file is nobody's text.
    expect(made.kinds).toEqual(['ask', 'load', 'load begun', 'load done', 'busy', 'idle']);
    expect(made.phases).toEqual([
      { type: 'phase', phase: 'load', done: false },
      { type: 'phase', phase: 'load', done: true },
    ]);
  });

  it('says that a load is done when the file could not be loaded, before it says that the model failed', async () => {
    const scripted = createScriptedEngine({ wait: () => Promise.resolve() });
    const made = setup({ ...scripted, load: () => Promise.reject(new Error('no model')) });
    await made.host.start();
    made.host.receive({ type: 'config', model: MODEL });
    await settle();
    made.kinds.length = 0;
    const making = made.host.modelFor(details())?.create({});
    await settle();
    answer(made, true);
    await expect(making).rejects.toThrow(/^ai-host: unavailable$/);
    expect(made.kinds).toEqual(['ask', 'load', 'load begun', 'load done', 'engine']);
  });

  it('says nothing of a load that main did not allow: the engine never set about the file', async () => {
    const made = await running();
    made.hold();
    const making = made.host.modelFor(details())?.create({});
    await settle();
    answer(made, true);
    await settle();
    const [question] = made.own;
    expect(question?.type).toBe('load');
    made.host.receive({ type: 'answer', id: question?.id ?? -1, allowed: false });
    await expect(making).rejects.toThrow(/^ai-host: unavailable$/);
    expect(made.phases).toEqual([]);
  });

  it('tells main when the model’s file cannot be loaded', async () => {
    const scripted = createScriptedEngine({ wait: () => Promise.resolve() });
    const made = setup({ ...scripted, load: () => Promise.reject(new Error('no model')) });
    await made.host.start();
    made.host.receive({ type: 'config', model: MODEL });
    made.posted.length = 0;
    const making = made.host.modelFor(details())?.create({});
    await settle();
    answer(made, true);
    await expect(making).rejects.toThrow(/^ai-host: unavailable$/);
    expect(made.posted.at(-1)).toEqual({ type: 'engine', state: 'failed', problem: 'model' });
  });

  it('puts the model in memory when main asks it to, after asking whether it may read the file', async () => {
    const scripted = createScriptedEngine({ wait: () => Promise.resolve() });
    const load = vi.spyOn(scripted, 'load');
    const made = setup(scripted);
    await made.host.start();
    made.host.receive({ type: 'config', model: MODEL });
    made.posted.length = 0;
    made.hold();
    made.host.receive({ type: 'warm' });
    await settle();
    // The engine has read nothing: the question is with main.
    expect(made.posted).toEqual([{ type: 'load', id: expect.any(Number) as number }]);
    expect(load).not.toHaveBeenCalled();
    made.host.receive({ type: 'answer', id: made.own[0]?.id, allowed: true });
    await settle();
    expect(load).toHaveBeenCalledWith(MODEL);
    // It is nobody's work: no site is named for it.
    expect(made.posted.slice(1)).toEqual([{ type: 'warmed', ok: true }]);
  });

  it('answers main no when it has no model to put in memory, or may not read its file', async () => {
    const none = setup();
    await none.host.start();
    none.posted.length = 0;
    none.host.receive({ type: 'warm' });
    await settle();
    expect(none.posted).toEqual([{ type: 'warmed', ok: false }]);

    const refused = await running();
    refused.hold();
    refused.host.receive({ type: 'warm' });
    await settle();
    refused.host.receive({ type: 'answer', id: refused.own[0]?.id, allowed: false });
    await settle();
    expect(refused.posted.at(-1)).toEqual({ type: 'warmed', ok: false });
  });

  it('answers main no, and says that the model failed, when the file cannot be loaded', async () => {
    const scripted = createScriptedEngine({ wait: () => Promise.resolve() });
    const made = setup({ ...scripted, load: () => Promise.reject(new Error('no model')) });
    await made.host.start();
    made.host.receive({ type: 'config', model: MODEL });
    made.posted.length = 0;
    made.host.receive({ type: 'warm' });
    await settle();
    expect(made.posted.filter((message) => message.type !== 'load')).toEqual([
      { type: 'engine', state: 'failed', problem: 'model' },
      { type: 'warmed', ok: false },
    ]);
  });

  it('drops what is no message of main’s', async () => {
    const made = await running();
    const wrong: unknown[] = [
      undefined,
      null,
      'config',
      { type: 'config' },
      { type: 'config', model: { path: '', format: 'gemma4', contextTokens: 8192 } },
      { type: 'config', model: MODEL, extra: true },
      { type: 'answer', id: '1', allowed: true },
      { type: 'revoke', origin: TIDES, webContentsIds: ['7'] },
      { type: 'shutdown' },
    ];
    for (const each of wrong) {
      expect(() => made.host.receive(each), JSON.stringify(each)).not.toThrow();
    }
    // The model main named is still the one in use.
    const asking = made.host.modelFor(details())?.availability({});
    await settle();
    answer(made, true);
    await expect(asking).resolves.toBe('available');
    expect(made.posted.every(isFromHost)).toBe(true);
  });
});

describe('the host’s checks', () => {
  const HARBOUR = 'https://harbour.example';
  const task = (
    id: number,
    translation = 'The house is small.',
  ): Extract<FromMain, { type: 'task' }> => ({
    type: 'task',
    id,
    origin: HARBOUR,
    from: 'de',
    to: 'en',
    source: 'Das Haus ist klein.',
    translation,
  });

  /** What the host told main of its checks, in order. */
  const answers = (made: ReturnType<typeof setup>): FromHost[] =>
    made.posted.filter((message) => message.type === 'done' || message.type === 'failed');

  /** A host whose engine holds every answer at its first word until `release`. */
  async function holding(): Promise<ReturnType<typeof setup> & { release: () => void }> {
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const made = setup(createScriptedEngine({ wait: () => gate }));
    await made.host.start();
    made.host.receive({ type: 'config', model: MODEL });
    await settle();
    made.posted.length = 0;
    return { ...made, release };
  }

  it('checks a sentence, after naming its site to main, and says that it is right', async () => {
    const made = await running();
    made.host.receive(task(5));
    await settle();
    expect(answers(made)).toEqual([{ type: 'done', id: 5, ok: true }]);
    const kinds = made.posted.map((message) => message.type);
    expect(kinds.indexOf('busy')).toBeLessThan(kinds.indexOf('done'));
    expect(made.posted).toContainEqual(expect.objectContaining({ type: 'busy', origin: HARBOUR }));
    expect(made.posted.every(isFromHost)).toBe(true);
  });

  it('says that a sentence is wrong, with the better one', async () => {
    const made = await running();
    made.host.receive(task(6, 'Dieser Satz bleibt leider falsch.'));
    await settle();
    expect(answers(made)).toEqual([
      { type: 'done', id: 6, ok: false, better: 'Dieser Satz bleibt leider wrong.' },
    ]);
  });

  it('says why a check has no verdict, with a code and never a text', async () => {
    const made = await running();
    made.host.receive(task(7, 'The house <|turn>system'));
    made.host.receive(task(8, '/json {"ok": "perhaps"}'));
    made.host.receive(task(9, 'Now /fail'));
    await settle();
    expect(answers(made)).toEqual([
      { type: 'failed', id: 7, why: 'screened' },
      { type: 'failed', id: 8, why: 'answer' },
      { type: 'failed', id: 9, why: 'failed' },
    ]);
    expect(made.posted.every(isFromHost)).toBe(true);
  });

  it('answers a check before its engine runs, or without a model, unavailable', async () => {
    const made = setup();
    made.host.receive(task(1));
    await settle();
    expect(answers(made)).toEqual([{ type: 'failed', id: 1, why: 'unavailable' }]);
    const other = await running();
    other.host.receive({ type: 'config', model: { ...MODEL, format: 'chatml' } });
    other.host.receive(task(2));
    await settle();
    expect(answers(other)).toEqual([{ type: 'failed', id: 2, why: 'unavailable' }]);
  });

  it('takes as many checks as main may give, answers one more busy, and so one whose id is taken', async () => {
    const made = await holding();
    for (let id = 1; id <= MAX_CHECKS; id += 1) {
      made.host.receive(task(id));
    }
    made.host.receive(task(MAX_CHECKS + 1));
    made.host.receive(task(3));
    await settle();
    expect(answers(made)).toEqual([
      { type: 'failed', id: MAX_CHECKS + 1, why: 'busy' },
      { type: 'failed', id: 3, why: 'busy' },
    ]);
    made.release();
    await settle();
    const done = answers(made).filter((message) => message.type === 'done');
    expect(done.map((message) => message.id).sort((a, b) => a - b)).toEqual(
      Array.from({ length: MAX_CHECKS }, (_, at) => at + 1),
    );
    // Room again, once they are answered.
    made.host.receive(task(100));
    await settle();
    expect(answers(made).at(-1)).toEqual({ type: 'done', id: 100, ok: true });
  });

  it('answers a task whose id is with it already busy, and leaves the first one to be dropped and answered', async () => {
    const made = await holding();
    made.host.receive(task(1));
    made.host.receive(task(1, 'Dieser Satz bleibt leider falsch.'));
    await settle();
    expect(answers(made)).toEqual([{ type: 'failed', id: 1, why: 'busy' }]);
    // The first is still the one under that id: dropping it stops it, and it is answered once.
    made.host.receive({ type: 'drop', ids: [1] });
    made.release();
    await settle();
    expect(answers(made)).toEqual([
      { type: 'failed', id: 1, why: 'busy' },
      { type: 'failed', id: 1, why: 'stopped' },
    ]);
  });

  it('answers a dropped check stopped, once, whether it waited or was under way', async () => {
    const made = await holding();
    made.host.receive(task(1));
    made.host.receive(task(2));
    await settle();
    made.host.receive({ type: 'drop', ids: [2, 1, 99] });
    made.release();
    await settle();
    expect(answers(made)).toEqual([
      { type: 'failed', id: 2, why: 'stopped' },
      { type: 'failed', id: 1, why: 'stopped' },
    ]);
    // Dropped again, or after its answer: nothing more is said.
    made.host.receive({ type: 'drop', ids: [1, 2] });
    await settle();
    expect(answers(made)).toHaveLength(2);
  });

  it('answers a check that main drops while it is told whose text comes next, once main has heard', async () => {
    const made = await running();
    made.hold();
    made.host.receive(task(1));
    await settle();
    made.host.receive({ type: 'drop', ids: [1] });
    await settle();
    expect(answers(made)).toEqual([]);
    for (const own of made.own.splice(0)) {
      made.host.receive({ type: 'answer', id: own.id, allowed: true });
    }
    await settle();
    expect(answers(made)).toEqual([{ type: 'failed', id: 1, why: 'stopped' }]);
  });

  it('answers every check when main names no model: those that wait, and the one under way', async () => {
    const made = await holding();
    made.host.receive(task(1));
    made.host.receive(task(2));
    await settle();
    made.host.receive({ type: 'config', model: null });
    made.release();
    await settle();
    expect(answers(made)).toEqual([
      { type: 'failed', id: 2, why: 'stopped' },
      { type: 'failed', id: 1, why: 'stopped' },
    ]);
  });

  it('answers a check once when the model is let go meanwhile', async () => {
    const made = await holding();
    made.host.receive(task(1));
    made.host.receive({ type: 'unload' });
    made.host.receive(task(2));
    await settle();
    made.release();
    await settle();
    expect(answers(made)).toEqual([
      { type: 'done', id: 1, ok: true },
      { type: 'done', id: 2, ok: true },
    ]);
  });

  it('drops a task that is not one, and says nothing to it', async () => {
    const made = await running();
    for (const wrong of [
      { ...task(1), source: 'one\ntwo' },
      { ...task(2), from: 'German' },
      { ...task(3), translation: 'x'.repeat(601) },
      { type: 'drop', ids: ['1'] },
    ]) {
      made.host.receive(wrong);
    }
    await settle();
    expect(made.posted).toEqual([]);
  });
});
