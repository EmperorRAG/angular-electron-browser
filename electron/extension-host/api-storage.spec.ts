import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN_KEYS,
  isStorageItems,
  isStorageKey,
  isStorageKeyList,
  isStorageKeys,
  isStorageValue,
  STORAGE,
  STORAGE_LIMITS,
} from './api-storage';

/** `count` distinct keys that each pass. */
const keys = (count: number): string[] => Array.from({ length: count }, (_, n) => `k${n}`);

/** `value` inside `levels` arrays. */
const nested = (levels: number, value: unknown = 1): unknown => {
  let inner = value;
  for (let level = 0; level < levels; level += 1) {
    inner = [inner];
  }
  return inner;
};

describe('the storage API', () => {
  it('is kept to 1 MiB and 512 keys, with the permission storage and five seconds a call', () => {
    expect(STORAGE_LIMITS).toEqual({ bytes: 1_048_576, keys: 512 });
    expect(FORBIDDEN_KEYS).toEqual(['__proto__', 'constructor', 'prototype']);
    for (const operation of Object.values(STORAGE)) {
      expect(operation.permission).toBe('storage');
      expect(operation.ms).toBe(5_000);
    }
    expect(STORAGE.get.args).toBe(isStorageKeys);
    expect(STORAGE.set.args).toBe(isStorageItems);
    expect(STORAGE.remove.args).toBe(isStorageKeyList);
  });
});

describe('isStorageKey', () => {
  it.each(['a', 'A.b-c_9', 'x'.repeat(64), '...', '0', '__proto', 'Constructor'])(
    'takes %j',
    (key) => {
      expect(isStorageKey(key)).toBe(true);
    },
  );

  it.each<[string, unknown]>([
    ['the empty string', ''],
    ['65 characters', 'x'.repeat(65)],
    ['a space', 'a b'],
    ['a letter outside ASCII', 'é'],
    ['a slash', 'a/b'],
    ['a line break', 'a\n'],
    ['__proto__', '__proto__'],
    ['constructor', 'constructor'],
    ['prototype', 'prototype'],
    ['a number', 1],
    ['null', null],
    ['undefined', undefined],
    ['a String object', Object('a')],
    ['an array of a key', ['a']],
  ])('refuses %s', (_what, value) => {
    expect(isStorageKey(value)).toBe(false);
  });
});

describe('isStorageKeyList and isStorageKeys', () => {
  it.each<[string, unknown]>([
    ['one key', ['a']],
    ['512 distinct keys', keys(512)],
  ])('take %s', (_what, value) => {
    expect(isStorageKeyList(value)).toBe(true);
    expect(isStorageKeys(value)).toBe(true);
  });

  it('isStorageKeys also takes null, for every key, and isStorageKeyList does not', () => {
    expect(isStorageKeys(null)).toBe(true);
    expect(isStorageKeyList(null)).toBe(false);
  });

  const sparse = ['a', 'b'];
  delete sparse[0];
  const holey: string[] = [];
  holey[1] = 'b';
  const extra = Object.assign(['a'], { more: 'b' });
  const getter = ['a'];
  Object.defineProperty(getter, 0, { get: () => 'a', enumerable: true });
  // As an array of a class that extends Array would be: Array.isArray takes it, its prototype is another.
  const ofAClass: unknown = Object.setPrototypeOf(['a'], Object.create(Array.prototype) as object);

  it.each<[string, unknown]>([
    ['no keys', []],
    ['513 keys', keys(513)],
    ['a key twice', ['a', 'b', 'a']],
    ['a bad key among good ones', ['a', '__proto__']],
    ['a sparse array', sparse],
    ['an array with a hole at its start', holey],
    ['an array with an extra own property', extra],
    ['an array whose entry is a getter', getter],
    ['an array of a class of its own', ofAClass],
    ['a string', 'a'],
    ['an object with indices', { 0: 'a', length: 1 }],
    ['undefined', undefined],
  ])('refuse %s', (_what, value) => {
    expect(isStorageKeyList(value)).toBe(false);
    expect(isStorageKeys(value)).toBe(false);
  });
});

describe('isStorageItems', () => {
  it.each<[string, unknown]>([
    ['one number', { a: 1 }],
    ['every kind of value', { a: null, b: true, c: -0.5, d: 'text', e: [], f: {} }],
    ['nested arrays and objects', { a: [1, [2, { b: [{ c: 'd' }] }]], e: { f: { g: null } } }],
    ['an object of no prototype', Object.assign(Object.create(null) as object, { a: 1 })],
    ['512 keys', Object.fromEntries(keys(512).map((key) => [key, 0]))],
    ['a value 16 containers deep', { a: nested(16) }],
    ['a nested key that would be no key at the top', JSON.parse('{"a":{"__proto__":1,"a b":2}}')],
  ])('takes %s', (_what, value) => {
    expect(isStorageItems(value)).toBe(true);
  });

  const getter = {};
  Object.defineProperty(getter, 'a', { get: () => 1, enumerable: true });
  const hidden = {};
  Object.defineProperty(hidden, 'a', { value: 1, enumerable: false });
  const nestedGetter = { a: {} };
  Object.defineProperty(nestedGetter.a, 'b', { get: () => 1, enumerable: true });
  const holey: unknown[] = [];
  holey[1] = 'b';

  it.each<[string, unknown]>([
    ['no keys', {}],
    ['513 keys', Object.fromEntries(keys(513).map((key) => [key, 0]))],
    ['a bad key', { 'a b': 1 }],
    ['a key of 65 characters', { ['x'.repeat(65)]: 1 }],
    ['__proto__ as a key, from JSON.parse', JSON.parse('{"__proto__":1}')],
    ['constructor as a key', { constructor: 1 }],
    ['a getter', getter],
    ['a property that is not enumerable', hidden],
    ['a getter deeper in', nestedGetter],
    ['a symbol key', { a: 1, [Symbol('s')]: 2 }],
    ['an object of a class', Object.assign(new EventTarget(), { a: 1 })],
    ['an object of another prototype', Object.assign(Object.create({ a: 1 }) as object, { b: 1 })],
    ['an array of no keys', []],
    ['an array', [1]],
    ['null', null],
    ['a string', 'a'],
    ['NaN', { a: Number.NaN }],
    ['Infinity', { a: Number.POSITIVE_INFINITY }],
    ['undefined', { a: undefined }],
    ['a function', { a: () => 1 }],
    ['a big integer', { a: 1n }],
    ['a Date', { a: new Date(0) }],
    ['a Map', { a: new Map() }],
    ['a value 17 containers deep', { a: nested(17) }],
    ['an array with a hole', { a: holey }],
    ['an array of 0 keys with an own property', { a: Object.assign([], { b: 1 }) }],
  ])('refuses %s', (_what, value) => {
    expect(isStorageItems(value)).toBe(false);
  });

  it('never runs a getter', () => {
    let ran = 0;
    const items = { a: 1 };
    Object.defineProperty(items, 'b', {
      get: () => {
        ran += 1;
        return 2;
      },
      enumerable: true,
    });
    expect(isStorageItems(items)).toBe(false);
    expect(ran).toBe(0);
  });

  it('ends a value that holds itself at the depth limit', () => {
    const ring: { self?: unknown } = {};
    ring.self = ring;
    expect(isStorageItems({ a: ring })).toBe(false);
    expect(isStorageValue(ring)).toBe(false);
  });
});
