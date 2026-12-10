/**
 * The storage part of the API: an extension that holds `storage` keeps data of its own on this computer, as JSON
 * values under keys of its choosing, 1 MiB of UTF-8 and 512 keys at most. Main keeps it, one document for each
 * extension, and reads what is kept as a stranger's file. Imports nothing outside this folder.
 *
 * The guards here judge each call's arguments by their shape. The size of what is kept is main's to judge, on the
 * whole document (`electron/main/extensions/api-storage.ts`).
 */
import { HOST_LIMITS, type Operation } from './ext-protocol';
import type { JsonValue } from './json-value';

export const STORAGE_LIMITS = { bytes: 1024 * 1024, keys: 512 } as const;

/** A key an extension may keep a value under. */
export const STORAGE_KEY = /^[A-Za-z0-9_.-]{1,64}$/;

/** Names no key may have, whatever the pattern allows: each would reach an object's prototype. */
export const FORBIDDEN_KEYS = ['__proto__', 'constructor', 'prototype'] as const;

/**
 * How many containers deep a kept value may go: a string, a number, a boolean or null at the top is 0 deep. A
 * value travels two containers down in every message that carries it, the message and the items of a `set`, the
 * message and the document of a `get`'s answer, and `HOST_LIMITS.message` holds every message to its depth: 14.
 */
export const STORAGE_DEPTH = HOST_LIMITS.message.depth - 2;

/** The keys `get` asks for. null: every key. */
export type StorageKeys = readonly string[] | null;

/** What `set` keeps, and what `get` answers: the values of the keys found. */
export type StorageItems = { readonly [key: string]: JsonValue };

/**
 * What a value costs. `units` and `entries` are counted as `measureJson` counts them (UTF-16 units of every string
 * and key, 8 for any other value; the elements and properties of every array and object), and `leastBytes` is the
 * fewest bytes its JSON can take in UTF-8: a string its units and two quotes, a key the same and a colon, any other
 * scalar one byte, an array or object its two brackets.
 */
export interface StorageCost {
  readonly units: number;
  readonly entries: number;
  readonly leastBytes: number;
}

/**
 * What `measureStorageValue` found: the value's cost, `'refused'` when it is not plain JSON or deeper than
 * `STORAGE_DEPTH`, or `'over'` when it costs more than the room it was given (the walk stops there).
 */
export type StorageMeasure = StorageCost | 'refused' | 'over';

const NO_LIMIT: StorageCost = {
  units: Number.POSITIVE_INFINITY,
  entries: Number.POSITIVE_INFINITY,
  leastBytes: Number.POSITIVE_INFINITY,
};

/** What `null`, a boolean or a number costs in units, as `measureJson` counts it. */
const OTHER = 8;

/** Met a getter, a hole or a property that is not plain data. */
const NOT_DATA = Symbol('not data');

/** The value of `owner`'s own `key` when it is an enumerable data property, never by its getter; else `NOT_DATA`. */
function dataOf(owner: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(owner, key);
  return descriptor !== undefined && descriptor.enumerable === true && 'value' in descriptor
    ? descriptor.value
    : NOT_DATA;
}

/** An array of `Array.prototype`. Whether its own keys are its indices and `length` alone is `hasIndicesOnly`'s. */
function isArrayOfItsOwn(value: unknown): value is readonly unknown[] {
  return Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype;
}

/** No hole, no key but the indices and `length`. */
function hasIndicesOnly(value: readonly unknown[]): boolean {
  return Reflect.ownKeys(value).length === value.length + 1;
}

/** An object of `Object.prototype` or of no prototype, with no symbol key. Its properties are looked at apart. */
function isPlainObject(value: unknown): value is object {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return (
    (prototype === Object.prototype || prototype === null) &&
    Object.getOwnPropertySymbols(value).length === 0
  );
}

/**
 * Walks `value` as a value an extension may keep: null, a boolean, a finite number, a string, or an array or plain
 * object of those, `STORAGE_DEPTH` containers deep at most, read without running a getter. It counts what the value
 * costs and stops as soon as that passes `room` (an array's length is counted before a key of it is read), so a
 * value of any size costs no more work than the room allows.
 */
export function measureStorageValue(value: unknown, room: StorageCost = NO_LIMIT): StorageMeasure {
  let units = 0;
  let entries = 0;
  let leastBytes = 0;
  let over = false;

  const spend = (moreUnits: number, moreEntries: number, moreBytes: number): boolean => {
    units += moreUnits;
    entries += moreEntries;
    leastBytes += moreBytes;
    over = units > room.units || entries > room.entries || leastBytes > room.leastBytes;
    return !over;
  };

  /** `item`, with `depthLeft` containers still allowed in it. False: refused, or over. */
  const walk = (item: unknown, depthLeft: number): boolean => {
    if (item === null || typeof item === 'boolean') {
      return spend(OTHER, 0, 1);
    }
    if (typeof item === 'number') {
      return Number.isFinite(item) && spend(OTHER, 0, 1);
    }
    if (typeof item === 'string') {
      return spend(item.length, 0, item.length + 2);
    }
    if (typeof item !== 'object' || depthLeft < 1) {
      return false;
    }
    if (Array.isArray(item)) {
      if (!isArrayOfItsOwn(item) || !spend(OTHER, item.length, 2) || !hasIndicesOnly(item)) {
        return false;
      }
      for (let index = 0; index < item.length; index += 1) {
        const element = dataOf(item, String(index));
        if (element === NOT_DATA || !walk(element, depthLeft - 1)) {
          return false;
        }
      }
      return true;
    }
    if (!isPlainObject(item)) {
      return false;
    }
    const keys = Object.getOwnPropertyNames(item);
    if (!spend(OTHER, keys.length, 2)) {
      return false;
    }
    for (const key of keys) {
      const element = dataOf(item, key);
      if (
        element === NOT_DATA ||
        !spend(key.length, 0, key.length + 3) ||
        !walk(element, depthLeft - 1)
      ) {
        return false;
      }
    }
    return true;
  };

  if (walk(value, STORAGE_DEPTH)) {
    return { units, entries, leastBytes };
  }
  return over ? 'over' : 'refused';
}

/**
 * A value an extension may keep under a key: null, a boolean, a finite number, a string, or an array or plain
 * object of those, `STORAGE_DEPTH` containers deep at most. Main reads a kept document's values by it too.
 */
export function isStorageValue(value: unknown): value is JsonValue {
  return typeof measureStorageValue(value) === 'object';
}

/** A key an extension may keep a value under: `STORAGE_KEY`, and none of `FORBIDDEN_KEYS`. */
export function isStorageKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    STORAGE_KEY.test(value) &&
    !(FORBIDDEN_KEYS as readonly string[]).includes(value)
  );
}

/** 1 to `STORAGE_LIMITS.keys` keys, each `isStorageKey`, none twice, in a plain array. */
export function isStorageKeyList(value: unknown): value is readonly string[] {
  if (
    !isArrayOfItsOwn(value) ||
    value.length < 1 ||
    value.length > STORAGE_LIMITS.keys ||
    !hasIndicesOnly(value)
  ) {
    return false;
  }
  const seen = new Set<string>();
  for (let index = 0; index < value.length; index += 1) {
    const key = dataOf(value, String(index));
    if (!isStorageKey(key) || seen.has(key)) {
      return false;
    }
    seen.add(key);
  }
  return true;
}

/** null (every key), or what `isStorageKeyList` takes. */
export function isStorageKeys(value: unknown): value is StorageKeys {
  return value === null || isStorageKeyList(value);
}

/**
 * A plain object of 1 to `STORAGE_LIMITS.keys` own keys, each `isStorageKey` and each an enumerable data property
 * whose value `isStorageValue`. How much it holds together is main's to judge.
 */
export function isStorageItems(value: unknown): value is StorageItems {
  if (!isPlainObject(value)) {
    return false;
  }
  const keys = Object.getOwnPropertyNames(value);
  if (keys.length < 1 || keys.length > STORAGE_LIMITS.keys) {
    return false;
  }
  return keys.every((key) => {
    if (!isStorageKey(key)) {
      return false;
    }
    const item = dataOf(value, key);
    return item !== NOT_DATA && isStorageValue(item);
  });
}

export const STORAGE = {
  /** Answers `{ [key]: value }` of the keys found. */
  get: { permission: 'storage', args: isStorageKeys, ms: 5_000 },
  /** Answers null. */
  set: { permission: 'storage', args: isStorageItems, ms: 5_000 },
  /** Answers null. */
  remove: { permission: 'storage', args: isStorageKeyList, ms: 5_000 },
} as const satisfies Readonly<Record<string, Operation<unknown>>>;
