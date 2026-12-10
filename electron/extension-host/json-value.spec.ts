import { describe, expect, it } from 'vitest';
import { measureJson, type JsonLimits } from './json-value';

const WIDE: JsonLimits = { units: 1_000_000, depth: 16, entries: 4_096 };

describe('measureJson', () => {
  it.each<[string, unknown, number]>([
    ['null', null, 8],
    ['true', true, 8],
    ['false', false, 8],
    ['zero', 0, 8],
    ['a negative fraction', -1.5, 8],
    ['the empty string', '', 0],
    ['a string, by its UTF-16 units', 'héllo', 5],
    ['a string with a pair of surrogates', '😀', 2],
    ['an empty array', [], 8],
    ['an array of two', [1, 'ab'], 8 + 8 + 2],
    ['an empty object', {}, 8],
    ['an object, its keys counted', { ab: 'cde', f: null }, 8 + 2 + 3 + 1 + 8],
    ['nested', { a: [{ b: [] }] }, 8 + 1 + 8 + 8 + 1 + 8],
  ])('takes %s', (_, value, cost) => {
    expect(measureJson(value, WIDE)).toBe(cost);
  });

  it('takes an object of no prototype', () => {
    const value = Object.create(null) as Record<string, unknown>;
    value['a'] = 1;
    expect(measureJson(value, WIDE)).toBe(8 + 1 + 8);
  });

  it('takes an own key named __proto__ as any other', () => {
    const value: unknown = JSON.parse('{"__proto__":1}');
    expect(measureJson(value, WIDE)).toBe(8 + 9 + 8);
  });

  /** An instance of a prototype of its own, as a class would make (the rules allow no class here). */
  const instance: unknown = Object.assign(Object.create({ kind: 'point' }) as object, { x: 1 });

  it.each<[string, unknown]>([
    ['undefined', undefined],
    ['a function', () => 1],
    ['a bigint', 1n],
    ['a symbol', Symbol('s')],
    ['NaN', Number.NaN],
    ['Infinity', Infinity],
    ['-Infinity', -Infinity],
    ['a Date', new Date(0)],
    ['a Map', new Map()],
    ['a Set', new Set()],
    ['a typed array', new Uint8Array(2)],
    ['an ArrayBuffer', new ArrayBuffer(2)],
    ['a RegExp', /a/],
    ['a boxed number', Object(1)],
    ['a boxed string', Object('a')],
    ['an Error', new Error('e')],
    ['an object of another prototype', instance],
    [
      'an array of another prototype',
      Object.setPrototypeOf([1], Object.create(Array.prototype) as object),
    ],
    ['an object with an undefined property', { a: undefined }],
    ['an array holding a function', [() => 1]],
  ])('refuses %s', (_, value) => {
    expect(measureJson(value, WIDE)).toBeNull();
  });

  it('refuses a getter without running it', () => {
    let ran = false;
    const value = {
      get a(): number {
        ran = true;
        return 1;
      },
    };
    expect(measureJson(value, WIDE)).toBeNull();
    expect(ran).toBe(false);
  });

  it('refuses a getter on an array index without running it', () => {
    let ran = false;
    const value: unknown[] = [1];
    Object.defineProperty(value, 0, {
      get: () => {
        ran = true;
        return 1;
      },
    });
    expect(measureJson(value, WIDE)).toBeNull();
    expect(ran).toBe(false);
  });

  it('refuses a symbol key', () => {
    expect(measureJson({ [Symbol('k')]: 1 }, WIDE)).toBeNull();
  });

  it('refuses a property that is not enumerable', () => {
    const value = {};
    Object.defineProperty(value, 'a', { value: 1, enumerable: false });
    expect(measureJson(value, WIDE)).toBeNull();
  });

  it('refuses a holey array', () => {
    const value = [1, , 3];
    expect(measureJson(value, WIDE)).toBeNull();
    expect(measureJson(new Array(3), WIDE)).toBeNull();
  });

  it('refuses an array with a key of another kind', () => {
    const value = Object.assign([1, 2], { extra: 1 });
    expect(measureJson(value, WIDE)).toBeNull();
  });

  it('refuses an array with a hole and an extra key that make up the count', () => {
    const value = Object.assign([1, , 3], { extra: 1 });
    expect(measureJson(value, WIDE)).toBeNull();
  });

  it('refuses a cycle', () => {
    const value: Record<string, unknown> = {};
    value['self'] = value;
    expect(measureJson(value, WIDE)).toBeNull();
    const list: unknown[] = [];
    list.push(list);
    expect(measureJson(list, WIDE)).toBeNull();
  });

  describe('its limits, each at and one past', () => {
    it('units', () => {
      expect(measureJson('x'.repeat(10), { ...WIDE, units: 10 })).toBe(10);
      expect(measureJson('x'.repeat(11), { ...WIDE, units: 10 })).toBeNull();
      // An array (8) of one string of 2.
      expect(measureJson(['ab'], { ...WIDE, units: 10 })).toBe(10);
      expect(measureJson(['abc'], { ...WIDE, units: 10 })).toBeNull();
      // A key counts.
      expect(measureJson({ ab: '' }, { ...WIDE, units: 10 })).toBe(10);
      expect(measureJson({ abc: '' }, { ...WIDE, units: 10 })).toBeNull();
    });

    it('depth', () => {
      const nest = (levels: number): unknown => {
        let value: unknown = 1;
        for (let level = 0; level < levels; level += 1) {
          value = [value];
        }
        return value;
      };
      expect(measureJson(1, { ...WIDE, depth: 0 })).toBe(8);
      expect(measureJson([], { ...WIDE, depth: 0 })).toBeNull();
      expect(measureJson(nest(3), { ...WIDE, depth: 3 })).not.toBeNull();
      expect(measureJson(nest(4), { ...WIDE, depth: 3 })).toBeNull();
      expect(measureJson({ a: { b: {} } }, { ...WIDE, depth: 3 })).not.toBeNull();
      expect(measureJson({ a: { b: { c: {} } } }, { ...WIDE, depth: 3 })).toBeNull();
    });

    it('entries, counted over the whole value', () => {
      expect(measureJson([1, 2, 3], { ...WIDE, entries: 3 })).not.toBeNull();
      expect(measureJson([1, 2, 3, 4], { ...WIDE, entries: 3 })).toBeNull();
      expect(measureJson({ a: [1], b: 2 }, { ...WIDE, entries: 3 })).not.toBeNull();
      expect(measureJson({ a: [1, 2], b: 2 }, { ...WIDE, entries: 3 })).toBeNull();
    });

    it('never recurses deeper than the depth allows, whatever the nesting', () => {
      let value: unknown = 1;
      for (let level = 0; level < 100_000; level += 1) {
        value = { a: value };
      }
      expect(measureJson(value, WIDE)).toBeNull();
    });
  });

  it('refuses an array of ten million elements before reading them', () => {
    const big = new Array<number>(10_000_000).fill(0);
    let reads = 0;
    const counting = new Proxy(big, {
      getOwnPropertyDescriptor(target, key) {
        reads += 1;
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
      ownKeys(target) {
        reads += 1;
        return Reflect.ownKeys(target);
      },
    });
    const started = performance.now();
    expect(measureJson(counting, WIDE)).toBeNull();
    expect(reads).toBe(0);
    expect(performance.now() - started).toBeLessThan(50);
  });

  it('stops at the first string past the units', () => {
    let reads = 0;
    const items = ['x'.repeat(20), ...new Array<string>(100).fill('y')];
    const counting = new Proxy(items, {
      getOwnPropertyDescriptor(target, key) {
        reads += 1;
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    expect(measureJson(counting, { ...WIDE, units: 10 })).toBeNull();
    expect(reads).toBe(1);
  });
});
