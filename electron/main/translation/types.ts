/**
 * The shapes the parts of page translation meet in. Each part is a module of its own that is made with
 * `createX(deps)` and knows the others by these interfaces alone, so each can be tested without the rest.
 */
import type { LanguageFiles, LanguagePair, TabTranslation } from '@oriel/contract';

import type { ToEngine } from '../../engines/engine-protocol';
import type { Applied, Collected, Probe, Write } from '../../page-script/page-shapes';
import type { Check, Doubtful } from '../ai/check-types';
import type { Timers } from '../ipc/throttle';
import type { Store } from '../store';
import type { TabPage } from './pictures/types';

export type { Applied, Collected, Part, Probe, Unit, Write } from '../../page-script/page-shapes';

// ---------------------------------------------------------------------------------------------------------
// The service, as the tab controller and the window see it (`translation.ts`).

/** Runs code in the script's world of the tab's main frame. Rejects when the page is gone. */
export interface PageDoor {
  run(code: string): Promise<unknown>;
}

export interface TabFacts {
  readonly id: string;
  readonly url: string;
  readonly private: boolean;
  readonly webContentsId: number;
}

/**
 * The engine's stops, counted by site for this run of Oriel: one count for page translation and for pictures,
 * whose lines go to the same engine.
 */
export interface EngineSites {
  /** The engine stopped twice for this address's site in this run of Oriel. */
  blocked(url: string): boolean;
  /** Counts one stop of the engine against this address's site. */
  stopped(url: string): void;
}

export interface Translation {
  stateOf(tabId: string): TabTranslation;
  /** A web page has stopped loading in the tab. */
  pageReady(tab: TabFacts, door: PageDoor): void;
  /** The tab went to another document, crashed or closed. */
  pageGone(tabId: string): void;
  /** Calls `listener` with a tab's id whenever that tab's state has changed. Returns a function that stops it. */
  onChange(listener: (tabId: string) => void): () => void;
  translate(tabId: string, from: string): void;
  showOriginal(tabId: string): void;
  /**
   * The tab's page in the document it shows now, for the pictures service: its calls go through the tab's
   * own turn, after the translation's. `null` when the tab is not known, or its document has no token yet.
   */
  pageOf(tabId: string): TabPage | null;
  /** The engine's stops by site: the count a text run's `engine` end adds to, shared with the pictures service. */
  readonly sites: EngineSites;
  readonly languages: Store<readonly LanguagePair[]>;
  /**
   * `false` where Oriel keeps nothing on disk: no language is fetched or removed there, and "always"
   * stays as it is.
   */
  readonly writable: boolean;
  download(from: string): void;
  cancel(from: string): void;
  remove(from: string): void;
  setAlways(from: string, always: boolean): void;
  close(): void;
}

export interface TranslationDeps {
  readonly settings: {
    /** "Offer to translate pages". */
    offer(): boolean;
    /** "Check translations with the model on this computer". */
    check(): boolean;
  };
  readonly packs: Packs;
  readonly engine: EngineClient;
  readonly script: PageScript;
  /** `null` where Oriel has no model to ask. */
  readonly check: Check | null;
  /** Which sentences of a batch to ask the model about: `pickDoubtful` of `../ai/check-rules`. */
  readonly doubtful: Doubtful;
  /** The languages marked "Always translate". The composition root keeps the list on disk. */
  readonly always: {
    get(): readonly string[];
    set(list: readonly string[]): void;
  };
  readonly timers: Timers;
  /** A new token for a document: unguessable, and never used twice. */
  token(): string;
}

// ---------------------------------------------------------------------------------------------------------
// The page script, as main calls it (`page-runner.ts`).

/**
 * Each call answers `null` when the document is not the token's, when the call took too long, or when the
 * answer did not pass main's guard.
 */
export interface PageScript {
  probe(door: PageDoor, token: string): Promise<Probe | null>;
  /**
   * Asks a document that may hold this token already. It carries no script and so puts none anywhere: where there
   * is no script, or another token, the answer is `null`.
   */
  find(door: PageDoor, token: string): Promise<Probe | null>;
  collect(door: PageDoor, token: string, from: string): Promise<Collected | null>;
  apply(door: PageDoor, token: string, writes: readonly Write[]): Promise<Applied | null>;
  restore(door: PageDoor, token: string): Promise<boolean>;
}

// ---------------------------------------------------------------------------------------------------------
// Language files (`language-catalogue.ts`, `pack-store.ts`).

export interface PinnedPart {
  readonly kind: 'model' | 'lex' | 'vocab';
  /** `de-en.model`. The file on the disk is `<id>.zst`. */
  readonly id: string;
  readonly url: string;
  /** The packed file, which is what is fetched and kept. */
  readonly sizeBytes: number;
  readonly sha256: string;
  /** The same file unpacked, which is what the engine gets. */
  readonly rawBytes: number;
  readonly rawSha256: string;
}

export interface PairSpec {
  readonly from: string;
  readonly to: string;
  readonly parts: readonly PinnedPart[];
}

/** A pair's three files, unpacked and checked. */
export interface PairFiles {
  readonly model: Uint8Array;
  readonly lex: Uint8Array;
  readonly vocab: Uint8Array;
}

export interface PackState {
  readonly from: string;
  readonly to: string;
  /** What a download fetches: the three packed files together. */
  readonly sizeBytes: number;
  readonly files: LanguageFiles;
}

export interface Packs extends Store<readonly PackState[]> {
  /** `false` where Oriel keeps nothing on disk: nothing is fetched or removed there. */
  readonly writable: boolean;
  /** There is a pair for this language. */
  has(from: string): boolean;
  download(from: string): void;
  cancel(from: string): void;
  remove(from: string): void;
  /** Unpacked, each part checked against `rawBytes` and `rawSha256`. `null` unless the pair is `ready`. */
  files(from: string): Promise<PairFiles | null>;
  close(): void;
}

// ---------------------------------------------------------------------------------------------------------
// The engine, as the service calls it (`engine-client.ts`), and the view behind it (`engine-view.ts`).

/** `engine`: it stopped, or answered what it may not. `files`: the pair's files are not there. `stopped`: the signal. */
export type EngineFailure = 'engine' | 'files' | 'stopped';

export type EngineAnswer =
  /** As many texts as were sent, in their order, each within its bound. */
  | { readonly ok: true; readonly texts: readonly string[] }
  | { readonly ok: false; readonly why: EngineFailure };

export interface EngineClient {
  /** Never rejects. `texts` keep to the limits of `engine-protocol.ts`; `html` says that they are Oriel's markup. */
  translate(
    from: string,
    to: string,
    texts: readonly string[],
    html: boolean,
    signal: AbortSignal,
  ): Promise<EngineAnswer>;
  close(): void;
}

/** One engine view, from the moment its port is open. What it says is not yet checked: `unknown`. */
export interface EngineLink {
  post(message: ToEngine): void;
  listen(heard: (data: unknown) => void): void;
  /** Resolves when the view's process has ended. */
  readonly gone: Promise<void>;
  end(): void;
}

export interface EngineClientDeps {
  /** Starts a view and opens its port. */
  open(): Promise<EngineLink>;
  /** The engine's binary, checked against its pin. `null`: the engine that answers by rule. */
  wasm(): Promise<Uint8Array | null>;
  files(from: string): Promise<PairFiles | null>;
  readonly timers: Timers;
}
