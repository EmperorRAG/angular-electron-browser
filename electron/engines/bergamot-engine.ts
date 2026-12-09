/**
 * Bergamot, driven the way Firefox's translations worker drives it: `loadBergamot` with the binary as bytes,
 * the three files of a pair in aligned memory, one `TranslationModel` a pair, one `BlockingService`, and one
 * `translate` call for each small batch. Every object of the engine's that is no longer needed is deleted: the
 * vectors of a batch, the vector it returns and each response taken from it, and a pair's model and memory
 * when the pair is dropped. Nothing the engine prints goes anywhere.
 */
import type {
  AlignedMemory,
  BergamotHandle,
  BergamotModule,
  TranslationModel,
  VectorResponse,
} from './bergamot-translator';
import type { EngineBackend, PairBytes } from './engine-core';

/** The engine's memory at the start, as Firefox gives it. It grows as models are loaded. */
const INITIAL_MEMORY = 41_943_040;
/** The model's memory is aligned to 256 bytes, the lexical list's and the vocabulary's to 64. */
const MODEL_ALIGNMENT = 256;
const FILE_ALIGNMENT = 64;

/** The model's settings, one `key: value` a line, as Firefox sets them. */
export const BERGAMOT_CONFIG = [
  'beam-size: 1',
  'normalize: 1.0',
  'word-penalty: 0',
  'max-length-break: 128',
  'mini-batch-words: 1024',
  'workspace: 128',
  'max-length-factor: 2.0',
  'skip-cost: true',
  'cpu-threads: 0',
  'quiet: true',
  'quiet-translation: true',
  'gemm-precision: int8shiftAlphaAll',
  'alignment: soft',
].join('\n');

const quiet = (): void => undefined;

/** Deletes an object of the engine's. An engine that has aborted throws on everything: it is gone anyway. */
function release(handle: BergamotHandle | null): void {
  try {
    handle?.delete();
  } catch {
    // Nothing more to free.
  }
}

interface LoadedPair {
  readonly model: TranslationModel;
  readonly memories: readonly AlignedMemory[];
}

function backendOf(bergamot: BergamotModule): EngineBackend {
  const service = new bergamot.BlockingService({ cacheSize: 0 });
  const pairs = new Map<string, LoadedPair>();

  const aligned = (bytes: Uint8Array, alignment: number): AlignedMemory => {
    const memory = new bergamot.AlignedMemory(bytes.byteLength, alignment);
    // The view is taken and filled at once: the next allocation may grow the memory and detach it.
    memory.getByteArrayView().set(bytes);
    return memory;
  };

  const drop = (pair: string): void => {
    const loaded = pairs.get(pair);
    if (loaded === undefined) {
      return;
    }
    pairs.delete(pair);
    // The model first: it may still point into the memory it was made from.
    release(loaded.model);
    loaded.memories.forEach(release);
  };

  const run = (pair: string, texts: readonly string[], html: boolean): readonly string[] => {
    const loaded = pairs.get(pair);
    if (loaded === undefined) {
      throw new Error('not loaded');
    }
    const messages = new bergamot.VectorString();
    const options = new bergamot.VectorResponseOptions();
    let responses: VectorResponse | null = null;
    try {
      for (const text of texts) {
        messages.push_back(text);
        options.push_back({ qualityScores: false, alignment: true, html });
      }
      responses = service.translate(loaded.model, messages, options);
      const answers: string[] = [];
      for (let index = 0; index < responses.size(); index++) {
        const response = responses.get(index);
        try {
          answers.push(response.getTranslatedText());
        } finally {
          release(response);
        }
      }
      return answers;
    } finally {
      release(messages);
      release(options);
      release(responses);
    }
  };

  return {
    load(pair, from, to, files: PairBytes) {
      drop(pair);
      const memories: AlignedMemory[] = [];
      const vocabs = new bergamot.AlignedMemoryList();
      try {
        const model = aligned(files.model, MODEL_ALIGNMENT);
        memories.push(model);
        const lex = aligned(files.lex, FILE_ALIGNMENT);
        memories.push(lex);
        const vocab = aligned(files.vocab, FILE_ALIGNMENT);
        memories.push(vocab);
        vocabs.push_back(vocab);
        pairs.set(pair, {
          model: new bergamot.TranslationModel(from, to, BERGAMOT_CONFIG, model, lex, vocabs, null),
          memories,
        });
      } catch (error) {
        memories.forEach(release);
        throw error;
      } finally {
        release(vocabs);
      }
    },
    translate(pair, texts, html) {
      try {
        return Promise.resolve(run(pair, texts, html));
      } catch (error) {
        return Promise.reject(error);
      }
    },
    drop,
  };
}

/**
 * Starts Bergamot on its binary, on the page's own thread. Rejects when the script is not there, when the
 * engine aborts while it starts, or when it throws.
 */
export function startBergamot(wasm: Uint8Array): Promise<EngineBackend> {
  const load = globalThis.loadBergamot;
  if (typeof load !== 'function') {
    return Promise.reject(new Error('no engine'));
  }
  let bergamot: BergamotModule | undefined;
  return new Promise<void>((resolve, reject) => {
    bergamot = load({
      INITIAL_MEMORY,
      wasmBinary: wasm,
      print: quiet,
      printErr: quiet,
      // Also called for an abort after the start, when this promise has long settled: that does nothing.
      onAbort: () => reject(new Error('aborted')),
      onRuntimeInitialized: () => resolve(),
    });
  }).then(() => {
    if (bergamot === undefined) {
      throw new Error('no engine');
    }
    return backendOf(bergamot);
  });
}
