/**
 * The storage part of the API: an extension that holds `storage` keeps data of its own on this computer, as JSON
 * values under keys of its choosing, 1 MB and 512 keys at most. Main keeps it, one document for each extension,
 * and reads what is kept as a stranger's file. Imports nothing outside this folder.
 *
 * Stand-in of part C's lead commit: every guard answers false until C3 writes it.
 */
import type { Operation } from './ext-protocol';
import type { JsonValue } from './json-value';

export const STORAGE_LIMITS = { bytes: 1024 * 1024, keys: 512 } as const;

/** A key an extension may keep a value under. */
export const STORAGE_KEY = /^[A-Za-z0-9_.-]{1,64}$/;

/** Names no key may have, whatever the pattern allows: each would reach an object's prototype. */
export const FORBIDDEN_KEYS = ['__proto__', 'constructor', 'prototype'] as const;

/** The keys `get` asks for. null: every key. */
export type StorageKeys = readonly string[] | null;

/** What `set` keeps, and what `get` answers: the values of the keys found. */
export type StorageItems = { readonly [key: string]: JsonValue };

/** Stand-in of part C's lead commit: answers false until C3 writes it. */
export function isStorageKey(value: unknown): value is string {
  void value;
  return false;
}

/** Stand-in of part C's lead commit: answers false until C3 writes it. */
export function isStorageKeys(value: unknown): value is StorageKeys {
  void value;
  return false;
}

/** Stand-in of part C's lead commit: answers false until C3 writes it. */
export function isStorageKeyList(value: unknown): value is readonly string[] {
  void value;
  return false;
}

/** Stand-in of part C's lead commit: answers false until C3 writes it. */
export function isStorageItems(value: unknown): value is StorageItems {
  void value;
  return false;
}

export const STORAGE = {
  /** Answers `{ [key]: value }` of the keys found. */
  get: { permission: 'storage', args: isStorageKeys, ms: 5_000 },
  /** Answers null. */
  set: { permission: 'storage', args: isStorageItems, ms: 5_000 },
  /** Answers null. */
  remove: { permission: 'storage', args: isStorageKeyList, ms: 5_000 },
} as const satisfies Readonly<Record<string, Operation<unknown>>>;
