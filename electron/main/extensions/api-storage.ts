/**
 * Main's handlers for `storage.*`: the data an extension keeps on this computer, one document for each extension
 * (`ext-<id>`), read as a stranger's file and held to `STORAGE_LIMITS`. Pure: the documents come in as `JsonFile`s.
 *
 * Which document is the caller's alone: main names the extension that called (`caller.id`), and nothing in the
 * arguments names a document. The guard of the arguments, the permission `storage` and the time limit are checked
 * on the generic path of main's calls before a handler runs.
 */
import type { Answer } from '../../extension-host/ext-protocol';
import { isStorageKey, isStorageValue, STORAGE_LIMITS } from '../../extension-host/api-storage';
import type { JsonValue } from '../../extension-host/json-value';
import type { JsonFile } from '../services';
import type { NamespaceHandlers } from './types';

export interface StorageApiDeps {
  /** The document of the extension's data. The wiring: `(id) => storage.file(\`ext-${id}\`)`. */
  file(id: string): JsonFile;
}

const NOTHING: ReadonlyMap<string, JsonValue> = new Map();

/** The bytes of `value` as JSON in UTF-8, or null when it cannot be written as JSON. */
function bytesOf(value: unknown): number | null {
  try {
    const text: string | undefined = JSON.stringify(value);
    return text === undefined ? null : Buffer.byteLength(text, 'utf8');
  } catch {
    return null;
  }
}

/** An object of `Object.prototype` or of no prototype. */
function isPlainObject(value: unknown): value is object {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** The document as one object, as it is written and measured. */
function objectOf(entries: ReadonlyMap<string, JsonValue>): { readonly [key: string]: JsonValue } {
  return Object.fromEntries(entries);
}

/** Within `STORAGE_LIMITS`: the keys counted, and the bytes of the whole document as JSON in UTF-8. */
function withinLimits(entries: ReadonlyMap<string, JsonValue>): boolean {
  if (entries.size > STORAGE_LIMITS.keys) {
    return false;
  }
  const bytes = bytesOf(objectOf(entries));
  return bytes !== null && bytes <= STORAGE_LIMITS.bytes;
}

/**
 * What a document of an extension's data holds, read as a stranger's file: anything can change it while Oriel is
 * closed. Not a plain object, more than `STORAGE_LIMITS.keys` own keys, or over `STORAGE_LIMITS.bytes` of UTF-8 as
 * JSON: nothing. Otherwise every entry whose key is not `isStorageKey` or whose value is not `isStorageValue` is
 * dropped, and the rest kept, in a `Map`, so that no key reaches a prototype.
 */
export function readStorageDocument(saved: unknown): ReadonlyMap<string, JsonValue> {
  if (!isPlainObject(saved)) {
    return NOTHING;
  }
  const keys = Reflect.ownKeys(saved);
  if (keys.length > STORAGE_LIMITS.keys) {
    return NOTHING;
  }
  const bytes = bytesOf(saved);
  if (bytes === null || bytes > STORAGE_LIMITS.bytes) {
    return NOTHING;
  }
  const entries = new Map<string, JsonValue>();
  for (const key of keys) {
    if (!isStorageKey(key)) {
      continue;
    }
    const descriptor = Object.getOwnPropertyDescriptor(saved, key);
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) {
      continue;
    }
    const value: unknown = descriptor.value;
    if (isStorageValue(value)) {
      entries.set(key, value);
    }
  }
  return entries;
}

export function createStorageApi(deps: StorageApiDeps): NamespaceHandlers<'storage'> {
  /** Runs `work` on the caller's document; a throw of the storage answers `failed`. */
  function onDocument(
    id: string,
    work: (file: JsonFile, entries: ReadonlyMap<string, JsonValue>) => Answer,
  ): Answer {
    try {
      const file = deps.file(id);
      return work(file, readStorageDocument(file.read()));
    } catch {
      return { ok: false, error: 'failed' };
    }
  }

  return {
    get: (keys, caller) =>
      onDocument(caller.id, (_file, entries) => {
        if (keys === null) {
          return { ok: true, value: objectOf(entries) };
        }
        const found = new Map<string, JsonValue>();
        for (const key of keys) {
          const value = entries.get(key);
          if (value !== undefined) {
            found.set(key, value);
          }
        }
        return { ok: true, value: objectOf(found) };
      }),

    set: (items, caller) =>
      onDocument(caller.id, (file, entries) => {
        const next = new Map(entries);
        for (const [key, value] of Object.entries(items)) {
          next.set(key, value);
        }
        if (!withinLimits(next)) {
          return { ok: false, error: 'quota' };
        }
        file.write(objectOf(next));
        return { ok: true, value: null };
      }),

    remove: (keys, caller) =>
      onDocument(caller.id, (file, entries) => {
        const next = new Map(entries);
        for (const key of keys) {
          next.delete(key);
        }
        // Nothing left is no document at all: the storage then deletes its file.
        file.write(next.size === 0 ? undefined : objectOf(next));
        return { ok: true, value: null };
      }),
  };
}
