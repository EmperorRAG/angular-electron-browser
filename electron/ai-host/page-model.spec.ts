import type { ReadableStream } from 'node:stream/web';
import { describe, expect, it } from 'vitest';
import { createScriptedEngine, scriptedCount } from './engine-scripted';
import { createPageModel, type ContextState, type ModelBase } from './page-model';
import type { Caller, HostModel } from './protocol';
import { createSessions, refusal, type Conversation, type Sessions } from './sessions';

const MODEL: HostModel = { path: '/models/test.gguf', format: 'gemma4', contextTokens: 8192 };
const CALLER: Caller = {
  webContentsId: 7,
  renderProcessId: 3,
  frameToken: '0'.repeat(32),
  origin: 'https://tides.example',
};

/** What Electron's base class does with what it is constructed with, and no more. */
const Base = function (this: ContextState, initial: ContextState): void {
  this.contextUsage = initial.contextUsage;
  this.contextWindow = initial.contextWindow;
} as unknown as ModelBase;

const user = (value: string): unknown[] => [{ role: 'user', content: [{ type: 'text', value }] }];

function sessionsOf(allowed = true): Sessions {
  const sessions = createSessions({
    engine: createScriptedEngine({ wait: () => Promise.resolve() }),
    ask: () => Promise.resolve(allowed),
    mayLoad: () => Promise.resolve(true),
    working: () => Promise.resolve(),
    rested: () => undefined,
    modelFailed: () => undefined,
    after: () => () => undefined,
  });
  sessions.configure(MODEL);
  return sessions;
}

async function chunksOf(stream: ReadableStream<string>): Promise<string[]> {
  const chunks: string[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return chunks;
}

/** Sessions that hand out one conversation, made by the test. */
function sessionsWith(conversation: Partial<Conversation>): Sessions {
  const whole: Conversation = {
    usage: () => 0,
    window: () => 8192,
    append: () => Promise.resolve(),
    prompt: () => Promise.resolve(''),
    measure: () => Promise.resolve(0),
    clone: () => whole,
    destroy: () => undefined,
    ...conversation,
  };
  return {
    configure: () => undefined,
    availability: () => Promise.resolve('available'),
    create: () => Promise.resolve(whole),
    revoke: () => undefined,
    unload: () => Promise.resolve(),
    warm: () => Promise.resolve(true),
    check: () => Promise.resolve({ failure: 'unavailable' }),
  };
}

describe('the class a document is answered by', () => {
  it('says what main says about the model, and `unavailable` when asking fails', async () => {
    await expect(createPageModel(Base, sessionsOf(true), CALLER).availability({})).resolves.toBe(
      'available',
    );
    await expect(createPageModel(Base, sessionsOf(false), CALLER).availability()).resolves.toBe(
      'unavailable',
    );
    const broken: Sessions = {
      ...sessionsWith({}),
      availability: () => Promise.reject(new Error('the line is down')),
    };
    await expect(createPageModel(Base, broken, CALLER).availability({})).resolves.toBe(
      'unavailable',
    );
  });

  it('makes a conversation that shows its context', async () => {
    const PageModel = createPageModel(Base, sessionsOf(), CALLER);
    const model = await PageModel.create({
      initialPrompts: [{ role: 'system', content: [{ type: 'text', value: 'Be brief.' }] }],
    });
    expect(model).toBeInstanceOf(PageModel);
    expect(model.contextUsage).toBe(scriptedCount([{ role: 'system', text: 'Be brief.' }]));
    expect(model.contextWindow).toBe(MODEL.contextTokens);
  });

  it('rejects when the conversation may not be made', async () => {
    const PageModel = createPageModel(Base, sessionsOf(false), CALLER);
    await expect(PageModel.create({})).rejects.toThrow(/^ai-host: refused$/);
  });

  it('answers with a stream of strings that together are the answer', async () => {
    const PageModel = createPageModel(Base, sessionsOf(), CALLER);
    const model = await PageModel.create({});
    const stream = await model.prompt(user('Is the tide in?'), {
      signal: new AbortController().signal,
    });
    const chunks = await chunksOf(stream);
    expect(chunks).toEqual(['Echo:', ' Is', ' the', ' tide', ' in?']);
    // The page sees how much of the context is taken once the answer is whole.
    expect(model.contextUsage).toBe(
      scriptedCount([
        { role: 'user', text: 'Is the tide in?' },
        { role: 'assistant', text: 'Echo: Is the tide in?' },
      ]),
    );
  });

  it('hands the page’s constraint on, and fails the stream when it cannot be kept', async () => {
    const PageModel = createPageModel(Base, sessionsOf(), CALLER);
    const model = await PageModel.create({});
    const kept = await model.prompt(user('Open?'), {
      responseConstraint: { type: 'object', properties: { open: { type: 'boolean' } } },
    });
    expect(JSON.parse((await chunksOf(kept)).join(''))).toEqual({ open: true });

    const refused = await model.prompt(user('Open?'), { responseConstraint: /yes|no/ });
    await expect(chunksOf(refused)).rejects.toThrow(/^ai-host: constraint$/);
  });

  it('delivers what was written before the engine failed, then fails the stream', async () => {
    const PageModel = createPageModel(Base, sessionsOf(), CALLER);
    const model = await PageModel.create({});
    const reader = (await model.prompt(user('/fail'), {})).getReader();
    await expect(reader.read()).resolves.toEqual({ done: false, value: 'Almost' });
    await expect(reader.read()).rejects.toThrow(/^ai-host: failed$/);
    expect(model.contextUsage).toBe(0);
  });

  it('stops the answer when the page stops listening, and the conversation is as it was', async () => {
    const PageModel = createPageModel(Base, sessionsOf(), CALLER);
    const model = await PageModel.create({});
    const reader = (await model.prompt(user('/words 500'), {})).getReader();
    await expect(reader.read()).resolves.toEqual({ done: false, value: 'word 1' });
    await reader.cancel();
    expect(await chunksOf(await model.prompt(user('/turns'), {}))).toEqual(['1']);
  });

  it('fails the stream when the page’s signal fires', async () => {
    const PageModel = createPageModel(Base, sessionsOf(), CALLER);
    const model = await PageModel.create({});
    const stop = new AbortController();
    const reader = (await model.prompt(user('/words 500'), { signal: stop.signal })).getReader();
    await reader.read();
    stop.abort();
    await expect(
      (async () => {
        for (;;) {
          const { done } = await reader.read();
          if (done) {
            return;
          }
        }
      })(),
    ).rejects.toThrow(/^ai-host: stopped$/);
  });

  it('puts only strings in the stream, whatever the conversation hands it', async () => {
    const sessions = sessionsWith({
      prompt: (_, options) => {
        options?.onText?.(7 as unknown as string);
        options?.onText?.('seven');
        return Promise.resolve('7seven');
      },
    });
    const model = await createPageModel(Base, sessions, CALLER).create({});
    expect(await chunksOf(await model.prompt(user('Count'), {}))).toEqual(['7', 'seven']);
  });

  it('appends, measures and copies, each with the type Electron names', async () => {
    const PageModel = createPageModel(Base, sessionsOf(), CALLER);
    const model = await PageModel.create({});
    await expect(model.append(user('Remember the harbour'), {})).resolves.toBeUndefined();
    const usage = scriptedCount([{ role: 'user', text: 'Remember the harbour' }]);
    expect(model.contextUsage).toBe(usage);
    await expect(model.measureContextUsage(user('one two three'), {})).resolves.toBe(
      scriptedCount([{ role: 'user', text: 'one two three' }]),
    );

    const copy = await model.clone({});
    expect(copy).toBeInstanceOf(PageModel);
    expect(copy).not.toBe(model);
    expect(copy.contextUsage).toBe(usage);
    // The copy goes its own way.
    expect(await chunksOf(await copy.prompt(user('/turns'), {}))).toEqual(['2']);
    expect(model.contextUsage).toBe(usage);
  });

  it('ends its conversation, as often as it is told to, and takes nothing after', async () => {
    const PageModel = createPageModel(Base, sessionsOf(), CALLER);
    const model = await PageModel.create({});
    model.destroy();
    model.destroy();
    await expect(model.append(user('Hello'), {})).rejects.toThrow(/^ai-host: gone$/);
    await expect(model.measureContextUsage(user('Hello'), {})).rejects.toThrow(/^ai-host: gone$/);
    await expect(model.clone({})).rejects.toThrow(/^ai-host: gone$/);
    await expect(chunksOf(await model.prompt(user('Hello'), {}))).rejects.toThrow(
      /^ai-host: gone$/,
    );
  });

  it('has no conversation when it was not made by `create`, and says so', async () => {
    const PageModel = createPageModel(Base, sessionsOf(), CALLER);
    const stray = new PageModel({ contextUsage: 0, contextWindow: 0 });
    await expect(stray.prompt(user('Hello'), {})).rejects.toThrow(/^ai-host: gone$/);
    await expect(stray.append(user('Hello'), {})).rejects.toThrow(/^ai-host: gone$/);
    expect(() => stray.destroy()).not.toThrow();
  });

  it('rejects with the refusal when a copy may not be made', async () => {
    const sessions = sessionsWith({
      clone: () => {
        throw refusal('too-many');
      },
    });
    const model = await createPageModel(Base, sessions, CALLER).create({});
    await expect(model.clone({})).rejects.toThrow(/^ai-host: too-many$/);
  });
});
