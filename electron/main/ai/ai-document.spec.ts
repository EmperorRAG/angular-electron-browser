import { describe, expect, it } from 'vitest';
import type { JsonFile } from '../services';
import {
  addedRecords,
  type AiDocument,
  asItWas,
  changeAiDocument,
  type Checked,
  checkedRecord,
  readAiDocument,
  savedAiDocument,
} from './ai-document';
import { type AddedRecord, MAX_ADDED } from './own-models';

const good: Checked = {
  size: 4096,
  mtimeMs: 1_700_000_000_123.25,
  ctimeMs: 1_700_000_000_456.5,
  ino: 8_650_752,
  sha256: 'a'.repeat(64),
};
const MODEL = { id: 'fieldwork-small', sha256: good.sha256 };
/** A file the person added, as the document keeps it. */
const OWN: AddedRecord = {
  id: 'own-0000a1b2',
  name: 'tinyllama.gguf',
  sizeBytes: 4096,
  sha256: 'c'.repeat(64),
  format: 'chatml',
  contextTokens: 4096,
  origin: 'added',
};
/** The same, as the document has it on the disk. */
const OWN_SAVED = {
  id: OWN.id,
  name: OWN.name,
  sizeBytes: OWN.sizeBytes,
  sha256: OWN.sha256,
  format: OWN.format,
  contextTokens: OWN.contextTokens,
};
const OWN_CHECKED: Checked = { ...good, sha256: OWN.sha256 };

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
    expect(savedAiDocument({ checked: new Map(), added: [] })).toBeUndefined();
  });

  it('is read back as it was written', () => {
    const document: AiDocument = {
      checked: new Map([
        ['fieldwork-small', good],
        ['other', { ...good, sha256: 'b'.repeat(64) }],
      ]),
      added: [OWN, { ...OWN, id: 'own-ffffffff', name: 'tinyllama.gguf (2)', format: 'plain' }],
    };
    const saved = savedAiDocument(document);
    expect(saved).toEqual({
      checked: { 'fieldwork-small': good, other: { ...good, sha256: 'b'.repeat(64) } },
      added: [
        OWN_SAVED,
        { ...OWN_SAVED, id: 'own-ffffffff', name: 'tinyllama.gguf (2)', format: 'plain' },
      ],
    });
    expect(readAiDocument(fromDisk(saved))).toEqual(document);
  });

  it('writes each part only while it holds something', () => {
    expect(savedAiDocument({ checked: new Map(), added: [OWN] })).toEqual({ added: [OWN_SAVED] });
    expect(savedAiDocument({ checked: new Map([['other', good]]), added: [] })).toEqual({
      checked: { other: good },
    });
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
      added: [OWN_SAVED, { ...OWN_SAVED, id: 'own-1', path: '/elsewhere' }],
      somethingElse: { path: '/elsewhere' },
    });
    changeAiDocument(document.file, (now) => ({ ...now }));
    expect(document.file.read()).toEqual({
      checked: { 'fieldwork-small': good },
      added: [OWN_SAVED],
    });
  });

  it('leaves the added files alone when a record of a hash is kept or forgotten', () => {
    const document = documentOf({ added: [OWN_SAVED] });
    const kept = checkedRecord(document.file, MODEL);
    kept.keep(good);
    expect(document.file.read()).toEqual({
      checked: { 'fieldwork-small': good },
      added: [OWN_SAVED],
    });
    kept.forget();
    expect(document.file.read()).toEqual({ added: [OWN_SAVED] });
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

describe('addedRecords', () => {
  const second: AddedRecord = { ...OWN, id: 'own-00000002', name: 'second.gguf' };

  it('lists nothing in a document that has no added files', () => {
    expect(addedRecords(documentOf().file).list()).toEqual([]);
    expect(addedRecords(documentOf({ checked: { other: good } }).file).list()).toEqual([]);
  });

  it('lists a file with what its copy was when it was hashed, in one step', () => {
    const document = documentOf({ checked: { other: good } });
    const added = addedRecords(document.file);
    expect(added.keep(OWN, OWN_CHECKED)).toBe(true);
    expect(document.writes()).toBe(1);
    expect(document.file.read()).toEqual({
      checked: { other: good, [OWN.id]: OWN_CHECKED },
      added: [OWN_SAVED],
    });
    expect(added.list()).toEqual([OWN]);
    // What was hashed is the record a file's store goes by.
    expect(checkedRecord(document.file, OWN).holds(OWN_CHECKED)).toBe(true);
  });

  it('lists the files oldest first, and one that is listed again stays in its place', () => {
    const document = documentOf();
    const added = addedRecords(document.file);
    added.keep(OWN, OWN_CHECKED);
    added.keep(second, OWN_CHECKED);
    expect(added.list().map((each) => each.id)).toEqual([OWN.id, second.id]);
    expect(added.keep({ ...OWN, sizeBytes: 8192 }, { ...OWN_CHECKED, size: 8192 })).toBe(true);
    expect(added.list()).toEqual([{ ...OWN, sizeBytes: 8192 }, second]);
    expect(readAiDocument(document.file.read()).checked.get(OWN.id)?.size).toBe(8192);
  });

  it('lists no more files than a person may add, and writes nothing for one too many', () => {
    const document = documentOf();
    const added = addedRecords(document.file);
    const nth = (at: number): AddedRecord => ({ ...OWN, id: `own-0000000${at}` });
    for (let at = 0; at < MAX_ADDED; at += 1) {
      expect(added.keep(nth(at), OWN_CHECKED), String(at)).toBe(true);
    }
    const writes = document.writes();
    expect(added.keep({ ...OWN, id: 'own-ffffffff' }, OWN_CHECKED)).toBe(false);
    expect(document.writes()).toBe(writes);
    expect(added.list()).toHaveLength(MAX_ADDED);
    expect(readAiDocument(document.file.read()).checked.has('own-ffffffff')).toBe(false);
    // One that is on the list already is still written anew.
    expect(added.keep({ ...nth(3), sizeBytes: 5 }, OWN_CHECKED)).toBe(true);
  });

  it('forgets a file and the record of its copy, and nothing else', () => {
    const document = documentOf({ checked: { other: good } });
    const added = addedRecords(document.file);
    added.keep(OWN, OWN_CHECKED);
    added.keep(second, OWN_CHECKED);
    added.forget(OWN.id);
    expect(document.file.read()).toEqual({
      checked: { other: good, [second.id]: OWN_CHECKED },
      added: [{ ...OWN_SAVED, id: second.id, name: second.name }],
    });
    added.forget(second.id);
    expect(document.file.read()).toEqual({ checked: { other: good } });
  });

  it('forgets the record of a copy whose file is not listed, and writes nothing for an id it never had', () => {
    const document = documentOf({ checked: { [OWN.id]: OWN_CHECKED } });
    const added = addedRecords(document.file);
    added.forget('own-ffffffff');
    expect(document.writes()).toBe(0);
    added.forget(OWN.id);
    expect(document.writes()).toBe(1);
    expect(document.file.read()).toBeUndefined();
  });

  it('reads the document anew each time: another writer may have been there', () => {
    const document = documentOf();
    const added = addedRecords(document.file);
    added.keep(OWN, OWN_CHECKED);
    checkedRecord(document.file, MODEL).keep(good);
    added.keep(second, OWN_CHECKED);
    expect(readAiDocument(document.file.read())).toEqual({
      checked: new Map([
        [OWN.id, OWN_CHECKED],
        ['fieldwork-small', good],
        [second.id, OWN_CHECKED],
      ]),
      added: [OWN, second],
    });
  });
});
