import { describe, expect, it } from 'vitest';
import type { JsonFile } from '../services';
import {
  type AiDocument,
  asItWas,
  changeAiDocument,
  type Checked,
  checkedRecord,
  readAiDocument,
  savedAiDocument,
} from './ai-document';

const good: Checked = {
  size: 4096,
  mtimeMs: 1_700_000_000_123.25,
  ctimeMs: 1_700_000_000_456.5,
  ino: 8_650_752,
  sha256: 'a'.repeat(64),
};
const MODEL = { id: 'fieldwork-small', sha256: good.sha256 };

/** A document in memory that counts how often it is written. */
function documentOf(initial?: unknown): { readonly file: JsonFile; writes(): number } {
  let value = initial;
  let writes = 0;
  return {
    file: {
      read: () => value,
      write(next) {
        value = next;
        writes += 1;
      },
    },
    writes: () => writes,
  };
}

/** What a document is after it went to the disk and came back. */
const fromDisk = (saved: unknown): unknown =>
  saved === undefined ? undefined : JSON.parse(JSON.stringify(saved));

describe('readAiDocument', () => {
  it('reads what this module writes', () => {
    expect(readAiDocument({ checked: { 'fieldwork-small': good } }).checked).toEqual(
      new Map([['fieldwork-small', good]]),
    );
  });

  it('keeps only what this module could have written', () => {
    expect(readAiDocument(undefined).checked.size).toBe(0);
    expect(readAiDocument(null).checked.size).toBe(0);
    expect(readAiDocument('checked').checked.size).toBe(0);
    expect(readAiDocument([good]).checked.size).toBe(0);
    expect(readAiDocument({ checked: [good] }).checked.size).toBe(0);
    expect(readAiDocument({ 'fieldwork-small': good }).checked.size).toBe(0);
    const saved = fromDisk({
      checked: {
        'fieldwork-small': { ...good, path: '/elsewhere' },
        'Upper-Case': good,
        '../escape': good,
        'no-size': { ...good, size: 0 },
        'float-size': { ...good, size: 1.5 },
        'string-size': { ...good, size: '4096' },
        'no-time': { ...good, mtimeMs: null },
        'past-time': { ...good, mtimeMs: -1 },
        'no-change-time': {
          size: good.size,
          mtimeMs: good.mtimeMs,
          ino: good.ino,
          sha256: good.sha256,
        },
        'text-change-time': { ...good, ctimeMs: '1700000000456.5' },
        'past-change-time': { ...good, ctimeMs: -1 },
        'no-number': {
          size: good.size,
          mtimeMs: good.mtimeMs,
          ctimeMs: good.ctimeMs,
          sha256: good.sha256,
        },
        'text-number': { ...good, ino: '8650752' },
        'negative-number': { ...good, ino: -1 },
        'upper-hash': { ...good, sha256: 'A'.repeat(64) },
        'short-hash': { ...good, sha256: 'a'.repeat(63) },
        'not-an-entry': 'checked',
      },
    });
    // The one entry that survives has its own fields and no other: the path is gone.
    expect(readAiDocument(saved).checked).toEqual(new Map([['fieldwork-small', good]]));
    // Windows numbers its files past what a number holds exactly. Such a number is still the same each time.
    const far = { ...good, ino: 2 ** 60 + 2 ** 20 };
    expect(readAiDocument(fromDisk({ checked: { far } })).checked.get('far')).toEqual(far);
    // JSON.parse makes `__proto__` a key of its own, as a stranger's document would have it.
    const sneaky: unknown = JSON.parse(`{"checked":{"__proto__":${JSON.stringify(good)}}}`);
    expect(readAiDocument(sneaky).checked.size).toBe(0);
  });

  it('takes no more records than Oriel would ever write', () => {
    const many = Object.fromEntries(Array.from({ length: 100 }, (_, at) => [`model-${at}`, good]));
    const read = readAiDocument({ checked: many }).checked;
    expect(read.size).toBe(64);
    expect(read.has('model-0')).toBe(true);
    expect(read.has('model-63')).toBe(true);
    expect(read.has('model-64')).toBe(false);
  });
});

describe('savedAiDocument', () => {
  it('is no document at all while no part holds anything', () => {
    expect(savedAiDocument(readAiDocument(undefined))).toBeUndefined();
    expect(savedAiDocument({ checked: new Map() })).toBeUndefined();
  });

  it('is read back as it was written', () => {
    const document: AiDocument = {
      checked: new Map([
        ['fieldwork-small', good],
        ['other', { ...good, sha256: 'b'.repeat(64) }],
      ]),
    };
    const saved = savedAiDocument(document);
    expect(saved).toEqual({
      checked: { 'fieldwork-small': good, other: { ...good, sha256: 'b'.repeat(64) } },
    });
    expect(readAiDocument(fromDisk(saved))).toEqual(document);
  });
});

describe('changeAiDocument', () => {
  it('writes nothing when the change gives back the document it was given', () => {
    const document = documentOf({ checked: { 'fieldwork-small': good } });
    changeAiDocument(document.file, (now) => now);
    expect(document.writes()).toBe(0);
  });

  it('writes the whole document, with every part the change did not name', () => {
    const document = documentOf({ checked: { 'fieldwork-small': good } });
    changeAiDocument(document.file, (now) => ({ ...now }));
    expect(document.writes()).toBe(1);
    expect(document.file.read()).toEqual({ checked: { 'fieldwork-small': good } });
  });

  it('reads the document anew each time: another writer may have been there', () => {
    const document = documentOf();
    const mine = checkedRecord(document.file, MODEL);
    mine.keep(good);
    // Another writer of the same document, which knows nothing of this one.
    document.file.write({
      checked: { 'fieldwork-small': good, other: { ...good, sha256: 'b'.repeat(64) } },
    });
    mine.keep({ ...good, size: 8192 });
    expect(readAiDocument(document.file.read()).checked).toEqual(
      new Map([
        ['fieldwork-small', { ...good, size: 8192 }],
        ['other', { ...good, sha256: 'b'.repeat(64) }],
      ]),
    );
  });

  it('leaves no document behind when the last part is emptied', () => {
    const document = documentOf({ checked: { 'fieldwork-small': good } });
    changeAiDocument(document.file, (now) => ({ ...now, checked: new Map() }));
    expect(document.writes()).toBe(1);
    expect(document.file.read()).toBeUndefined();
  });

  it('writes a stranger’s document back as its own: what it could not read is gone', () => {
    const document = documentOf({
      checked: { 'fieldwork-small': good, 'Upper-Case': good },
      somethingElse: { path: '/elsewhere' },
    });
    changeAiDocument(document.file, (now) => ({ ...now }));
    expect(document.file.read()).toEqual({ checked: { 'fieldwork-small': good } });
  });
});

describe('asItWas', () => {
  it('holds for the same size, both times and the same number, and for nothing less', () => {
    const { size, mtimeMs, ctimeMs, ino } = good;
    expect(asItWas(good, { size, mtimeMs, ctimeMs, ino })).toBe(true);
    expect(asItWas(good, { size: size + 1, mtimeMs, ctimeMs, ino })).toBe(false);
    expect(asItWas(good, { size, mtimeMs: mtimeMs + 1, ctimeMs, ino })).toBe(false);
    expect(asItWas(good, { size, mtimeMs, ctimeMs: ctimeMs + 1, ino })).toBe(false);
    expect(asItWas(good, { size, mtimeMs, ctimeMs, ino: ino + 1 })).toBe(false);
  });
});

describe('checkedRecord', () => {
  it('holds for the very file that was hashed, and for nothing that differs from it in any way', () => {
    const document = documentOf();
    const kept = checkedRecord(document.file, MODEL);
    expect(kept.holds(good)).toBe(false);
    kept.keep(good);
    expect(kept.holds(good)).toBe(true);
    // Each of these alone is a file that was written again, given another name's place, or never hashed.
    for (const other of [
      { ...good, size: good.size + 1 },
      { ...good, mtimeMs: good.mtimeMs + 1 },
      { ...good, ctimeMs: good.ctimeMs + 1 },
      { ...good, ino: good.ino + 1 },
      { ...good, sha256: 'b'.repeat(64) },
    ]) {
      kept.keep(other);
      expect(kept.holds(good), JSON.stringify(other)).toBe(false);
    }
    kept.keep(good);
    kept.forget();
    expect(kept.holds(good)).toBe(false);
  });

  it('does not hold for a model pinned to another hash under the same id', () => {
    const document = documentOf();
    checkedRecord(document.file, MODEL).keep(good);
    expect(checkedRecord(document.file, MODEL).holds(good)).toBe(true);
    expect(checkedRecord(document.file, { ...MODEL, sha256: 'b'.repeat(64) }).holds(good)).toBe(
      false,
    );
  });

  it('keeps and forgets its own model’s record, and no other’s', () => {
    const other = { ...good, sha256: 'b'.repeat(64) };
    const document = documentOf({ checked: { other } });
    const kept = checkedRecord(document.file, MODEL);
    kept.keep(good);
    expect([...readAiDocument(document.file.read()).checked.keys()].sort()).toEqual([
      'fieldwork-small',
      'other',
    ]);
    kept.forget();
    expect(readAiDocument(document.file.read()).checked).toEqual(new Map([['other', other]]));
  });

  it('writes nothing to forget what it never kept', () => {
    const document = documentOf({ checked: { other: good } });
    checkedRecord(document.file, MODEL).forget();
    expect(document.writes()).toBe(0);
  });
});
