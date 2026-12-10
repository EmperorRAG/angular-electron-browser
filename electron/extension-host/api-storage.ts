/**
 * The storage part of the API: an extension that holds `storage` keeps data of its own on this computer, as JSON
 * values under keys of its choosing, 1 MiB of UTF-8 and 512 keys at most. Main keeps it, one document for each
 * extension, and reads what is kept as a stranger's file. Imports nothing outside this folder.
 *
 * The guards here judge each call's arguments by their shape. The size of what is kept is main's to judge, on the
 * whole document (`electron/main/extensions/api-storage.ts`).
 */
import type { Operation } from './ext-protocol';
import type { JsonValue } from './json-value';

export const STORAGE_LIMITS = { bytes: 1024 * 1024, keys: 512 } as const;

/** A key an extension may keep a value under. */
export const STORAGE_KEY = /^[A-Za-z0-9_.-]{1,64}$/;

/** Names no key may have, whatever the pattern allows: each would reach an object's prototype. */
export const FORBIDDEN_KEYS = ['__proto__', 'constructor', 'prototype'] as const;

/** How many containers deep a kept value may go: a string, a number, a boolean or null at the top is 0 deep. */
export const STORAGE_DEPTH = 16;

/** The keys `get` asks for. null: every key. */
export type StorageKeys = readonly string[] | null;

/** What `set` keeps, and what `get` answers: the values of the keys found. */
export type StorageItems = { readonly [key: string]: JsonValue };

/** Met a getter, a hole or a property that is not plain data. */
const NOT_DATA = Symbol('not data');

/** The value of `owner`'s own `key` when it is an enumerable data property, never by its getter; else `NOT_DATA`. */
function dataOf(owner: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(owner, key);
  return descriptor !== undefined && descriptor.enumerable === true && 'value' in descriptor
    ? descriptor.value
    : NOT_DATA;
}

/** An array of `Array.prototype` whose own keys are its indices and `length` alone: no hole, no other key. */
function isPlainArray(value: object): value is readonly unknown[] {
  return (
    Array.isArray(value) &&
    Object.getPrototypeOf(value) === Array.prototype &&
    Reflect.ownKeys(value).length === value.length + 1
  );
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

/** `value` is plain JSON with at most `depth` containers in it, read without running a getter. */
function isJson(value: unknown, depth: number): boolean {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return true;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (typeof value !== 'object' || depth < 1) {
    return false;
  }
  if (Array.isArray(value)) {
    if (!isPlainArray(value)) {
      return false;
    }
    for (let index = 0; index < value.length; index += 1) {
      const item = dataOf(value, String(index));
      if (item === NOT_DATA || !isJson(item, depth - 1)) {
        return false;
      }
    }
    return true;
  }
  if (!isPlainObject(value)) {
    return false;
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    const item = dataOf(value, key);
    if (item === NOT_DATA || !isJson(item, depth - 1)) {
      return false;
    }
  }
  return true;
}

/**
 * A value an extension may keep under a key: null, a boolean, a finite number, a string, or an array or plain
 * object of those, `STORAGE_DEPTH` containers deep at most. Main reads a kept document's values by it too.
 */
export function isStorageValue(value: unknown): value is JsonValue {
  return isJson(value, STORAGE_DEPTH);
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
    typeof value !== 'object' ||
    value === null ||
    !isPlainArray(value) ||
    value.length < 1 ||
    value.length > STORAGE_LIMITS.keys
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
