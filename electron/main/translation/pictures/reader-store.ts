/**
 * The files of the picture readers, on the disk and on their way there: one store for each file, made by the
 * model's own download code (`ai/model-store.ts`), so that a reader's file gets what a model's file gets: going on
 * after a break, the watch for a silent connection, the redirect rules, the check of free space, and a hash before
 * it is used whenever it is not as it was when it was hashed.
 *
 *   <userData>/oriel/pictures/<file>        a file, once it has hashed to its pin (`ja.detector.onnx`)
 *   <userData>/oriel/pictures/<file>.part   its download until then
 *   <userData>/oriel/pictures.json          what each file was when it was hashed (`pictures-document.ts`)
 *
 * The files of every reader wait in two lines of their own (`createModelLines`): one is fetched at a time, and one
 * is hashed at a time, and none waits behind a model of gigabytes or a language's files. A reader's four files
 * join the line together, so they are fetched one after the other. When one of them fails, the others are
 * stopped.
 *
 * The reader's page is given a file only read whole from Oriel's own folder, without following a link, at exactly
 * its pinned size, and hashed to its pin once more in memory: what is handed over is the very bytes that hashed.
 *
 * Where Oriel keeps nothing on disk there are no stores: every reader is `absent`, and nothing is fetched or
 * removed. No Electron: the network comes in as `hop`.
 */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import path from 'node:path';
import type { PictureReader } from '@oriel/contract';
import type { FileState } from '../../ai/ai-state';
import type { AddressRule } from '../../ai/download-rules';
import { createModelLines } from '../../ai/job-line';
import type { Hop } from '../../ai/model-download';
import { createModelStore, type ModelStore } from '../../ai/model-store';
import type { Timers } from '../../ipc/throttle';
import type { JsonFile } from '../../services';
import { createStore } from '../../store';
import { pairFiles } from '../pack-state';
import { readerRecord } from './pictures-document';
import { isReaderFileName, readerSize } from './reader-catalogue';
import type { ReaderFiles, ReaderPart, Readers, ReaderSpec } from './types';

/** `O_NOFOLLOW` where the system has it. Windows has none; there the store's `lstat`s have to do. */
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;
/** How much of a file is read, and hashed, at a time. */
const READ_BYTES = 4 * 1024 * 1024;

export interface ReadersDeps {
  /** The readers Oriel offers: `PICTURE_READERS`, or the tests' catalogue (`reader-source.ts`). */
  readonly specs: readonly ReaderSpec[];
  /**
   * The folder the readers' files are kept in, as an absolute path: `<userData>/oriel/pictures`. `null` where
   * Oriel keeps nothing on disk.
   */
  readonly folder: string | null;
  /** The document `pictures`, where what was hashed is recorded. */
  readonly record: JsonFile;
  /** Makes one request and follows nothing (`ai/net-hop.ts`). */
  readonly hop: Hop;
  readonly rule: AddressRule;
  /** The space free in a folder, or `undefined` when the disk will not say. */
  readonly freeBytes?: (folder: string) => number | undefined;
  readonly timers?: Timers;
  /** Instead of the download's own: how long a connection may keep silent. Tests wait less. */
  readonly stallMs?: number;
}

/** One reader, and the store of each of its files in the reader's order. */
interface Kept {
  readonly spec: ReaderSpec;
  readonly stores: readonly ModelStore<ReaderPart>[];
}

/** The reader as the window UI is told: its language, what Download fetches, and where its files stand. */
export function readerState(spec: ReaderSpec, states: readonly FileState[]): PictureReader {
  return {
    from: spec.from,
    sizeBytes: readerSize(spec),
    files: pairFiles(
      spec.parts.map((part) => part.sizeBytes),
      states,
    ),
  };
}

/** Whether two readers' states say the same. */
export function sameReader(one: PictureReader, other: PictureReader): boolean {
  const a = one.files;
  const b = other.files;
  return (
    one.from === other.from &&
    one.sizeBytes === other.sizeBytes &&
    a.kind === b.kind &&
    (a.kind !== 'downloading' || b.kind !== 'downloading' || a.receivedBytes === b.receivedBytes) &&
    (a.kind !== 'failed' || b.kind !== 'failed' || a.reason === b.reason)
  );
}

/**
 * The whole of a kept file, when it is a file of the part's size and no link, and its bytes hash to the part's
 * pin. `null` when it cannot be read so; `'wrong'` when it was read whole and is not the pinned file.
 *
 * The hash is what holds the bytes to the pin: whatever happens to the file while it is read, what is handed on
 * is what hashed. The look at its size only spares reading a file that cannot be the pinned one. It is hashed a
 * piece at a time as it is read, so that main is never held up for long: 160 MB take about 50 ms to hash.
 */
async function readPinned(file: string, part: ReaderPart): Promise<Uint8Array | 'wrong' | null> {
  let handle: FileHandle;
  try {
    handle = await open(file, constants.O_RDONLY | NO_FOLLOW);
  } catch {
    return null;
  }
  try {
    const stats = await handle.stat();
    if (!stats.isFile() || stats.size !== part.sizeBytes) {
      return null;
    }
    const bytes = new Uint8Array(part.sizeBytes);
    const hash = createHash('sha256');
    for (let at = 0; at < bytes.length;) {
      const { bytesRead } = await handle.read(
        bytes,
        at,
        Math.min(READ_BYTES, bytes.length - at),
        at,
      );
      if (bytesRead <= 0) {
        return null;
      }
      hash.update(bytes.subarray(at, at + bytesRead));
      at += bytesRead;
    }
    return hash.digest('hex') === part.sha256 ? bytes : 'wrong';
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

export function createReaders(deps: ReadersDeps): Readers {
  const folder = deps.folder === null ? null : path.resolve(deps.folder);
  // The readers' own lines: a download of theirs never waits behind a model's or a language's.
  const lines = createModelLines();
  const kept: readonly Kept[] = deps.specs.map((spec) => ({
    spec,
    stores:
      folder === null
        ? []
        : spec.parts.map((part) =>
            createModelStore<ReaderPart>({
              model: part,
              folder,
              record: readerRecord(deps.record, part),
              isFileName: isReaderFileName,
              noun: "a picture reader's file",
              hop: deps.hop,
              rule: deps.rule,
              freeBytes: deps.freeBytes,
              lines,
              timers: deps.timers,
              stallMs: deps.stallMs,
            }),
          ),
  }));

  const stateOf = (reader: Kept): PictureReader =>
    readerState(
      reader.spec,
      reader.stores.map((store) => store.get()),
    );
  const store = createStore<readonly PictureReader[]>(kept.map(stateOf));
  let closed = false;

  /** Says the readers' states anew, when one of them says something new. */
  function publish(): void {
    const now = store.get();
    const next = kept.map(stateOf);
    const changed = next.some((reader, at) => {
      const before = now[at];
      return before === undefined || !sameReader(reader, before);
    });
    if (changed) {
      store.set(next);
    }
  }

  const readerOf = (from: string): Kept | undefined =>
    kept.find((reader) => reader.spec.from === from);

  const stops: (() => void)[] = [];
  for (const reader of kept) {
    for (const part of reader.stores) {
      let last: FileState['kind'] = part.get().kind;
      stops.push(
        part.subscribe((state) => {
          const failedNow = state.kind === 'failed' && last !== 'failed';
          last = state.kind;
          // One file of the reader could not be had: the reader cannot be either, so the others stop.
          if (failedNow && !closed) {
            for (const other of reader.stores) {
              if (other !== part) {
                other.cancel();
              }
            }
          }
          publish();
        }),
      );
    }
  }

  /** The part's file, read whole and held to its pin; `null` when it cannot be had. */
  async function pinned(part: ModelStore<ReaderPart>): Promise<Uint8Array | null> {
    // A file that is not as it was when it was hashed is hashed again first, and deleted when it is not the pin.
    if (!(await part.confirm())) {
      return null;
    }
    const at = part.path();
    const read = at === null ? null : await readPinned(at, part.model);
    if (closed || read === null) {
      return null;
    }
    if (read === 'wrong') {
      // Changed in place since it was looked at: of no use, and fetched anew next time.
      console.error("Oriel: a picture reader's file is not as it was pinned.");
      part.remove();
      return null;
    }
    return read;
  }

  return {
    get: store.get,
    subscribe: store.subscribe,
    writable: folder !== null,

    has: (from) => readerOf(from) !== undefined,

    download(from) {
      const reader = readerOf(from);
      // After `close` every store refuses a download of its own (`ModelStore.close`); this module keeps its word
      // without leaning on that.
      if (closed || !reader) {
        return;
      }
      // Each file joins the line in its turn: the four are fetched one after the other.
      for (const part of reader.stores) {
        part.download();
      }
    },

    cancel(from) {
      if (closed) {
        return;
      }
      for (const part of readerOf(from)?.stores ?? []) {
        part.cancel();
      }
    },

    remove(from) {
      if (closed) {
        return;
      }
      for (const part of readerOf(from)?.stores ?? []) {
        part.remove();
      }
    },

    async files(from) {
      const reader = readerOf(from);
      if (
        closed ||
        !reader ||
        reader.stores.length === 0 ||
        stateOf(reader).files.kind !== 'ready'
      ) {
        return null;
      }
      const found = new Map<ReaderPart['kind'], Uint8Array>();
      for (const part of reader.stores) {
        const bytes = await pinned(part);
        if (bytes === null) {
          return null;
        }
        found.set(part.model.kind, bytes);
      }
      const detector = found.get('detector');
      const encoder = found.get('encoder');
      const decoder = found.get('decoder');
      const vocab = found.get('vocab');
      const files: ReaderFiles | null =
        detector && encoder && decoder && vocab ? { detector, encoder, decoder, vocab } : null;
      return files;
    },

    close() {
      if (closed) {
        return;
      }
      closed = true;
      for (const stop of stops.splice(0)) {
        stop();
      }
      for (const reader of kept) {
        for (const part of reader.stores) {
          part.close();
        }
      }
    },
  };
}
