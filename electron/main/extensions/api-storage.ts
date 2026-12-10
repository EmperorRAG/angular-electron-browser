/**
 * Main's handlers for `storage.*`: the data an extension keeps on this computer, one document for each extension
 * (`ext-<id>`), read as a stranger's file and held to `STORAGE_LIMITS`, and to what one answer can carry. Pure:
 * the documents come in as `JsonFile`s.
 *
 * Which document is the caller's alone: main names the extension that called (`caller.id`), and nothing in the
 * arguments names a document. The guard of the arguments, the permission `storage` and the time limit are checked
 * on the generic path of main's calls before a handler runs.
 */
import {
  isStorageKey,
  measureStorageValue,
  type StorageCost,
  STORAGE_LIMITS,
} from '../../extension-host/api-storage';
import { type Answer, HOST_LIMITS } from '../../extension-host/ext-protocol';
import type { JsonValue } from '../../extension-host/json-value';
import type { JsonFile } from '../services';
import type { NamespaceHandlers } from './types';

export interface StorageApiDeps {
  /** The document of the extension's data. The wiring: `(id) => storage.file(\`ext-${id}\`)`. */
  file(id: string): JsonFile;
}

/** One kept value, with what it costs: `bytes` of its JSON in UTF-8, `units` and `entries` as a message counts. */
interface Kept {
  readonly value: JsonValue;
  readonly bytes: number;
  readonly units: number;
  readonly entries: number;
}

/** A document as judged: what it keeps, and the sums the limits are held to. */
interface Judged {
  readonly kept: ReadonlyMap<string, Kept>;
  /** The whole document as JSON, in UTF-8. */
  readonly bytes: number;
  /** The `result` message that answers `get(null)` with the whole document, as `measureJson` counts it. */
  readonly units: number;
  readonly entries: number;
}

/**
 * What `{ type: 'result', n, ok: true, value: {} }` costs as `measureJson` counts it: 8 for the message, the units
 * of its four keys and of `'result'`, 8 each for `n` and `ok`, and 8 for the document; four entries. The document's
 * own keys and values come on top.
 */
const RESULT_UNITS =
  8 + 'type'.length + 'result'.length + 'n'.length + 8 + 'ok'.length + 8 + 'value'.length + 8;
const RESULT_ENTRIES = 4;

/** Sums `kept` into a judged document. */
function judged(kept: ReadonlyMap<string, Kept>): Judged {
  // `{` and `}`, a comma between entries, and each entry's `"key":` (a key is ASCII that JSON never escapes).
  let bytes = 2 + Math.max(0, kept.size - 1);
  let units = RESULT_UNITS;
  let entries = RESULT_ENTRIES + kept.size;
  for (const [key, each] of kept) {
    bytes += key.length + 3 + each.bytes;
    units += key.length + each.units;
    entries += each.entries;
  }
  return { kept, bytes, units, entries };
}

const EMPTY: Judged = judged(new Map());

/**
 * Within `STORAGE_LIMITS` (the keys, and the bytes of the whole document as JSON in UTF-8), and small enough that
 * the answer to `get(null)` passes `HOST_LIMITS.message`: past that, the generic path of main's calls would answer
 * `failed` to every `get` of the whole document.
 */
function withinLimits(document: Judged): boolean {
  return (
    document.kept.size <= STORAGE_LIMITS.keys &&
    document.bytes <= STORAGE_LIMITS.bytes &&
    document.units <= HOST_LIMITS.message.units &&
    document.entries <= HOST_LIMITS.message.entries
  );
}

/** The bytes of a value that `measureStorageValue` took, as JSON in UTF-8. Such a value has no getter to run. */
function bytesOf(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

/** A value of an extension's, with its cost; null when it is not one `measureStorageValue` takes. */
function keptOf(value: unknown): Kept | null {
  const cost = measureStorageValue(value);
  return typeof cost === 'object' ? withCost(value as JsonValue, cost) : null;
}

function withCost(value: JsonValue, cost: StorageCost): Kept {
  return { value, bytes: bytesOf(value), units: cost.units, entries: cost.entries };
}

/** An object of `Object.prototype` or of no prototype. */
function isPlainObject(value: unknown): value is object {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Judges a document read from disk, as a stranger's file. Not a plain object, more than `STORAGE_LIMITS.keys` own
 * keys, or over the limits as a whole: nothing. Every entry is measured, a dropped one too, and the walk stops as
 * soon as the entries together pass what one message may hold or the fewest bytes they can take pass
 * `STORAGE_LIMITS.bytes`, so a document of any size costs no more than that. An entry whose key is not
 * `isStorageKey`, or whose value is not plain JSON within `STORAGE_DEPTH` (read without running a getter), is dropped
 * and the rest kept, in a `Map`, so that no key reaches a prototype. The bytes counted are those of every entry
 * whose value is plain JSON within that depth, kept or dropped for its key.
 */
function judge(saved: unknown): Judged {
  if (!isPlainObject(saved)) {
    return EMPTY;
  }
  const keys = Reflect.ownKeys(saved);
  if (keys.length > STORAGE_LIMITS.keys) {
    return EMPTY;
  }
  let room: StorageCost = {
    units: HOST_LIMITS.message.units,
    entries: HOST_LIMITS.message.entries,
    leastBytes: STORAGE_LIMITS.bytes,
  };
  let bytes = 2;
  let counted = 0;
  const kept = new Map<string, Kept>();
  for (const key of keys) {
    if (typeof key !== 'string') {
      continue;
    }
    room = {
      units: room.units - key.length,
      entries: room.entries - 1,
      leastBytes: room.leastBytes - (key.length + 3),
    };
    if (room.units < 0 || room.entries < 0 || room.leastBytes < 0) {
      return EMPTY;
    }
    const descriptor = Object.getOwnPropertyDescriptor(saved, key);
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) {
      continue;
    }
    const value: unknown = descriptor.value;
    const cost = measureStorageValue(value, room);
    if (cost === 'over') {
      return EMPTY;
    }
    if (cost === 'refused') {
      continue;
    }
    room = {
      units: room.units - cost.units,
      entries: room.entries - cost.entries,
      leastBytes: room.leastBytes - cost.leastBytes,
    };
    const each = withCost(value as JsonValue, cost);
    bytes +=
      Buffer.byteLength(JSON.stringify(key), 'utf8') + 1 + each.bytes + (counted > 0 ? 1 : 0);
    counted += 1;
    if (bytes > STORAGE_LIMITS.bytes) {
      return EMPTY;
    }
    if (isStorageKey(key)) {
      kept.set(key, each);
    }
  }
  const document = judged(kept);
  return withinLimits(document) ? document : EMPTY;
}

/**
 * What a document of an extension's data holds, read as a stranger's file: anything can change it while Oriel is
 * closed. Not a plain object, more than `STORAGE_LIMITS.keys` own keys, over `STORAGE_LIMITS.bytes` of UTF-8 as
 * JSON, or more than one answer to `get(null)` could carry: nothing. Otherwise every entry whose key is not
 * `isStorageKey` or whose value is not `isStorageValue` is dropped, and the rest kept, in a `Map`, so that no key
 * reaches a prototype.
 */
export function readStorageDocument(saved: unknown): ReadonlyMap<string, JsonValue> {
  const values = new Map<string, JsonValue>();
  for (const [key, each] of judge(saved).kept) {
    values.set(key, each.value);
  }
  return values;
}

/** The document as one object, as it is written and answered: own properties only. */
function objectOf(kept: ReadonlyMap<string, Kept>): { readonly [key: string]: JsonValue } {
  return Object.fromEntries([...kept].map(([key, each]) => [key, each.value]));
}

export function createStorageApi(deps: StorageApiDeps): NamespaceHandlers<'storage'> {
  /**
   * Each document as judged, by the very object its `JsonFile` answers. Both storages answer the same object until
   * the next write, so a document is read and judged once, and again only when something else wrote it.
   */
  const judgedBy = new WeakMap<object, Judged>();

  function current(file: JsonFile): Judged {
    const saved = file.read();
    if (typeof saved !== 'object' || saved === null) {
      return EMPTY;
    }
    let found = judgedBy.get(saved);
    if (found === undefined) {
      found = judge(saved);
      judgedBy.set(saved, found);
    }
    return found;
  }

  /** Writes `document` whole; nothing left is no document at all, and the storage then deletes its file. */
  function write(file: JsonFile, document: Judged): void {
    if (document.kept.size === 0) {
      file.write(undefined);
      return;
    }
    const written = objectOf(document.kept);
    file.write(written);
    judgedBy.set(written, document);
  }

  /** Runs `work` on the caller's document; a throw of the storage answers `failed`. */
  function onDocument(id: string, work: (file: JsonFile, document: Judged) => Answer): Answer {
    try {
      const file = deps.file(id);
      return work(file, current(file));
    } catch {
      return { ok: false, error: 'failed' };
    }
  }

  return {
    get: (keys, caller) =>
      onDocument(caller.id, (_file, document) => {
        if (keys === null) {
          return { ok: true, value: objectOf(document.kept) };
        }
        const found = new Map<string, Kept>();
        for (const key of keys) {
          const each = document.kept.get(key);
          if (each !== undefined) {
            found.set(key, each);
          }
        }
        return { ok: true, value: objectOf(found) };
      }),

    set: (items, caller) =>
      onDocument(caller.id, (file, document) => {
        const next = new Map(document.kept);
        for (const [key, value] of Object.entries(items)) {
          const each = keptOf(value);
          if (each === null) {
            // The guard took what it should not have: nothing is kept of it.
            return { ok: false, error: 'failed' };
          }
          next.set(key, each);
        }
        const result = judged(next);
        if (!withinLimits(result)) {
          return { ok: false, error: 'quota' };
        }
        write(file, result);
        return { ok: true, value: null };
      }),

    remove: (keys, caller) =>
      onDocument(caller.id, (file, document) => {
        const next = new Map(document.kept);
        for (const key of keys) {
          next.delete(key);
        }
        write(file, judged(next));
        return { ok: true, value: null };
      }),
  };
}
