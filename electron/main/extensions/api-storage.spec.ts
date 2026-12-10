import { describe, expect, it } from 'vitest';
import type { JsonFile, Storage } from '../services';
import { createMemoryStorage } from '../persistence/memory-storage';
import { createStorageApi, readStorageDocument } from './api-storage';

const MIB = 1024 * 1024;

/** The caller main names: the extension `id`, with a signal nothing aborts. */
const as = (id: string): { readonly id: string; readonly signal: AbortSignal } => ({
  id,
  signal: new AbortController().signal,
});

/** The handlers over `storage`, wired as main wires them: each extension's own document `ext-<id>`. */
function over(storage: Storage) {
  return createStorageApi({ file: (id) => storage.file(`ext-${id}`) });
}

/** A document that starts as `saved` and records every write. */
function recording(saved?: unknown): JsonFile & { readonly writes: unknown[] } {
  let value = saved;
  const writes: unknown[] = [];
  return {
    writes,
    read: () => value,
    write(next) {
      writes.push(next);
      value = next;
    },
  };
}

describe('the storage API in main', () => {
  it('answers what is kept: everything, or the keys asked for that are there', async () => {
    const api = over(createMemoryStorage());

    expect(await api.get(null, as('one'))).toEqual({ ok: true, value: {} });
    expect(await api.set({ a: 1, b: 'x' }, as('one'))).toEqual({ ok: true, value: null });
    expect(await api.get(null, as('one'))).toEqual({ ok: true, value: { a: 1, b: 'x' } });
    expect(await api.get(['a', 'z'], as('one'))).toEqual({ ok: true, value: { a: 1 } });
    expect(await api.get(['z'], as('one'))).toEqual({ ok: true, value: {} });
  });

  it('lays new values over what is kept', async () => {
    const storage = createMemoryStorage({ 'ext-one': { a: 1, b: 2 } });
    const api = over(storage);

    expect(await api.set({ b: [3], c: { d: null } }, as('one'))).toEqual({ ok: true, value: null });
    expect(storage.file('ext-one').read()).toEqual({ a: 1, b: [3], c: { d: null } });
  });

  it('keeps one document for each extension, named by the caller alone', async () => {
    const storage = createMemoryStorage();
    const api = over(storage);

    await api.set({ a: 'one' }, as('one'));
    await api.set({ b: 'two' }, as('two'));

    expect(await api.get(null, as('one'))).toEqual({ ok: true, value: { a: 'one' } });
    expect(await api.get(null, as('two'))).toEqual({ ok: true, value: { b: 'two' } });
    expect(await api.get(['a'], as('two'))).toEqual({ ok: true, value: {} });
    expect(storage.file('ext-one').read()).toEqual({ a: 'one' });
    expect(storage.file('ext-two').read()).toEqual({ b: 'two' });

    await api.remove(['a'], as('two'));
    expect(storage.file('ext-one').read()).toEqual({ a: 'one' });
  });

  describe('its limit of 1 MiB of UTF-8', () => {
    // `{"a":"…"}` is 8 bytes and the value's: each "é" is one character and two bytes.
    const fits = (MIB - 8) / 2;

    it('takes a document of exactly 1 MiB, counted in bytes', async () => {
      const file = recording();
      const api = createStorageApi({ file: () => file });

      expect(await api.set({ a: 'é'.repeat(fits) }, as('one'))).toEqual({ ok: true, value: null });
      expect(file.writes).toHaveLength(1);
      expect(Buffer.byteLength(JSON.stringify(file.writes[0]), 'utf8')).toBe(MIB);
    });

    it('answers quota for one byte more, and writes nothing', async () => {
      const file = recording({ kept: true });
      const api = createStorageApi({ file: () => file });

      // Fewer characters than a mebibyte, but more bytes.
      const value = 'é'.repeat(fits + 1);
      expect(JSON.stringify({ a: value }).length).toBeLessThan(MIB);
      expect(await api.set({ a: value }, as('one'))).toEqual({ ok: false, error: 'quota' });
      expect(file.writes).toEqual([]);
      expect(file.read()).toEqual({ kept: true });
    });

    it('counts what is kept already together with what comes', async () => {
      const storage = createMemoryStorage();
      const api = over(storage);
      await api.set({ a: 'x'.repeat(MIB / 2) }, as('one'));
      const before = storage.file('ext-one').read();

      expect(await api.set({ b: 'x'.repeat(MIB / 2) }, as('one'))).toEqual({
        ok: false,
        error: 'quota',
      });
      expect(storage.file('ext-one').read()).toBe(before);
    });
  });

  it('answers quota for a 513th key, and writes nothing', async () => {
    const full = Object.fromEntries(Array.from({ length: 512 }, (_, n) => [`k${n}`, n]));
    const file = recording(full);
    const api = createStorageApi({ file: () => file });

    expect(await api.set({ k0: 'again' }, as('one'))).toEqual({ ok: true, value: null });
    expect(file.writes).toHaveLength(1);
    expect(await api.set({ more: 1 }, as('one'))).toEqual({ ok: false, error: 'quota' });
    expect(file.writes).toHaveLength(1);
    expect(Object.keys(file.read() as object)).toHaveLength(512);
  });

  describe('what one answer can carry', () => {
    /** An array of `length` numbers. */
    const numbers = (length: number): number[] => Array.from({ length }, (_, n) => n);

    it('answers quota once the whole document could not be answered to get(null), and writes nothing', async () => {
      // Each set is small, but every key brings 501 entries: an answer holds 4,096 with its own four.
      const storage = createMemoryStorage();
      const api = over(storage);
      for (let n = 0; n < 8; n += 1) {
        expect(await api.set({ [`k${n}`]: numbers(500) }, as('one'))).toEqual({
          ok: true,
          value: null,
        });
      }
      const before = storage.file('ext-one').read();

      expect(await api.set({ k8: numbers(500) }, as('one'))).toEqual({ ok: false, error: 'quota' });
      expect(storage.file('ext-one').read()).toBe(before);
      const all = await api.get(null, as('one'));
      expect(all.ok && Object.keys(all.value as object)).toHaveLength(8);
    });

    it('takes a document whose answer holds exactly 4,096 entries, and not one more', async () => {
      // The message's 4, the document's two keys, and the values' entries.
      const file = recording({ k0: numbers(4_000) });
      const api = createStorageApi({ file: () => file });

      expect(await api.set({ k1: numbers(91) }, as('one'))).toEqual({ ok: false, error: 'quota' });
      expect(file.writes).toEqual([]);
      expect(await api.set({ k1: numbers(90) }, as('one'))).toEqual({ ok: true, value: null });
      expect(file.writes).toHaveLength(1);
    });

    it('reads a document on disk that no answer could carry as empty', () => {
      const saved = Object.fromEntries(
        Array.from({ length: 9 }, (_, n) => [`k${n}`, numbers(500)]),
      );
      expect(readStorageDocument(saved).size).toBe(0);
    });

    it('drops a value on disk deeper than an answer can carry, and keeps the others', () => {
      let deep: unknown = 1;
      for (let level = 0; level < 15; level += 1) {
        deep = [deep];
      }
      let fits: unknown = 1;
      for (let level = 0; level < 14; level += 1) {
        fits = [fits];
      }
      expect([...readStorageDocument({ deep, fits, a: 1 }).keys()]).toEqual(['fits', 'a']);
    });
  });

  describe('a document read once', () => {
    /** A document whose every look at its own keys is counted. */
    function counted(target: object): { readonly document: object; readonly looks: () => number } {
      let looks = 0;
      const document = new Proxy(target, {
        ownKeys(inner) {
          looks += 1;
          return Reflect.ownKeys(inner);
        },
      });
      return { document, looks: () => looks };
    }

    it('is not walked again while the storage answers the same object', async () => {
      const { document, looks } = counted({ a: 1, b: { c: 'x' } });
      const api = createStorageApi({ file: () => recording(document) });

      expect(await api.get(['a'], as('one'))).toEqual({ ok: true, value: { a: 1 } });
      const first = looks();
      expect(first).toBeGreaterThan(0);
      expect(await api.get(null, as('one'))).toEqual({ ok: true, value: { a: 1, b: { c: 'x' } } });
      expect(await api.get(['b'], as('one'))).toEqual({ ok: true, value: { b: { c: 'x' } } });
      expect(looks()).toBe(first);
    });

    it('is judged anew when something else wrote it', async () => {
      const storage = createMemoryStorage({ 'ext-one': { a: 1 } });
      const api = over(storage);

      expect(await api.get(null, as('one'))).toEqual({ ok: true, value: { a: 1 } });
      storage.file('ext-one').write({ a: 2, 'a b': 3 });
      expect(await api.get(null, as('one'))).toEqual({ ok: true, value: { a: 2 } });
    });

    it('counts what it wrote itself, without walking it again', async () => {
      const storage = createMemoryStorage();
      const api = over(storage);
      await api.set({ a: 'x'.repeat(MIB / 2) }, as('one'));
      await api.set({ b: 1 }, as('one'));

      expect(await api.set({ c: 'x'.repeat(MIB / 2) }, as('one'))).toEqual({
        ok: false,
        error: 'quota',
      });
      await api.remove(['a'], as('one'));
      expect(await api.set({ c: 'x'.repeat(MIB / 2) }, as('one'))).toEqual({
        ok: true,
        value: null,
      });
      expect(storage.file('ext-one').read()).toEqual({ b: 1, c: 'x'.repeat(MIB / 2) });
    });
  });

  describe('remove', () => {
    it('drops the keys and writes the rest', async () => {
      const file = recording({ a: 1, b: 2, c: 3 });
      const api = createStorageApi({ file: () => file });

      expect(await api.remove(['a', 'c'], as('one'))).toEqual({ ok: true, value: null });
      expect(file.writes).toEqual([{ b: 2 }]);
    });

    it('writes nothing at all once the last key is gone, so the storage deletes the file', async () => {
      const file = recording({ a: 1 });
      const api = createStorageApi({ file: () => file });

      expect(await api.remove(['a'], as('one'))).toEqual({ ok: true, value: null });
      expect(file.writes).toEqual([undefined]);
      expect(await api.get(null, as('one'))).toEqual({ ok: true, value: {} });
    });

    it('counts a key that is not there as no error', async () => {
      const file = recording({ a: 1 });
      const api = createStorageApi({ file: () => file });

      expect(await api.remove(['z'], as('one'))).toEqual({ ok: true, value: null });
      expect(file.writes).toEqual([{ a: 1 }]);
    });
  });

  describe('a document on disk, read as a stranger’s file', () => {
    const tooMany = Object.fromEntries(Array.from({ length: 513 }, (_, n) => [`k${n}`, n]));

    it.each<[string, unknown]>([
      ['nothing', undefined],
      ['null', null],
      ['an array', [{ a: 1 }]],
      ['a string', 'a'],
      ['a number', 7],
      ['an object of 513 keys', tooMany],
      ['an object over 1 MiB', { a: 'x'.repeat(MIB) }],
      ['an object over 1 MiB in bytes alone', { a: 'é'.repeat(MIB / 2) }],
    ])('is empty when it is %s', async (_what, saved) => {
      expect(readStorageDocument(saved).size).toBe(0);
      const api = createStorageApi({ file: () => recording(saved) });
      expect(await api.get(null, as('one'))).toEqual({ ok: true, value: {} });
    });

    it('keeps its other entries when one has a bad key or a value that is not JSON', async () => {
      const deep: unknown[] = [];
      let inner = deep;
      for (let level = 0; level < 20; level += 1) {
        const next: unknown[] = [];
        inner.push(next);
        inner = next;
      }
      const saved = {
        good: 1,
        'a b': 2,
        ['x'.repeat(65)]: 3,
        prototype: 4,
        nan: Number.NaN,
        gone: undefined,
        when: new Date(0),
        deep,
        also: { fine: [true, null, 'text'] },
      };

      expect([...readStorageDocument(saved)]).toEqual([
        ['good', 1],
        ['also', { fine: [true, null, 'text'] }],
      ]);
      expect(await createStorageApi({ file: () => recording(saved) }).get(null, as('one'))).toEqual(
        {
          ok: true,
          value: { good: 1, also: { fine: [true, null, 'text'] } },
        },
      );
    });

    it('never lets "__proto__" reach a prototype, nor answers it', async () => {
      const saved: unknown = JSON.parse('{"__proto__":{"polluted":true},"a":1}');
      const file = recording(saved);
      const api = createStorageApi({ file: () => file });

      const read = readStorageDocument(saved);
      expect([...read.keys()]).toEqual(['a']);

      const all = await api.get(null, as('one'));
      expect(all).toEqual({ ok: true, value: { a: 1 } });
      const value = all.ok ? all.value : null;
      expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
      expect(Object.hasOwn(value as object, '__proto__')).toBe(false);
      expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
      expect(await api.get(['a'], as('one'))).toEqual({ ok: true, value: { a: 1 } });

      // What is written back is the document without it.
      await api.set({ b: 2 }, as('one'));
      expect(file.writes).toEqual([{ a: 1, b: 2 }]);
      expect(Object.hasOwn(file.writes[0] as object, '__proto__')).toBe(false);
    });

    it('answers a Map, never a plain object', () => {
      expect(readStorageDocument({ a: 1 })).toBeInstanceOf(Map);
      expect(readStorageDocument(null)).toBeInstanceOf(Map);
    });
  });

  describe('a storage that throws', () => {
    it.each<[string, () => JsonFile]>([
      [
        'when the document is asked for',
        () => {
          throw new Error('no document');
        },
      ],
      [
        'when it is read',
        () => ({
          read: () => {
            throw new Error('unreadable');
          },
          write: () => undefined,
        }),
      ],
      [
        'when it is written',
        () => ({
          read: () => ({ a: 1 }),
          write: () => {
            throw new Error('unwritable');
          },
        }),
      ],
    ])('answers failed %s', async (what, file) => {
      const api = createStorageApi({ file });
      const failed = { ok: false, error: 'failed' };

      expect(await api.set({ a: 2 }, as('one'))).toEqual(failed);
      expect(await api.remove(['a'], as('one'))).toEqual(failed);
      if (what !== 'when it is written') {
        expect(await api.get(null, as('one'))).toEqual(failed);
      }
    });
  });
});
