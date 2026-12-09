import { describe, expect, it } from 'vitest';
import type { Checked } from '../../ai/ai-document';
import { createMemoryStorage } from '../../persistence/memory-storage';
import {
  changePicturesDocument,
  readerRecord,
  readPicturesDocument,
  savedPicturesDocument,
} from './pictures-document';

const PART = { id: 'ja.detector', sha256: 'a'.repeat(64) };
const GOOD: Checked = { size: 10, mtimeMs: 1, ctimeMs: 2, ino: 3, sha256: PART.sha256 };

const fresh = () => createMemoryStorage().file('pictures');

describe('readPicturesDocument', () => {
  it('reads nothing out of what is not a document', () => {
    for (const saved of [
      undefined,
      null,
      1,
      'x',
      [],
      [GOOD],
      { checked: [GOOD] },
      { checked: 'x' },
    ]) {
      expect(readPicturesDocument(saved)).toEqual({ checked: new Map() });
    }
  });

  it('keeps only records of readers’ files, as they are written', () => {
    const read = readPicturesDocument({
      checked: {
        'ja.detector': GOOD,
        'ja.encoder': { ...GOOD, size: 0 },
        'ja.decoder': { ...GOOD, sha256: 'A'.repeat(64) },
        'ja.vocab': { ...GOOD, ino: -1 },
        'ko.vocab': { ...GOOD, mtimeMs: Number.POSITIVE_INFINITY },
        'ko.detector': { ...GOOD, size: 1.5 },
        'ja-en.model': GOOD,
        'ja.detector.onnx': GOOD,
        '../ja.encoder': GOOD,
        __proto__: GOOD,
        'ko.encoder': { ...GOOD, extra: 'dropped' },
      },
      always: ['ja'],
      extra: 'dropped',
    });
    expect([...read.checked.keys()]).toEqual(['ja.detector', 'ko.encoder']);
    expect(read.checked.get('ko.encoder')).toEqual(GOOD);
  });

  it('keeps no more records than Oriel could have written', () => {
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    const ids = Array.from(
      { length: 100 },
      (_, at) => `x${letters[Math.floor(at / 26)] ?? 'z'}${letters[at % 26] ?? 'z'}.detector`,
    );
    const read = readPicturesDocument({ checked: Object.fromEntries(ids.map((id) => [id, GOOD])) });
    expect(read.checked.size).toBe(32);
    expect([...read.checked.keys()]).toEqual(ids.slice(0, 32));
  });

  it('writes no document when it holds no record, and only its records otherwise', () => {
    expect(savedPicturesDocument({ checked: new Map() })).toBeUndefined();
    expect(savedPicturesDocument({ checked: new Map([['ja.vocab', GOOD]]) })).toEqual({
      checked: { 'ja.vocab': GOOD },
    });
  });
});

describe('changePicturesDocument', () => {
  it('writes nothing when the change gives the document it was given', () => {
    let writes = 0;
    const inner = fresh();
    const file = {
      read: () => inner.read(),
      write: (value: unknown) => (writes++, inner.write(value)),
    };
    changePicturesDocument(file, (now) => now);
    expect(writes).toBe(0);
    readerRecord(file, PART).forget();
    expect(writes).toBe(0);
    readerRecord(file, PART).keep(GOOD);
    expect(writes).toBe(1);
  });

  it('drops, on the next write, whatever a stranger put beside the records', () => {
    const file = fresh();
    file.write({ checked: { 'ja.vocab': GOOD, 'ja-en.model': GOOD }, always: ['ja'] });
    readerRecord(file, PART).keep(GOOD);
    expect(file.read()).toEqual({ checked: { 'ja.vocab': GOOD, 'ja.detector': GOOD } });
  });
});

describe('readerRecord', () => {
  it('holds only the very file that was hashed, to its own pin', () => {
    const file = fresh();
    const record = readerRecord(file, PART);
    expect(record.holds(GOOD)).toBe(false);
    record.keep(GOOD);
    expect(record.holds(GOOD)).toBe(true);
    expect(record.holds({ ...GOOD, size: 11 })).toBe(false);
    expect(record.holds({ ...GOOD, mtimeMs: 9 })).toBe(false);
    expect(record.holds({ ...GOOD, ino: 9 })).toBe(false);
    expect(record.holds({ ...GOOD, ctimeMs: 9 })).toBe(false);
    expect(readerRecord(file, { ...PART, sha256: 'b'.repeat(64) }).holds(GOOD)).toBe(false);
    expect(readerRecord(file, { ...PART, id: 'ja.encoder' }).holds(GOOD)).toBe(false);
  });

  it('keeps and forgets one file and no other', () => {
    const file = fresh();
    readerRecord(file, PART).keep(GOOD);
    readerRecord(file, { ...PART, id: 'ja.vocab' }).keep(GOOD);
    readerRecord(file, PART).forget();
    expect(readerRecord(file, PART).holds(GOOD)).toBe(false);
    expect(readerRecord(file, { ...PART, id: 'ja.vocab' }).holds(GOOD)).toBe(true);
    expect(file.read()).toEqual({ checked: { 'ja.vocab': GOOD } });
    readerRecord(file, { ...PART, id: 'ja.vocab' }).forget();
    expect(file.read()).toBeUndefined();
  });
});
