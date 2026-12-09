/**
 * Types for Mozilla's `bergamot-translator.js` (`vendor/bergamot/`), which `engine.html` loads before Oriel's
 * own script: a global `loadBergamot(Module)` that starts the engine and puts its classes on `Module`. Only
 * what the engine page uses is typed. Every object the engine makes lives in its memory until `delete()`.
 */

export interface BergamotHandle {
  delete(): void;
}

/** Memory inside the engine, aligned as a file needs it. */
export interface AlignedMemory extends BergamotHandle {
  /** A view of the memory, valid until the engine's memory grows next. */
  getByteArrayView(): Uint8Array;
}

export interface AlignedMemoryList extends BergamotHandle {
  push_back(memory: AlignedMemory): void;
}

export interface VectorString extends BergamotHandle {
  push_back(text: string): void;
}

export interface ResponseOptions {
  readonly qualityScores: boolean;
  readonly alignment: boolean;
  readonly html: boolean;
}

export interface VectorResponseOptions extends BergamotHandle {
  push_back(options: ResponseOptions): void;
}

export interface BergamotResponse extends BergamotHandle {
  getTranslatedText(): string;
}

export interface VectorResponse extends BergamotHandle {
  size(): number;
  /** A copy of the response, which must be deleted too. */
  get(index: number): BergamotResponse;
}

export type TranslationModel = BergamotHandle;

export interface BlockingService extends BergamotHandle {
  translate(
    model: TranslationModel,
    messages: VectorString,
    options: VectorResponseOptions,
  ): VectorResponse;
}

/** The engine, once `onRuntimeInitialized` has been called. */
export interface BergamotModule {
  readonly AlignedMemory: new (byteLength: number, alignment: number) => AlignedMemory;
  readonly AlignedMemoryList: new () => AlignedMemoryList;
  readonly VectorString: new () => VectorString;
  readonly VectorResponseOptions: new () => VectorResponseOptions;
  readonly TranslationModel: new (
    from: string,
    to: string,
    config: string,
    model: AlignedMemory,
    lex: AlignedMemory | null,
    vocabs: AlignedMemoryList,
    qualityModel: AlignedMemory | null,
  ) => TranslationModel;
  readonly BlockingService: new (options: { readonly cacheSize: number }) => BlockingService;
}

/** What `loadBergamot` reads of the object it is given. */
export interface BergamotOptions {
  readonly INITIAL_MEMORY: number;
  /** The binary: given, so that the script fetches nothing. */
  readonly wasmBinary: Uint8Array;
  readonly print: (text: string) => void;
  readonly printErr: (text: string) => void;
  readonly onAbort: (what: unknown) => void;
  readonly onRuntimeInitialized: () => void;
}

export type LoadBergamot = (options: BergamotOptions) => BergamotModule;

declare global {
  /** Defined by `bergamot-translator.js`, when it has loaded. */
  var loadBergamot: LoadBergamot | undefined;
}
