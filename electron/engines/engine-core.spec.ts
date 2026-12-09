import { describe, expect, it, vi } from 'vitest';
import { createEngineCore, type EngineBackend, type EngineState } from './engine-core';
import { type FromEngine, isFromEngine, MAX_BATCH_TEXTS, type ToEngine } from './engine-protocol';

const bytes = (length = 4): Uint8Array => new Uint8Array(length).fill(3);
const LOAD: ToEngine = {
  type: 'load',
  pair: 'de-en',
  from: 'de',
  to: 'en',
  model: bytes(8),
  lex: bytes(4),
  vocab: bytes(2),
};
const translate = (
  id: number,
  texts: readonly string[],
  html = false,
  pair = 'de-en',
): ToEngine => ({
  type: 'translate',
  id,
  pair,
  html,
  texts,
});

/** A backend that answers each text upper-cased, unless told otherwise. */
function fakeBackend(overrides: Partial<EngineBackend> = {}): EngineBackend {
  return {
    load: vi.fn(),
    translate: vi.fn((_pair: string, texts: readonly string[]) =>
      Promise.resolve(texts.map((text) => text.toUpperCase())),
    ),
    drop: vi.fn(),
    ...overrides,
  };
}

function setUp(options: { backend?: EngineBackend; bergamot?: () => Promise<EngineBackend> } = {}) {
  const backend = options.backend ?? fakeBackend();
  const scriptedBackend = fakeBackend();
  const posts: FromEngine[] = [];
  const marks: EngineState[] = [];
  const bergamot = vi.fn(options.bergamot ?? (() => Promise.resolve(backend)));
  const scripted = vi.fn(() => scriptedBackend);
  const core = createEngineCore({
    bergamot,
    scripted,
    post: (message) => posts.push(message),
    mark: (state) => marks.push(state),
  });
  /** Waits until `count` messages have been posted. */
  const posted = async (count: number): Promise<readonly FromEngine[]> => {
    await vi.waitFor(() => expect(posts.length).toBeGreaterThanOrEqual(count));
    return posts;
  };
  return { core, backend, scriptedBackend, posts, marks, bergamot, scripted, posted };
}

/** Lets every queued piece of work run. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

describe('the engine page’s core', () => {
  it('answers nothing to a message that claims to be nothing it answers', async () => {
    const { core, posts, marks, bergamot } = setUp();
    for (const data of [
      null,
      undefined,
      'start',
      42,
      ['start'],
      { type: 'drop' },
      { type: 'drop', pair: 'de-en', extra: 1 },
      { type: 'ready' },
      { type: 'translated', id: 1, texts: [] },
      { kind: 'start', wasm: null },
    ]) {
      core.heard(data);
    }
    await settle();
    expect(posts).toEqual([]);
    expect(marks).toEqual([]);
    expect(bergamot).not.toHaveBeenCalled();
  });

  it('answers a message the guard refuses as a failure of the kind it claims, and works on none', async () => {
    const { core, backend, posted } = setUp();
    core.heard({ type: 'start', wasm: bytes() });
    core.heard(LOAD);
    const refused: readonly unknown[] = [
      { ...LOAD, pair: 'ja-en' },
      { ...LOAD, model: [1, 2] },
      { ...LOAD, pair: 'Ein Satz der Seite' },
      { ...translate(1, ['a']), id: -1 },
      { ...translate(2.5, ['a']), pair: 'de-en' },
      translate(
        3,
        Array.from({ length: MAX_BATCH_TEXTS + 1 }, () => 'a'),
      ),
      { ...translate(4, ['a']), pair: 'Ein Satz der Seite' },
      { ...translate(5, ['a']), texts: 'Ein Satz der Seite' },
      { type: 'start', wasm: null, extra: 1 },
    ];
    refused.forEach((data) => core.heard(data));
    const posts = await posted(2 + refused.length);
    expect(posts.slice(2)).toEqual([
      { type: 'failed', what: 'load', id: null, pair: 'ja-en' },
      { type: 'failed', what: 'load', id: null, pair: 'de-en' },
      { type: 'failed', what: 'load', id: null, pair: null },
      { type: 'failed', what: 'translate', id: null, pair: 'de-en' },
      { type: 'failed', what: 'translate', id: null, pair: 'de-en' },
      { type: 'failed', what: 'translate', id: 3, pair: 'de-en' },
      { type: 'failed', what: 'translate', id: 4, pair: null },
      { type: 'failed', what: 'translate', id: 5, pair: 'de-en' },
      { type: 'failed', what: 'start', id: null, pair: null },
    ]);
    expect(backend.load).toHaveBeenCalledTimes(1);
    expect(backend.translate).not.toHaveBeenCalled();
    expect(JSON.stringify(posts)).not.toMatch(/Satz/);
    for (const message of posts) {
      expect(isFromEngine(message)).toBe(true);
    }
  });

  it('fails a start the guard refuses, and the engine then starts no more', async () => {
    const { core, marks, bergamot, posted } = setUp();
    core.heard({ type: 'start', wasm: [0, 97, 115, 109] });
    core.heard({ type: 'start', wasm: bytes() });
    expect(await posted(2)).toEqual([
      { type: 'failed', what: 'start', id: null, pair: null },
      { type: 'failed', what: 'start', id: null, pair: null },
    ]);
    expect(marks).toEqual(['failed']);
    expect(bergamot).not.toHaveBeenCalled();
  });

  it('starts Bergamot on the bytes it was sent, and says ready', async () => {
    const { core, marks, bergamot, scripted, posted } = setUp();
    const wasm = bytes(16);
    core.heard({ type: 'start', wasm });
    expect(await posted(1)).toEqual([{ type: 'ready' }]);
    expect(bergamot).toHaveBeenCalledWith(wasm);
    expect(scripted).not.toHaveBeenCalled();
    expect(marks).toEqual(['starting', 'ready']);
  });

  it('starts the engine that answers by rule for a start without bytes', async () => {
    const { core, scriptedBackend, bergamot, posted } = setUp();
    core.heard({ type: 'start', wasm: null });
    core.heard(LOAD);
    core.heard(translate(1, ['hallo']));
    expect(await posted(3)).toEqual([
      { type: 'ready' },
      { type: 'loaded', pair: 'de-en' },
      { type: 'translated', id: 1, texts: ['HALLO'] },
    ]);
    expect(bergamot).not.toHaveBeenCalled();
    expect(scriptedBackend.translate).toHaveBeenCalledWith('de-en', ['hallo'], false);
  });

  it('marks the page failed when the engine does not start, and fails everything after', async () => {
    const { core, marks, posted } = setUp({
      bergamot: () => Promise.reject(new Error('Aborted(CompileError: secret page text)')),
    });
    core.heard({ type: 'start', wasm: bytes() });
    core.heard(LOAD);
    core.heard(translate(7, ['a']));
    expect(await posted(3)).toEqual([
      { type: 'failed', what: 'start', id: null, pair: null },
      { type: 'failed', what: 'load', id: null, pair: 'de-en' },
      { type: 'failed', what: 'translate', id: 7, pair: 'de-en' },
    ]);
    expect(marks).toEqual(['starting', 'failed']);
  });

  it('starts once: a second start fails and leaves the running engine as it was', async () => {
    const { core, marks, bergamot, posted } = setUp();
    core.heard({ type: 'start', wasm: bytes() });
    core.heard({ type: 'start', wasm: null });
    const posts = await posted(2);
    await settle();
    expect(posts).toContainEqual({ type: 'ready' });
    expect(posts).toContainEqual({ type: 'failed', what: 'start', id: null, pair: null });
    expect(bergamot).toHaveBeenCalledTimes(1);
    expect(marks).toEqual(['starting', 'ready']);
  });

  it('fails a load or a batch that comes before the start', async () => {
    const { core, posted } = setUp();
    core.heard(LOAD);
    core.heard(translate(2, ['a']));
    expect(await posted(2)).toEqual([
      { type: 'failed', what: 'load', id: null, pair: 'de-en' },
      { type: 'failed', what: 'translate', id: 2, pair: 'de-en' },
    ]);
  });

  it('loads a pair with its three files, and loads it anew when it is sent again', async () => {
    const { core, backend, posted } = setUp();
    core.heard({ type: 'start', wasm: bytes() });
    core.heard(LOAD);
    core.heard(LOAD);
    expect(await posted(3)).toEqual([
      { type: 'ready' },
      { type: 'loaded', pair: 'de-en' },
      { type: 'loaded', pair: 'de-en' },
    ]);
    expect(backend.load).toHaveBeenCalledWith('de-en', 'de', 'en', {
      model: bytes(8),
      lex: bytes(4),
      vocab: bytes(2),
    });
    expect(backend.load).toHaveBeenCalledTimes(2);
    expect(backend.drop).toHaveBeenCalledTimes(1);
  });

  it('answers a load that fails with the pair, and then has no such pair', async () => {
    const backend = fakeBackend({
      load: vi.fn(() => {
        throw new Error('Aborted(bad model file)');
      }),
    });
    const { core, posted } = setUp({ backend });
    core.heard({ type: 'start', wasm: bytes() });
    core.heard(LOAD);
    core.heard(translate(3, ['a']));
    expect(await posted(3)).toEqual([
      { type: 'ready' },
      { type: 'failed', what: 'load', id: null, pair: 'de-en' },
      { type: 'failed', what: 'translate', id: 3, pair: 'de-en' },
    ]);
    expect(backend.translate).not.toHaveBeenCalled();
  });

  it('translates a batch, with html as the message says, and answers as many texts in order', async () => {
    const { core, backend, posted } = setUp();
    core.heard({ type: 'start', wasm: bytes() });
    core.heard(LOAD);
    core.heard(translate(41, ['eins', 'zwei', 'drei'], true));
    const posts = await posted(3);
    expect(posts[2]).toEqual({ type: 'translated', id: 41, texts: ['EINS', 'ZWEI', 'DREI'] });
    expect(backend.translate).toHaveBeenCalledWith('de-en', ['eins', 'zwei', 'drei'], true);
  });

  it('fails a batch for a pair it does not hold, without asking the engine', async () => {
    const { core, backend, posted } = setUp();
    core.heard({ type: 'start', wasm: bytes() });
    core.heard(translate(5, ['a'], false, 'ja-en'));
    expect((await posted(2))[1]).toEqual({
      type: 'failed',
      what: 'translate',
      id: 5,
      pair: 'ja-en',
    });
    expect(backend.translate).not.toHaveBeenCalled();
  });

  it('fails a batch the engine fails, never with a text of the page or of the engine', async () => {
    const backend = fakeBackend({
      translate: vi.fn(() => Promise.reject(new Error('Aborted: Ein geheimer Satz der Seite'))),
    });
    const { core, posted } = setUp({ backend });
    core.heard({ type: 'start', wasm: bytes() });
    core.heard(LOAD);
    core.heard(translate(9, ['Ein geheimer Satz der Seite']));
    const posts = await posted(3);
    expect(posts[2]).toEqual({ type: 'failed', what: 'translate', id: 9, pair: 'de-en' });
    expect(JSON.stringify(posts)).not.toMatch(/geheim|Aborted/);
  });

  it('fails an answer that is not as many strings, each within its bound', async () => {
    const answers: unknown[][] = [['A'], ['A', 'B', 'C'], ['A', 2], ['A', 'x'.repeat(2 * 8 + 257)]];
    const backend = fakeBackend({
      translate: vi.fn(() => Promise.resolve(answers.shift() as readonly string[])),
    });
    const { core, posted } = setUp({ backend });
    core.heard({ type: 'start', wasm: bytes() });
    core.heard(LOAD);
    for (let id = 1; id <= 4; id++) {
      core.heard(translate(id, ['ab', 'cd']));
    }
    const posts = await posted(6);
    expect(posts.slice(2)).toEqual(
      [1, 2, 3, 4].map((id) => ({ type: 'failed', what: 'translate', id, pair: 'de-en' })),
    );
  });

  it('takes an answer at its bound', async () => {
    const backend = fakeBackend({
      translate: vi.fn(() => Promise.resolve(['x'.repeat(2 * 8 + 256)])),
    });
    const { core, posted } = setUp({ backend });
    core.heard({ type: 'start', wasm: bytes() });
    core.heard(LOAD);
    core.heard(translate(1, ['ab']));
    expect((await posted(3))[2]).toMatchObject({ type: 'translated', id: 1 });
  });

  it('works one piece at a time, in the order main sent them', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const backend = fakeBackend({
      translate: vi.fn(async (_pair: string, texts: readonly string[]) => {
        if (texts[0] === 'slow') {
          await gate;
        }
        return texts;
      }),
    });
    const { core, posts, posted } = setUp({ backend });
    core.heard({ type: 'start', wasm: bytes() });
    core.heard(LOAD);
    core.heard(translate(1, ['slow']));
    core.heard(translate(2, ['fast']));
    await posted(2);
    await settle();
    expect(posts).toHaveLength(2);
    expect(backend.translate).toHaveBeenCalledTimes(1);
    release();
    expect((await posted(4)).slice(2)).toEqual([
      { type: 'translated', id: 1, texts: ['slow'] },
      { type: 'translated', id: 2, texts: ['fast'] },
    ]);
  });

  it('drops a pair: its model is deleted, and a batch for it fails after', async () => {
    const { core, backend, posted } = setUp();
    core.heard({ type: 'start', wasm: bytes() });
    core.heard(LOAD);
    core.heard({ type: 'drop', pair: 'de-en' });
    core.heard({ type: 'drop', pair: 'ja-en' });
    core.heard(translate(6, ['a']));
    expect((await posted(3))[2]).toEqual({
      type: 'failed',
      what: 'translate',
      id: 6,
      pair: 'de-en',
    });
    expect(backend.drop).toHaveBeenCalledTimes(1);
    expect(backend.drop).toHaveBeenCalledWith('de-en');
  });

  it('goes on after a drop that throws', async () => {
    const backend = fakeBackend({
      drop: vi.fn(() => {
        throw new Error('gone');
      }),
    });
    const { core, posted } = setUp({ backend });
    core.heard({ type: 'start', wasm: bytes() });
    core.heard(LOAD);
    core.heard({ type: 'drop', pair: 'de-en' });
    core.heard(LOAD);
    core.heard(translate(1, ['a']));
    expect((await posted(4)).slice(2)).toEqual([
      { type: 'loaded', pair: 'de-en' },
      { type: 'translated', id: 1, texts: ['A'] },
    ]);
  });

  it('sends only messages that main’s guard takes', async () => {
    const { core, posted } = setUp({ bergamot: () => Promise.reject(new Error('no')) });
    core.heard({ type: 'start', wasm: bytes() });
    core.heard(LOAD);
    core.heard(translate(0, []));
    const other = setUp();
    other.core.heard({ type: 'start', wasm: null });
    other.core.heard(LOAD);
    other.core.heard(translate(1, ['a', 'b']));
    for (const message of [...(await posted(3)), ...(await other.posted(3))]) {
      expect(isFromEngine(message)).toBe(true);
    }
  });
});
