import { describe, expect, it } from 'vitest';
import type { Engine } from './engine';
import { createScriptedEngine } from './engine-scripted';
import { MAX_ASKS, callerOf, createHost, type Host } from './host';
import type { ContextState, ModelBase } from './page-model';
import { isFromHost, type FromHost, type HostModel } from './protocol';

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

function setup(engine: Engine = createScriptedEngine({ wait: () => Promise.resolve() })): {
  readonly host: Host;
  /** What the host told main, in order. */
  readonly posted: FromHost[];
  /** The questions of the host that main has not answered. */
  readonly asked: () => Extract<FromHost, { type: 'ask' }>[];
} {
  const posted: FromHost[] = [];
  const host = createHost({
    engine,
    Base,
    post: (message) => posted.push(message),
    after: () => () => undefined,
  });
  let answered = 0;
  return {
    host,
    posted,
    asked: () => {
      const asks = posted.filter((message) => message.type === 'ask').slice(answered);
      answered += asks.length;
      return asks;
    },
  };
}

/** A host whose engine runs and that main has named a model to. */
async function running(): Promise<ReturnType<typeof setup>> {
  const made = setup();
  await made.host.start();
  made.host.receive({ type: 'config', model: MODEL });
  made.posted.length = 0;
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
    expect(made.posted).toEqual([{ type: 'busy', origin: TIDES }, { type: 'idle' }]);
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

  it('answers no by itself once too many questions are with main', async () => {
    const made = await running();
    const waiting = Array.from({ length: MAX_ASKS }, (_, at) =>
      made.host.modelFor(details(at + 1))?.availability({}),
    );
    await settle();
    expect(made.asked()).toHaveLength(MAX_ASKS);
    await expect(made.host.modelFor(details(MAX_ASKS + 1))?.availability({})).resolves.toBe(
      'unavailable',
    );
    expect(made.asked()).toEqual([]);
    for (const ask of made.posted.filter((message) => message.type === 'ask')) {
      made.host.receive({ type: 'answer', id: ask.id, allowed: true });
    }
    await expect(Promise.all(waiting)).resolves.toHaveLength(MAX_ASKS);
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

  it('lets go of the model when main says so, and tests its engine when main asks', async () => {
    const made = await running();
    made.host.receive({ type: 'unload' });
    made.host.receive({ type: 'selftest' });
    await settle();
    expect(made.posted).toEqual([{ type: 'selftest', ok: true }]);

    const scripted = createScriptedEngine();
    const broken = setup({ ...scripted, start: () => Promise.reject(new Error('no binary')) });
    broken.host.receive({ type: 'selftest' });
    await settle();
    expect(broken.posted).toEqual([{ type: 'selftest', ok: false }]);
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
