import { describe, expect, it } from 'vitest';
import type { Checked } from '../ai/ai-document';
import { createMemoryStorage } from '../persistence/memory-storage';
import {
  alwaysTranslate,
  languageRecord,
  MAX_ALWAYS,
  readTranslationDocument,
  savedTranslationDocument,
} from './translation-document';

const PART = { id: 'de-en.model', sha256: 'a'.repeat(64) };
const GOOD: Checked = { size: 10, mtimeMs: 1, ctimeMs: 2, ino: 3, sha256: PART.sha256 };

const fresh = () => createMemoryStorage().file('translation');

describe('readTranslationDocument', () => {
  it('reads nothing out of what is not a document', () => {
    for (const saved of [undefined, null, 1, 'x', [], [GOOD]]) {
      expect(readTranslationDocument(saved)).toEqual({ checked: new Map(), always: [] });
    }
  });

  it('keeps only records of language files, as they are written', () => {
    const read = readTranslationDocument({
      checked: {
        'de-en.model': GOOD,
        'ja-en.lex': { ...GOOD, size: 0 },
        'de-en.vocab': { ...GOOD, sha256: 'A'.repeat(64) },
        'de-en.lex': { ...GOOD, ino: -1 },
        'fieldwork-small': GOOD,
        '../de-en.model': GOOD,
        __proto__: GOOD,
        'ja-en.model': { ...GOOD, extra: 'dropped' },
      },
      extra: 'dropped',
    });
    expect([...read.checked.keys()]).toEqual(['de-en.model', 'ja-en.model']);
    expect(read.checked.get('ja-en.model')).toEqual(GOOD);
  });

  it('keeps no more records than Oriel could have written', () => {
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    // A hundred files of a hundred pairs, each record as Oriel writes one.
    const ids = Array.from({ length: 100 }, (_, at) => {
      const from = `x${letters[Math.floor(at / 26)] ?? 'z'}${letters[at % 26] ?? 'z'}`;
      return `${from}-en.model`;
    });
    const read = readTranslationDocument({
      checked: Object.fromEntries(ids.map((id) => [id, GOOD])),
    });
    expect(read.checked.size).toBe(64);
    expect([...read.checked.keys()]).toEqual(ids.slice(0, 64));
  });

  it('keeps each language code of "Always translate" once, and nothing else', () => {
    const read = readTranslationDocument({
      always: ['de', 'ja', 'de', 'DE', 'en-GB', 3, null, '../', 'deu'],
    });
    expect(read.always).toEqual(['de', 'ja', 'deu']);
    const many = Array.from(
      { length: 40 },
      (_, at) => `a${String.fromCharCode(97 + (at % 26))}${at >= 26 ? 'x' : ''}`,
    );
    expect(readTranslationDocument({ always: many }).always).toHaveLength(MAX_ALWAYS);
    expect(readTranslationDocument({ always: 'de' }).always).toEqual([]);
  });

  it('writes no document when both parts are empty', () => {
    expect(savedTranslationDocument({ checked: new Map(), always: [] })).toBeUndefined();
    expect(savedTranslationDocument({ checked: new Map(), always: ['de'] })).toEqual({
      always: ['de'],
    });
  });
});

describe('the two parts of the document', () => {
  it('are written without erasing each other', () => {
    const file = fresh();
    const always = alwaysTranslate(file);
    const record = languageRecord(file, PART);
    always.set(['ja']);
    record.keep(GOOD);
    always.set(['ja', 'de']);
    expect(record.holds(GOOD)).toBe(true);
    record.forget();
    expect(always.get()).toEqual(['ja', 'de']);
    record.keep(GOOD);
    always.set([]);
    expect(record.holds(GOOD)).toBe(true);
    expect(file.read()).toEqual({ checked: { 'de-en.model': GOOD } });
  });
});

describe('languageRecord', () => {
  it('holds only the very file that was hashed, to its own pin', () => {
    const file = fresh();
    const record = languageRecord(file, PART);
    expect(record.holds(GOOD)).toBe(false);
    record.keep(GOOD);
    expect(record.holds(GOOD)).toBe(true);
    expect(record.holds({ ...GOOD, mtimeMs: 9 })).toBe(false);
    expect(record.holds({ ...GOOD, ino: 9 })).toBe(false);
    expect(record.holds({ ...GOOD, ctimeMs: 9 })).toBe(false);
    expect(languageRecord(file, { ...PART, sha256: 'b'.repeat(64) }).holds(GOOD)).toBe(false);
    expect(languageRecord(file, { ...PART, id: 'de-en.lex' }).holds(GOOD)).toBe(false);
  });

  it('forgets one file and no other', () => {
    const file = fresh();
    languageRecord(file, PART).keep(GOOD);
    languageRecord(file, { ...PART, id: 'de-en.lex' }).keep(GOOD);
    languageRecord(file, PART).forget();
    expect(languageRecord(file, PART).holds(GOOD)).toBe(false);
    expect(languageRecord(file, { ...PART, id: 'de-en.lex' }).holds(GOOD)).toBe(true);
  });
});

describe('alwaysTranslate', () => {
  it('keeps the list it is given, each code once, and drops what is not a code', () => {
    const file = fresh();
    const always = alwaysTranslate(file);
    expect(always.get()).toEqual([]);
    always.set(['de', 'ja', 'de', 'Deutsch', '']);
    expect(always.get()).toEqual(['de', 'ja']);
    expect(alwaysTranslate(file).get()).toEqual(['de', 'ja']);
  });

  it('writes nothing when the list is as it was', () => {
    let writes = 0;
    const inner = fresh();
    const file = {
      read: () => inner.read(),
      write: (value: unknown) => (writes++, inner.write(value)),
    };
    const always = alwaysTranslate(file);
    always.set(['de']);
    always.set(['de']);
    expect(writes).toBe(1);
  });
});
