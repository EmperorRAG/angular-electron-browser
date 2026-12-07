import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createMemoryStorage } from '../persistence/memory-storage';
import type { JsonFile } from '../services';
import type { CatalogueModel } from './catalogue';
import { createModelFiles, type ModelFiles, readChecked } from './model-files';

const root = mkdtempSync(path.join(os.tmpdir(), 'oriel-model-files-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A few kilobytes made from a seed: the same seed, the same bytes. */
function bytesOf(seed: number, length = 4096): Uint8Array {
  const bytes = new Uint8Array(length);
  let state = seed;
  for (let at = 0; at < length; at++) {
    state = (state * 1103515245 + 12345) >>> 0;
    bytes[at] = state >>> 24;
  }
  return bytes;
}

const BYTES = bytesOf(7);
const OTHER = bytesOf(8);
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const MODEL: CatalogueModel = {
  id: 'fieldwork-small',
  name: 'Fieldwork Small',
  publisher: 'Fieldwork',
  licence: 'Apache License 2.0',
  file: 'fieldwork-small.gguf',
  sizeBytes: BYTES.length,
  sha256: sha(BYTES),
  url: 'https://models.example/fieldwork-small.gguf',
  minMemoryBytes: 1,
  format: 'gemma4',
  contextTokens: 2048,
};

let folder: string;
let record: JsonFile;
let files: ModelFiles;
let count = 0;

beforeEach(() => {
  folder = path.join(root, `case-${++count}`, 'models');
  record = createMemoryStorage().file('ai');
  files = createModelFiles({ folder, model: MODEL, record });
});

const file = (): string => path.join(folder, MODEL.file);
const part = (): string => `${file()}.part`;
const live = (): AbortSignal => new AbortController().signal;

function put(where: string, bytes: Uint8Array): void {
  mkdirSync(path.dirname(where), { recursive: true });
  writeFileSync(where, bytes);
}

/** Writes the whole file, finishes it as a download does, and returns its record. */
async function finished(): Promise<void> {
  put(part(), BYTES);
  expect(await files.finish(live())).toBe(true);
}

describe('createModelFiles', () => {
  it('puts the file and its part in the folder, under the catalogue name', () => {
    expect(files.folder).toBe(folder);
    expect(files.file).toBe(file());
  });

  it('refuses a name that is not a plain file name, and a folder that is not absolute', () => {
    expect(() =>
      createModelFiles({ folder, model: { ...MODEL, file: '../escape.gguf' }, record }),
    ).toThrow();
    expect(() => createModelFiles({ folder: 'models', model: MODEL, record })).toThrow();
  });
});

describe('readChecked', () => {
  const good = { size: 4096, mtimeMs: 1_700_000_000_123.25, sha256: 'a'.repeat(64) };

  it('reads what this module writes', () => {
    expect(readChecked({ checked: { 'fieldwork-small': good } })).toEqual(
      new Map([['fieldwork-small', good]]),
    );
  });

  it('keeps only what this module could have written', () => {
    expect(readChecked(undefined).size).toBe(0);
    expect(readChecked([good]).size).toBe(0);
    expect(readChecked({ checked: [good] }).size).toBe(0);
    expect(readChecked({ 'fieldwork-small': good }).size).toBe(0);
    const saved = JSON.parse(
      JSON.stringify({
        checked: {
          'fieldwork-small': { ...good, path: '/elsewhere' },
          'Upper-Case': good,
          '../escape': good,
          'no-size': { ...good, size: 0 },
          'float-size': { ...good, size: 1.5 },
          'string-size': { ...good, size: '4096' },
          'no-time': { ...good, mtimeMs: null },
          'past-time': { ...good, mtimeMs: -1 },
          'upper-hash': { ...good, sha256: 'A'.repeat(64) },
          'short-hash': { ...good, sha256: 'a'.repeat(63) },
          'not-an-entry': 'checked',
        },
      }),
    );
    expect(readChecked(saved)).toEqual(new Map([['fieldwork-small', good]]));
    // JSON.parse makes `__proto__` a key of its own, as a stranger's document would have it.
    const sneaky: unknown = JSON.parse(`{"checked":{"__proto__":${JSON.stringify(good)}}}`);
    expect(readChecked(sneaky).size).toBe(0);
  });
});

describe('look', () => {
  it('finds nothing in a folder that is not there', () => {
    expect(files.look()).toEqual({ kind: 'none' });
    expect(files.partBytes()).toBe(0);
    expect(existsSync(folder)).toBe(false);
  });

  it('finds a part by its length, and none in an empty one', () => {
    put(part(), BYTES.subarray(0, 1000));
    expect(files.look()).toEqual({ kind: 'part', bytes: 1000 });
    put(part(), new Uint8Array(0));
    expect(files.look()).toEqual({ kind: 'none' });
  });

  it('deletes a part longer than the file: nothing can be gone on from', () => {
    put(part(), bytesOf(7, BYTES.length + 1));
    expect(files.look()).toEqual({ kind: 'none' });
    expect(existsSync(part())).toBe(false);
  });

  it('removes a link in place of the part, and leaves what it points at', () => {
    const elsewhere = path.join(root, `elsewhere-${count}`);
    writeFileSync(elsewhere, 'kept');
    mkdirSync(folder, { recursive: true });
    symlinkSync(elsewhere, part());
    expect(files.look()).toEqual({ kind: 'none' });
    expect(existsSync(part())).toBe(false);
    expect(readFileSync(elsewhere, 'utf8')).toBe('kept');
  });

  it('finds the whole file, checked when it is as recorded', async () => {
    put(file(), BYTES);
    expect(files.look()).toEqual({ kind: 'whole', checked: false });
    expect(await files.check(live())).toBe(true);
    expect(files.look()).toEqual({ kind: 'whole', checked: true });
  });

  it('takes the file as unchecked when its time or the pinned hash is not the one recorded', async () => {
    await finished();
    const later = new Date(Date.now() + 60_000);
    utimesSync(file(), later, later);
    expect(files.look()).toEqual({ kind: 'whole', checked: false });
    await files.check(live());
    const repinned = createModelFiles({
      folder,
      model: { ...MODEL, sha256: sha(OTHER) },
      record,
    });
    expect(repinned.look()).toEqual({ kind: 'whole', checked: false });
  });

  it('deletes a file of another size under the model name, and its record', async () => {
    await finished();
    put(file(), BYTES.subarray(0, 100));
    expect(files.look()).toEqual({ kind: 'none' });
    expect(existsSync(file())).toBe(false);
    expect(record.read()).toBeUndefined();
  });

  it('removes a link under the model name, even to the right bytes', () => {
    const elsewhere = path.join(root, `copy-${count}.gguf`);
    writeFileSync(elsewhere, BYTES);
    mkdirSync(folder, { recursive: true });
    symlinkSync(elsewhere, file());
    expect(files.look()).toEqual({ kind: 'none' });
    expect(lstatSync(file(), { throwIfNoEntry: false })).toBeUndefined();
    expect(existsSync(elsewhere)).toBe(true);
  });
});

describe('openPart', () => {
  it('makes the folder and a part only its owner can read', async () => {
    const opened = await files.openPart();
    try {
      expect(opened.bytes).toBe(0);
      await opened.append(BYTES.subarray(0, 1000));
      await opened.append(BYTES.subarray(1000, 1500));
      expect(opened.bytes).toBe(1500);
      await opened.sync();
    } finally {
      await opened.close();
    }
    expect(readFileSync(part())).toEqual(Buffer.from(BYTES.subarray(0, 1500)));
    if (process.platform !== 'win32') {
      expect(statSync(folder).mode & 0o777).toBe(0o700);
      expect(statSync(part()).mode & 0o777).toBe(0o600);
    }
  });

  it('goes on after the bytes a part holds', async () => {
    put(part(), BYTES.subarray(0, 1000));
    const opened = await files.openPart();
    try {
      expect(opened.bytes).toBe(1000);
      await opened.append(BYTES.subarray(1000));
    } finally {
      await opened.close();
    }
    expect(readFileSync(part())).toEqual(Buffer.from(BYTES));
  });

  it('drops every byte when asked to start again', async () => {
    put(part(), BYTES.subarray(0, 1000));
    const opened = await files.openPart();
    try {
      await opened.empty();
      expect(opened.bytes).toBe(0);
      await opened.append(OTHER.subarray(0, 10));
    } finally {
      await opened.close();
    }
    expect(readFileSync(part())).toEqual(Buffer.from(OTHER.subarray(0, 10)));
  });

  it('starts from nothing with a part longer than the file', async () => {
    put(part(), bytesOf(7, BYTES.length + 10));
    const opened = await files.openPart();
    await opened.close();
    expect(opened.bytes).toBe(0);
    expect(statSync(part()).size).toBe(0);
  });

  it('writes nothing through a link in place of the part', async () => {
    const elsewhere = path.join(root, `target-${count}`);
    writeFileSync(elsewhere, 'kept');
    mkdirSync(folder, { recursive: true });
    symlinkSync(elsewhere, part());
    const opened = await files.openPart();
    try {
      expect(opened.bytes).toBe(0);
      await opened.append(BYTES.subarray(0, 100));
    } finally {
      await opened.close();
    }
    expect(readFileSync(elsewhere, 'utf8')).toBe('kept');
    expect(lstatSync(part()).isFile()).toBe(true);
    expect(statSync(part()).size).toBe(100);
  });

  it('writes nothing into a models folder that is a link', async () => {
    const elsewhere = path.join(root, `folder-${count}`);
    mkdirSync(elsewhere);
    mkdirSync(path.dirname(folder), { recursive: true });
    symlinkSync(elsewhere, folder);
    await expect(files.openPart()).rejects.toMatchObject({ code: 'ENOTDIR' });
    expect(existsSync(path.join(elsewhere, `${MODEL.file}.part`))).toBe(false);
  });
});

describe('finish', () => {
  it('puts the part in place of the file when it hashes to the pin, and records it', async () => {
    await finished();
    expect(existsSync(part())).toBe(false);
    expect(readFileSync(file())).toEqual(Buffer.from(BYTES));
    const stats = statSync(file());
    expect(readChecked(record.read()).get(MODEL.id)).toEqual({
      size: BYTES.length,
      mtimeMs: stats.mtimeMs,
      sha256: MODEL.sha256,
    });
    expect(files.unchanged()).toBe(true);
  });

  it('deletes a part that hashes to anything else, and keeps no file', async () => {
    put(part(), OTHER);
    expect(await files.finish(live())).toBe(false);
    expect(existsSync(part())).toBe(false);
    expect(existsSync(file())).toBe(false);
    expect(record.read()).toBeUndefined();
  });

  it('deletes a part of the wrong length', async () => {
    put(part(), BYTES.subarray(0, 100));
    expect(await files.finish(live())).toBe(false);
    expect(existsSync(part())).toBe(false);
  });

  it('leaves the part as it is when it is stopped', async () => {
    put(part(), BYTES);
    const stop = new AbortController();
    stop.abort();
    await expect(files.finish(stop.signal)).rejects.toThrow();
    expect(readFileSync(part())).toEqual(Buffer.from(BYTES));
    expect(existsSync(file())).toBe(false);
  });
});

describe('check', () => {
  it('records the file when it hashes to the pin', async () => {
    put(file(), BYTES);
    expect(await files.check(live())).toBe(true);
    expect(files.unchanged()).toBe(true);
  });

  it('deletes a file that hashes to anything else, with its record', async () => {
    await finished();
    put(file(), OTHER);
    expect(files.unchanged()).toBe(false);
    expect(await files.check(live())).toBe(false);
    expect(existsSync(file())).toBe(false);
    expect(record.read()).toBeUndefined();
  });

  it('says no when there is no file', async () => {
    expect(await files.check(live())).toBe(false);
  });

  it('keeps the records of other models', async () => {
    record.write({ checked: { other: { size: 1, mtimeMs: 1, sha256: 'b'.repeat(64) } } });
    await finished();
    expect([...readChecked(record.read()).keys()].sort()).toEqual(['fieldwork-small', 'other']);
    await files.removeAll();
    expect([...readChecked(record.read()).keys()]).toEqual(['other']);
  });
});

describe('unchanged', () => {
  it('holds while the file is as it was hashed', async () => {
    expect(files.unchanged()).toBe(false);
    await finished();
    expect(files.unchanged()).toBe(true);
  });

  it('fails once the file was touched, even with the same bytes', async () => {
    await finished();
    const later = new Date(Date.now() + 60_000);
    utimesSync(file(), later, later);
    expect(files.unchanged()).toBe(false);
  });
});

describe('removeAll', () => {
  it('deletes the file, the part and the record', async () => {
    await finished();
    put(part(), BYTES.subarray(0, 10));
    expect(await files.removeAll()).toBe(true);
    expect(existsSync(file())).toBe(false);
    expect(existsSync(part())).toBe(false);
    expect(record.read()).toBeUndefined();
  });

  it('is content with nothing to delete', async () => {
    expect(await files.removeAll()).toBe(true);
  });

  it('says so when something cannot be deleted', async () => {
    mkdirSync(path.join(part(), 'inside'), { recursive: true });
    expect(await files.removeAll()).toBe(false);
  });
});
