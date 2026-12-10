/** The shapes of picture translation in the main process. None of it imports `electron`. */
import type { PictureReader, TabPictures } from '@oriel/contract';

import type { PictureMime, ReadLine, ToReader } from '../../../engines/reader-protocol';
import type { PictureList, Shown } from '../../../page-script/picture-shapes';
import type { Timers } from '../../ipc/throttle';
import type { Store } from '../../store';
import type { EngineClient, EngineSites, Packs, PageDoor, TabFacts } from '../types';

// ---------------------------------------------------------------------------------------------------------
// The page.

/** A tab's page in the document it shows now, as the translation service holds it (`Translation.pageOf`). */
export interface TabPage {
  readonly facts: TabFacts;
  readonly door: PageDoor;
  /** The token of the tab's document. */
  readonly token: string;
  /**
   * Runs `work` after the tab's earlier calls to its page. `null`: the tab has left this document, or
   * `signal` was aborted before the work's turn came.
   */
  call<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T | null>;
}

/** What main reads of a `pixels` answer: the PNG's bytes, checked against its header. */
export type PixelsRead =
  | {
      readonly ok: true;
      readonly width: number;
      readonly height: number;
      readonly bytes: Uint8Array;
    }
  | { readonly ok: false; readonly why: 'tainted' | 'gone' | 'empty' };

/** Main's calls to the page script for pictures (`page-runner.ts`). `null`: as for the script's other calls. */
export interface PictureCalls {
  pictures(door: PageDoor, token: string): Promise<PictureList | null>;
  pixels(door: PageDoor, token: string, id: number): Promise<PixelsRead | null>;
  overlay(door: PageDoor, token: string, shown: Shown): Promise<boolean | null>;
  clear(door: PageDoor, token: string): Promise<boolean>;
}

// ---------------------------------------------------------------------------------------------------------
// A picture's bytes, and the fetch.

export interface PictureBytes {
  readonly mime: PictureMime;
  readonly bytes: Uint8Array;
}

/**
 * Why a picture was not fetched. `address`: not an address Oriel fetches. `private`: its host is, or names,
 * an address that is not a public one. `proxy`: the system sends this address through a proxy, and main
 * goes round none. `status`: the server refused. `type`: not a picture Oriel reads. `size`: too large.
 * `network`: no answer in time. `stopped`: the signal.
 */
export type FetchRefusal =
  'address' | 'private' | 'proxy' | 'status' | 'type' | 'size' | 'network' | 'stopped';

export type Fetched =
  | { readonly ok: true; readonly picture: PictureBytes }
  | { readonly ok: false; readonly why: FetchRefusal };

/**
 * Fetches a picture again, without cookies. `referrer` is sent as `Referer`, and `null` sends none.
 * It never rejects.
 */
export type PictureFetch = (
  url: string,
  referrer: string | null,
  signal: AbortSignal,
) => Promise<Fetched>;

// ---------------------------------------------------------------------------------------------------------
// The reader.

/** `picture`: this picture cannot be read, and the reader goes on. The others end a run. */
export type ReadFailure = 'picture' | 'reader' | 'files' | 'stopped';

export type ReadAnswer =
  | {
      readonly ok: true;
      readonly width: number;
      readonly height: number;
      readonly lines: readonly ReadLine[];
    }
  | { readonly ok: false; readonly why: ReadFailure };

export interface ReaderClient {
  /** It never rejects. */
  read(from: string, picture: PictureBytes, signal: AbortSignal): Promise<ReadAnswer>;
  close(): void;
}

export interface ReaderLink {
  post(message: ToReader): void;
  listen(heard: (data: unknown) => void): void;
  /** Resolves when the view's process has ended. */
  readonly gone: Promise<void>;
  end(): void;
}

export interface ReaderClientDeps {
  open(): Promise<ReaderLink>;
  /** The pinned binary, checked. `null`: the reader that answers by rule. */
  wasm(): Promise<Uint8Array | null>;
  files(from: string): Promise<ReaderFiles | null>;
  readonly timers: Timers;
}

// ---------------------------------------------------------------------------------------------------------
// The reader's files.

export interface ReaderPart {
  readonly kind: 'detector' | 'encoder' | 'decoder' | 'vocab';
  /** `ja.detector`. */
  readonly id: string;
  /** The name on the disk: `ja.detector.onnx`, `ja.vocab.txt`. */
  readonly file: string;
  readonly url: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface ReaderSpec {
  readonly from: string;
  readonly parts: readonly ReaderPart[];
}

export interface ReaderFiles {
  readonly detector: Uint8Array;
  readonly encoder: Uint8Array;
  readonly decoder: Uint8Array;
  readonly vocab: Uint8Array;
}

export interface Readers extends Store<readonly PictureReader[]> {
  /** `false` where Oriel keeps nothing on disk: nothing is fetched or removed. */
  readonly writable: boolean;
  has(from: string): boolean;
  download(from: string): void;
  cancel(from: string): void;
  remove(from: string): void;
  /** Each part read whole and held to its size and SHA-256. `null` unless the reader is `ready`. */
  files(from: string): Promise<ReaderFiles | null>;
  close(): void;
}

// ---------------------------------------------------------------------------------------------------------
// The service.

export interface Pictures {
  stateOf(tabId: string): TabPictures;
  /** The tab went to another document, crashed or closed. */
  pageGone(tabId: string): void;
  onChange(listener: (tabId: string) => void): () => void;
  /** "Translate pictures": reads the pictures of the tab's page that have no overlay yet. */
  translate(tabId: string, from: string): void;
  /** Stops the tab's run and takes its overlays away. */
  showOriginal(tabId: string): void;
  readonly readers: Store<readonly PictureReader[]>;
  readonly writable: boolean;
  download(from: string): void;
  cancel(from: string): void;
  remove(from: string): void;
  close(): void;
}

export interface PicturesDeps {
  /** `Translation.pageOf`. */
  pageOf(tabId: string): TabPage | null;
  readonly script: PictureCalls;
  readonly readers: Readers;
  /** The languages' files: a picture's text is translated as a page's is. */
  readonly packs: Pick<Packs, 'get' | 'has' | 'download' | 'cancel' | 'subscribe' | 'writable'>;
  readonly reader: ReaderClient;
  readonly engine: Pick<EngineClient, 'translate'>;
  /** `Translation.sites`: the engine's stops by site, one count with page translation. */
  readonly sites: EngineSites;
  readonly fetch: PictureFetch;
  readonly timers: Timers;
}

/** What one run has counted. */
export interface PictureCounts {
  readonly done: number;
  readonly total: number;
  readonly lines: number;
  readonly skipped: number;
  readonly more: boolean;
}

export type PictureJobEnd =
  | { readonly ok: true; readonly counts: PictureCounts }
  | {
      readonly ok: false;
      readonly why: 'reader' | 'files' | 'engine' | 'page' | 'stopped';
      readonly counts: PictureCounts;
    };

export interface PictureJobDeps {
  readonly page: {
    pictures(): Promise<PictureList | null>;
    pixels(id: number): Promise<PixelsRead | null>;
    overlay(shown: Shown): Promise<boolean | null>;
  };
  readonly from: string;
  readonly to: string;
  /** Handed to `fetch` as its referrer. `null`: none is sent. */
  readonly referrer: string | null;
  readonly fetch: PictureFetch;
  readonly reader: ReaderClient;
  readonly engine: Pick<EngineClient, 'translate'>;
  readonly timers: Timers;
  readonly signal: AbortSignal;
  progress(counts: PictureCounts): void;
}
