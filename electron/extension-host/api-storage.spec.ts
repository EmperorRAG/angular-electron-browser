import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN_KEYS,
  isStorageItems,
  isStorageKey,
  isStorageKeyList,
  isStorageKeys,
  isStorageValue,
  measureStorageValue,
  STORAGE,
  STORAGE_DEPTH,
  STORAGE_LIMITS,
} from './api-storage';
import { HOST_LIMITS } from './ext-protocol';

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
    ['a value 14 containers deep', { a: nested(14) }],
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
    ['a value 15 containers deep', { a: nested(15) }],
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

describe('STORAGE_DEPTH', () => {
  it('leaves a value room for the two containers of every message that carries it', () => {
    // A call's message and its items; an answer's message and its document.
    expect(STORAGE_DEPTH).toBe(HOST_LIMITS.message.depth - 2);
    expect(STORAGE_DEPTH).toBe(14);
  });
});

describe('measureStorageValue', () => {
  it('counts units and entries as a message is counted, and the fewest bytes of the JSON', () => {
    expect(measureStorageValue(null)).toEqual({ units: 8, entries: 0, leastBytes: 1 });
    expect(measureStorageValue('héllo')).toEqual({ units: 5, entries: 0, leastBytes: 7 });
    // [ 1, "ab" ]: 8 + 8 + 2 units, two entries; at least [] + 1 + "ab".
    expect(measureStorageValue([1, 'ab'])).toEqual({ units: 18, entries: 2, leastBytes: 7 });
    // { "k": true }: 8 + 1 + 8 units, one entry; at least {} + "k": + 1.
    expect(measureStorageValue({ k: true })).toEqual({ units: 17, entries: 1, leastBytes: 7 });
    for (const value of [null, 'héllo', [1, 'ab'], { k: true }, { a: [{ b: 'x' }, 2.5, false] }]) {
      const cost = measureStorageValue(value);
      expect(typeof cost).toBe('object');
      const least = typeof cost === 'object' ? cost.leastBytes : Number.NaN;
      expect(least).toBeLessThanOrEqual(new TextEncoder().encode(JSON.stringify(value)).length);
    }
  });

  it('refuses what is not plain JSON, or is too deep', () => {
    expect(measureStorageValue(Number.NaN)).toBe('refused');
    expect(measureStorageValue({ a: new Date(0) })).toBe('refused');
    expect(measureStorageValue(nested(STORAGE_DEPTH))).not.toBe('refused');
    expect(measureStorageValue(nested(STORAGE_DEPTH + 1))).toBe('refused');
  });

  it('stops once the value passes the room it is given, before it reads an array past it', () => {
    const room = { units: 1_000, entries: 10, leastBytes: 1_000 };
    expect(measureStorageValue('x'.repeat(999), room)).toBe('over');
    expect(measureStorageValue('x'.repeat(998), room)).toEqual({
      units: 998,
      entries: 0,
      leastBytes: 1_000,
    });
    expect(
      measureStorageValue(
        Array.from({ length: 11 }, () => 0),
        room,
      ),
    ).toBe('over');

    // An array far past the room is refused by its length alone: no element of it is read.
    let read = 0;
    const huge = new Proxy(new Array<number>(1_000_000).fill(0), {
      getOwnPropertyDescriptor(target, key) {
        read += 1;
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    expect(measureStorageValue(huge, room)).toBe('over');
    expect(read).toBe(0);
  });
});
