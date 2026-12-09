/**
 * The files of the languages Oriel translates from, on the disk and on their way there: one store for each file,
 * made by the model's own download code (`ai/model-store.ts`), so that a language file gets what a model's file
 * gets: going on after a break, the watch for a silent connection, the redirect rules, the check of free space,
 * and a hash before it is used whenever it is not as it was when it was hashed.
 *
 *   <userData>/oriel/translation/<id>.zst        a file, packed, once it has hashed to its pin (`de-en.model.zst`)
 *   <userData>/oriel/translation/<id>.zst.part   its download until then
 *   <userData>/oriel/translation.json            what each file was when it was hashed (`translation-document.ts`)
 *
 * The files of every language wait in two lines of their own (`createModelLines`): one is fetched at a time, and
 * one is hashed at a time, and none waits behind a model of gigabytes. A pair's three files join the line
 * together, so they are fetched one after the other. When one of them fails, the others are stopped.
 *
 * The engine is given a file only unpacked and checked against both of its pins (`unpack.ts`). A file that does
 * not unpack to its pin is deleted, so that the next download fetches it anew.
 *
 * Where Oriel keeps nothing on disk there are no stores: every pair is `absent`, and nothing is fetched or
 * removed. No Electron: the network comes in as `hop`.
 */
import { constants } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import path from 'node:path';
import type { FileState } from '../ai/ai-state';
import type { AddressRule } from '../ai/download-rules';
import { createModelLines } from '../ai/job-line';
import type { Hop } from '../ai/model-download';
import { createModelStore, type ModelStore } from '../ai/model-store';
import type { Timers } from '../ipc/throttle';
import type { JsonFile } from '../services';
import { createStore } from '../store';
import { isPackFileName, packFileName } from './language-catalogue';
import { packState, samePack } from './pack-state';
import { languageRecord } from './translation-document';
import type { PackState, Packs, PairFiles, PairSpec, PinnedPart } from './types';
import { unpack } from './unpack';

/** `O_NOFOLLOW` where the system has it. Windows has none; there the store's `lstat`s have to do. */
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;

export interface PacksDeps {
  /** The pairs Oriel offers: `LANGUAGE_PAIRS`, or the tests' catalogue. */
  readonly pairs: readonly PairSpec[];
  /**
   * The folder language files are kept in, as an absolute path: `<userData>/oriel/translation`. `null` where
   * Oriel keeps nothing on disk.
   */
  readonly folder: string | null;
  /** The document `translation`, where what was hashed is recorded. */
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

/** A part of a pair as its store keeps it: with the name of its file on the disk. */
type KeptPart = PinnedPart & { readonly file: string };

/** One pair, and the store of each of its files in the pair's order. */
interface Pack {
  readonly pair: PairSpec;
  readonly stores: readonly ModelStore<KeptPart>[];
}

/** Reads the whole of a kept file, when it is a file of `size` bytes and no link; `null` otherwise. */
async function readKept(file: string, size: number): Promise<Uint8Array | null> {
  let handle: FileHandle;
  try {
    handle = await open(file, constants.O_RDONLY | NO_FOLLOW);
  } catch {
    return null;
  }
  try {
    const stats = await handle.stat();
    if (!stats.isFile() || stats.size !== size) {
      return null;
    }
    const bytes = new Uint8Array(size);
    for (let at = 0; at < size;) {
      const { bytesRead } = await handle.read(bytes, at, size - at, at);
      if (bytesRead <= 0) {
        return null;
      }
      at += bytesRead;
    }
    return bytes;
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

export function createPacks(deps: PacksDeps): Packs {
  const folder = deps.folder === null ? null : path.resolve(deps.folder);
  // The language files' own lines: a download of theirs never waits behind a model's.
  const lines = createModelLines();
  const packs: readonly Pack[] = deps.pairs.map((pair) => ({
    pair,
    stores:
      folder === null
        ? []
        : pair.parts.map((part) =>
            createModelStore({
              model: { ...part, file: packFileName(part) },
              folder,
              record: languageRecord(deps.record, part),
              isFileName: isPackFileName,
              noun: 'a language file',
              hop: deps.hop,
              rule: deps.rule,
              freeBytes: deps.freeBytes,
              lines,
              timers: deps.timers,
              stallMs: deps.stallMs,
            }),
          ),
  }));

  const stateOf = (pack: Pack): PackState =>
    packState(
      pack.pair,
      pack.stores.map((store) => store.get()),
    );
  const store = createStore<readonly PackState[]>(packs.map(stateOf));
  let closed = false;

  /** Says the pairs' states anew, when one of them says something new. */
  function publish(): void {
    const now = store.get();
    const next = packs.map(stateOf);
    const changed = next.some((pack, at) => {
      const before = now[at];
      return before === undefined || !samePack(pack, before);
    });
    if (changed) {
      store.set(next);
    }
  }

  const packOf = (from: string): Pack | undefined => packs.find((pack) => pack.pair.from === from);

  const stops: (() => void)[] = [];
  for (const pack of packs) {
    for (const part of pack.stores) {
      let last: FileState['kind'] = part.get().kind;
      stops.push(
        part.subscribe((state) => {
          const failedNow = state.kind === 'failed' && last !== 'failed';
          last = state.kind;
          // One file of the pair could not be had: the pair cannot be either, so the others stop.
          if (failedNow && !closed) {
            for (const other of pack.stores) {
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

  /** The part's file, unpacked and checked; `null` when it cannot be had. */
  async function unpacked(part: ModelStore<KeptPart>): Promise<Uint8Array | null> {
    // A file that is not as it was when it was hashed is hashed again first, and deleted when it is not the pin.
    if (!(await part.confirm())) {
      return null;
    }
    const at = part.path();
    const packed = at === null ? null : await readKept(at, part.model.sizeBytes);
    if (packed === null || closed) {
      return null;
    }
    const result = await unpack(packed, part.model);
    if (!result.ok) {
      // Not the file it was, or one that does not unpack to its pin: of no use, and fetched anew next time.
      console.error(`Oriel: a language file is not as it was pinned (${result.why}).`);
      part.remove();
      return null;
    }
    return result.bytes;
  }

  return {
    get: store.get,
    subscribe: store.subscribe,
    writable: folder !== null,

    has: (from) => packOf(from) !== undefined,

    download(from) {
      const pack = packOf(from);
      // After `close` every store refuses a download, a cancel and a removal of its own (`ModelStore.close`), so
      // no test can tell this check from theirs. It stays, here and below, so that this module keeps its word
      // without leaning on what another does inside.
      if (closed || !pack) {
        return;
      }
      // Each file joins the line in its turn: the three are fetched one after the other.
      for (const part of pack.stores) {
        part.download();
      }
    },

    cancel(from) {
      if (closed) {
        return;
      }
      for (const part of packOf(from)?.stores ?? []) {
        part.cancel();
      }
    },

    remove(from) {
      if (closed) {
        return;
      }
      for (const part of packOf(from)?.stores ?? []) {
        part.remove();
      }
    },

    async files(from) {
      const pack = packOf(from);
      if (closed || !pack || pack.stores.length === 0 || stateOf(pack).files.kind !== 'ready') {
        return null;
      }
      const found = new Map<PinnedPart['kind'], Uint8Array>();
      for (const part of pack.stores) {
        const bytes = await unpacked(part);
        if (bytes === null) {
          return null;
        }
        found.set(part.model.kind, bytes);
      }
      const model = found.get('model');
      const lex = found.get('lex');
      const vocab = found.get('vocab');
      const files: PairFiles | null = model && lex && vocab ? { model, lex, vocab } : null;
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
      for (const pack of packs) {
        for (const part of pack.stores) {
          part.close();
        }
      }
    },
  };
}
