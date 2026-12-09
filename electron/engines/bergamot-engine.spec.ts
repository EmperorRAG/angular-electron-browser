import { afterEach, describe, expect, it, vi } from 'vitest';
import { BERGAMOT_CONFIG, startBergamot } from './bergamot-engine';
import type { BergamotOptions, LoadBergamot } from './bergamot-translator';

/** A stand-in for Mozilla's engine that records what is made and what is deleted, in order. */
function fakeEngine(options: { translateThrows?: boolean; modelThrows?: boolean } = {}) {
  const events: string[] = [];
  let made = 0;
  const handle = (name: string) => {
    const id = `${name}#${++made}`;
    events.push(`new ${id}`);
    return { id, delete: vi.fn(() => events.push(`delete ${id}`)) };
  };
  const views: Uint8Array[] = [];
  const module = {
    AlignedMemory: vi.fn(function (byteLength: number, alignment: number) {
      const memory = handle(`memory(${byteLength},${alignment})`);
      const view = new Uint8Array(byteLength);
      views.push(view);
      return { ...memory, getByteArrayView: () => view };
    }),
    AlignedMemoryList: vi.fn(function () {
      return { ...handle('list'), push_back: vi.fn() };
    }),
    VectorString: vi.fn(function () {
      const texts: string[] = [];
      return { ...handle('strings'), texts, push_back: (text: string) => texts.push(text) };
    }),
    VectorResponseOptions: vi.fn(function () {
      const all: unknown[] = [];
      return { ...handle('options'), all, push_back: (option: unknown) => all.push(option) };
    }),
    TranslationModel: vi.fn(function (..._args: unknown[]) {
      if (options.modelThrows) {
        throw new Error('bad model');
      }
      return handle('model');
    }),
    BlockingService: vi.fn(function () {
      return {
        ...handle('service'),
        translate: vi.fn((_model: unknown, messages: { texts: string[] }) => {
          if (options.translateThrows) {
            throw new Error('Aborted: page text');
          }
          const responses = messages.texts.map((text) => ({
            ...handle('response'),
            getTranslatedText: () => `<${text}>`,
          }));
          return {
            ...handle('responses'),
            size: () => responses.length,
            get: (index: number) => ({ ...responses[index], ...handle('response copy') }),
          };
        }),
      };
    }),
  };
  let given: BergamotOptions | null = null;
  const load: LoadBergamot = (bergamotOptions) => {
    given = bergamotOptions;
    queueMicrotask(() => bergamotOptions.onRuntimeInitialized());
    return module as unknown as ReturnType<LoadBergamot>;
  };
  return { module, events, views, load, given: () => given };
}

const FILES = {
  model: new Uint8Array([1, 2, 3, 4]),
  lex: new Uint8Array([5, 6]),
  vocab: new Uint8Array([7]),
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Bergamot as the page drives it', () => {
  it('starts with the binary as bytes, Firefox’s first memory, and nothing printed', async () => {
    const engine = fakeEngine();
    vi.stubGlobal('loadBergamot', engine.load);
    const wasm = new Uint8Array([0, 97, 115, 109]);
    await startBergamot(wasm);
    const given = engine.given();
    expect(given?.wasmBinary).toBe(wasm);
    expect(given?.INITIAL_MEMORY).toBe(41_943_040);
    expect(given?.print('a')).toBeUndefined();
    expect(given?.printErr('a')).toBeUndefined();
    expect(engine.module.BlockingService).toHaveBeenCalledWith({ cacheSize: 0 });
  });

  it('does not start without the script, when the engine aborts, or when it throws', async () => {
    vi.stubGlobal('loadBergamot', undefined);
    await expect(startBergamot(new Uint8Array(1))).rejects.toThrow();
    vi.stubGlobal('loadBergamot', ((options: BergamotOptions) => {
      queueMicrotask(() => options.onAbort('CompileError'));
      return {};
    }) as unknown as LoadBergamot);
    await expect(startBergamot(new Uint8Array(1))).rejects.toThrow();
    vi.stubGlobal('loadBergamot', (() => {
      throw new Error('no');
    }) as LoadBergamot);
    await expect(startBergamot(new Uint8Array(1))).rejects.toThrow();
  });

  it('loads a pair into aligned memory, with Firefox’s settings, and deletes the list of vocabularies', async () => {
    const engine = fakeEngine();
    vi.stubGlobal('loadBergamot', engine.load);
    const backend = await startBergamot(new Uint8Array(1));
    backend.load('de-en', 'de', 'en', FILES);
    expect(engine.module.AlignedMemory.mock.calls).toEqual([
      [4, 256],
      [2, 64],
      [1, 64],
    ]);
    expect(engine.views).toEqual([FILES.model, FILES.lex, FILES.vocab]);
    const [from, to, config, , , , quality] = engine.module.TranslationModel.mock.calls[0] ?? [];
    expect([from, to, config, quality]).toEqual(['de', 'en', BERGAMOT_CONFIG, null]);
    expect(BERGAMOT_CONFIG.split('\n')).toContain('gemm-precision: int8shiftAlphaAll');
    expect(BERGAMOT_CONFIG.split('\n')).toHaveLength(13);
    expect(engine.events).toContain('delete list#2');
  });

  it('translates a batch, and deletes every vector and every response', async () => {
    const engine = fakeEngine();
    vi.stubGlobal('loadBergamot', engine.load);
    const backend = await startBergamot(new Uint8Array(1));
    backend.load('de-en', 'de', 'en', FILES);
    engine.events.length = 0;
    await expect(backend.translate('de-en', ['eins', 'zwei'], true)).resolves.toEqual([
      '<eins>',
      '<zwei>',
    ]);
    const made = engine.events.filter((event) => event.startsWith('new '));
    const deleted = engine.events.filter((event) => event.startsWith('delete '));
    // The responses inside the returned vector are its own: the vector frees them.
    const own = made.filter((event) => !/^new response#/.test(event));
    expect(deleted.map((event) => event.slice('delete '.length)).sort()).toEqual(
      own.map((event) => event.slice('new '.length)).sort(),
    );
    expect(own.some((event) => event.includes('strings'))).toBe(true);
    expect(own.some((event) => event.includes('options'))).toBe(true);
    expect(own.some((event) => event.includes('responses'))).toBe(true);
    expect(own.filter((event) => event.includes('response copy'))).toHaveLength(2);
  });

  it('asks for alignment and no quality scores, with html as the batch says', async () => {
    const engine = fakeEngine();
    vi.stubGlobal('loadBergamot', engine.load);
    const backend = await startBergamot(new Uint8Array(1));
    backend.load('de-en', 'de', 'en', FILES);
    const service = engine.module.BlockingService.mock.results[0]?.value as {
      translate: { mock: { calls: { all: unknown[] }[][] } };
    };
    await backend.translate('de-en', ['a'], false);
    await backend.translate('de-en', ['b'], true);
    expect(service.translate.mock.calls.map((call) => call[2]?.all)).toEqual([
      [{ qualityScores: false, alignment: true, html: false }],
      [{ qualityScores: false, alignment: true, html: true }],
    ]);
  });

  it('deletes the vectors of a batch the engine fails, and rejects without a text', async () => {
    const engine = fakeEngine({ translateThrows: true });
    vi.stubGlobal('loadBergamot', engine.load);
    const backend = await startBergamot(new Uint8Array(1));
    backend.load('de-en', 'de', 'en', FILES);
    engine.events.length = 0;
    await expect(backend.translate('de-en', ['a'], false)).rejects.toThrow();
    expect(engine.events.filter((event) => event.startsWith('delete '))).toHaveLength(2);
  });

  it('rejects a batch for a pair it does not hold', async () => {
    const engine = fakeEngine();
    vi.stubGlobal('loadBergamot', engine.load);
    const backend = await startBergamot(new Uint8Array(1));
    await expect(backend.translate('de-en', ['a'], false)).rejects.toThrow();
  });

  it('drops a pair: the model first, then its memory', async () => {
    const engine = fakeEngine();
    vi.stubGlobal('loadBergamot', engine.load);
    const backend = await startBergamot(new Uint8Array(1));
    backend.load('de-en', 'de', 'en', FILES);
    engine.events.length = 0;
    backend.drop('de-en');
    expect(engine.events).toEqual([
      'delete model#6',
      'delete memory(4,256)#3',
      'delete memory(2,64)#4',
      'delete memory(1,64)#5',
    ]);
    await expect(backend.translate('de-en', ['a'], false)).rejects.toThrow();
    backend.drop('de-en');
    expect(engine.events).toHaveLength(4);
  });

  it('frees what a load that fails had made, and throws', async () => {
    const engine = fakeEngine({ modelThrows: true });
    vi.stubGlobal('loadBergamot', engine.load);
    const backend = await startBergamot(new Uint8Array(1));
    engine.events.length = 0;
    expect(() => backend.load('de-en', 'de', 'en', FILES)).toThrow();
    const made = engine.events.filter((event) => event.startsWith('new ')).length;
    const deleted = engine.events.filter((event) => event.startsWith('delete ')).length;
    expect(made).toBe(4);
    expect(deleted).toBe(4);
    await expect(backend.translate('de-en', ['a'], false)).rejects.toThrow();
  });
});
