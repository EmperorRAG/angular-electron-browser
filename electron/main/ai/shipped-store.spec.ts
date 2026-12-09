import { createHash } from 'node:crypto';
import {
  chmodSync,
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
import { readAiDocument } from './ai-document';
import type { FileState } from './ai-state';
import type { ShippedModel } from './catalogue';
import { createModelLines } from './job-line';
import type { ModelStore } from './model-store';
import { createShippedStore } from './shipped-store';

const root = mkdtempSync(path.join(os.tmpdir(), 'oriel-shipped-'));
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

const MODEL: ShippedModel = {
  id: 'stories-260k',
  name: 'Stories 260K',
  publisher: 'Fieldwork',
  licence: 'MIT License',
  file: 'stories.gguf',
  sizeBytes: BYTES.length,
  sha256: sha(BYTES),
  minMemoryBytes: 1,
  format: 'plain',
  contextTokens: 2048,
};

const NOT_THE_FILE: FileState = { kind: 'failed', reason: 'mismatch', receivedBytes: 0 };

let folder: string;
let record: JsonFile;
let count = 0;

beforeEach(() => {
  folder = path.join(root, `case-${++count}`, 'models');
  mkdirSync(folder, { recursive: true });
  record = createMemoryStorage().file('ai');
});

const file = (): string => path.join(folder, MODEL.file);
const make = (): ModelStore => createShippedStore({ model: MODEL, folder, record });

/** Writes the file, `seconds` later than the last time: another time than any record holds. */
let later = 0;
function put(bytes: Uint8Array): void {
  writeFileSync(file(), bytes);
  later += 10;
  const at = new Date(Date.UTC(2026, 0, 1) + later * 1000);
  utimesSync(file(), at, at);
}

/** What the store says once it has stopped looking into the file. */
function settled(store: ModelStore): Promise<FileState> {
  return new Promise((resolve) => {
    let stop = (): void => undefined;
    const look = (state: FileState): void => {
      if (state.kind !== 'checking') {
        stop();
        resolve(state);
      }
    };
    stop = store.subscribe(look);
    look(store.get());
  });
}

describe('the file of a model that came with Oriel', () => {
  it('is hashed before anybody may use it, and is then the model’s file', async () => {
    put(BYTES);
    const store = make();
    expect(store.model).toBe(MODEL);
    expect(store.get()).toEqual({ kind: 'checking' });
    expect(store.path()).toBeNull();
    expect(store.unchanged()).toBe(false);
    await expect(store.confirm()).resolves.toBe(false);

    expect(await settled(store)).toEqual({ kind: 'ready' });
    expect(store.path()).toBe(file());
    expect(store.unchanged()).toBe(true);
    await expect(store.confirm()).resolves.toBe(true);
    const kept = readAiDocument(record.read()).checked.get(MODEL.id);
    const stats = statSync(file());
    expect(kept).toEqual({
      size: BYTES.length,
      mtimeMs: stats.mtimeMs,
      ctimeMs: stats.ctimeMs,
      ino: stats.ino,
      sha256: MODEL.sha256,
    });
  });

  it('is ready at once when it is as the last run found it', async () => {
    put(BYTES);
    await settled(make());
    const told: FileState[] = [];
    const again = make();
    again.subscribe((state) => told.push(state));
    expect(again.get()).toEqual({ kind: 'ready' });
    expect(again.path()).toBe(file());
    await new Promise((resolve) => setTimeout(resolve, 20));
    // Nothing was hashed: it never said that it was checking.
    expect(told).toEqual([]);
  });

  it('is not taken when it is not the file the package listed, and is left where it is', async () => {
    put(OTHER);
    const store = make();
    expect(await settled(store)).toEqual(NOT_THE_FILE);
    expect(store.path()).toBeNull();
    expect(store.unchanged()).toBe(false);
    await expect(store.confirm()).resolves.toBe(false);
    expect(readAiDocument(record.read()).checked.size).toBe(0);
    // The file belongs to the installed app: nothing here deletes it.
    expect(sha(readFileSync(file()))).toBe(sha(OTHER));
  });

  it('is not taken when it is missing, of another length, or no file at all', async () => {
    expect(await settled(make())).toEqual(NOT_THE_FILE);
    put(BYTES.subarray(0, BYTES.length - 1));
    expect(await settled(make())).toEqual(NOT_THE_FILE);
    put(new Uint8Array(BYTES.length + 1));
    expect(await settled(make())).toEqual(NOT_THE_FILE);
    rmSync(file());
    mkdirSync(file());
    expect(await settled(make())).toEqual(NOT_THE_FILE);
  });

  // Windows lets only an administrator make a link.
  it.skipIf(process.platform === 'win32')(
    'is not taken through a link, even one to the very bytes',
    async () => {
      const elsewhere = path.join(path.dirname(folder), 'elsewhere.gguf');
      writeFileSync(elsewhere, BYTES);
      symlinkSync(elsewhere, file());
      expect(await settled(make())).toEqual(NOT_THE_FILE);
    },
  );

  // Whoever runs as root reads every file.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'is not taken when the disk will not let it be read',
    async () => {
      put(BYTES);
      chmodSync(file(), 0o000);
      try {
        expect(await settled(make())).toEqual({ kind: 'failed', reason: 'disk', receivedBytes: 0 });
      } finally {
        chmodSync(file(), 0o600);
      }
    },
  );

  it('is looked at again when the person asks, after it was not the listed file', async () => {
    put(OTHER);
    const store = make();
    await settled(store);
    put(BYTES);
    // Nothing looks by itself.
    expect(store.get()).toEqual(NOT_THE_FILE);
    store.download();
    expect(store.get()).toEqual({ kind: 'checking' });
    expect(await settled(store)).toEqual({ kind: 'ready' });
    expect(store.path()).toBe(file());
  });

  it('is never fetched, stopped or deleted, whatever is asked', async () => {
    put(BYTES);
    const store = make();
    // While it is hashed, and once it is ready, asking for it is asking for nothing.
    store.download();
    store.cancel();
    store.remove();
    expect(await settled(store)).toEqual({ kind: 'ready' });
    const told: FileState[] = [];
    store.subscribe((state) => told.push(state));
    store.download();
    store.cancel();
    store.remove();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(told).toEqual([]);
    expect(store.path()).toBe(file());
    expect(sha(readFileSync(file()))).toBe(MODEL.sha256);
    expect(readAiDocument(record.read()).checked.has(MODEL.id)).toBe(true);
  });

  it('is hashed again before it is used when it is not as it was, and taken only if it is still the file', async () => {
    put(BYTES);
    const store = make();
    await settled(store);

    // The same bytes, written again: another time, so nobody knows that without looking.
    put(BYTES);
    expect(store.unchanged()).toBe(false);
    // Asking whether it changed looks into nothing.
    expect(store.get()).toEqual({ kind: 'ready' });
    const told: FileState[] = [];
    store.subscribe((state) => told.push(state));
    await expect(store.confirm()).resolves.toBe(true);
    expect(told).toEqual([{ kind: 'checking' }, { kind: 'ready' }]);
    expect(store.unchanged()).toBe(true);
    expect(readAiDocument(record.read()).checked.get(MODEL.id)?.mtimeMs).toBe(
      statSync(file()).mtimeMs,
    );

    // Other bytes of the same length.
    put(OTHER);
    expect(store.unchanged()).toBe(false);
    await expect(store.confirm()).resolves.toBe(false);
    expect(store.get()).toEqual(NOT_THE_FILE);
    expect(store.path()).toBeNull();
    expect(readAiDocument(record.read()).checked.has(MODEL.id)).toBe(false);
    expect(sha(readFileSync(file()))).toBe(sha(OTHER));
  });

  // The installed app's folder can be written by whoever installed it. Size and time alone would be believed.
  it('is hashed again when it was written again with its time set back, and is then not the file', async () => {
    put(BYTES);
    const store = make();
    await settled(store);
    const before = statSync(file());
    // A disk that keeps its times by the clock's tick gives the next change another time only after one.
    await new Promise((resolve) => setTimeout(resolve, 30));
    writeFileSync(file(), OTHER);
    utimesSync(file(), before.atime, before.mtime);
    expect(statSync(file()).mtimeMs).toBe(before.mtimeMs);
    expect(store.unchanged()).toBe(false);
    await expect(store.confirm()).resolves.toBe(false);
    expect(store.get()).toEqual(NOT_THE_FILE);
    expect(store.path()).toBeNull();
  });

  it('says nothing more once the browser quits', async () => {
    put(BYTES);
    const store = make();
    const told: FileState[] = [];
    store.subscribe((state) => told.push(state));
    store.close();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(told).toEqual([]);
    expect(store.unchanged()).toBe(false);
    await expect(store.confirm()).resolves.toBe(false);
    store.download();
    expect(told).toEqual([]);
    expect(readAiDocument(record.read()).checked.size).toBe(0);
  });

  it('has no place for a folder that is not absolute or a name that is not one file’s', () => {
    expect(() => createShippedStore({ model: MODEL, folder: 'models', record })).toThrow();
    for (const name of ['../stories.gguf', 'sub/stories.gguf', 'stories.bin', '']) {
      expect(
        () => createShippedStore({ model: { ...MODEL, file: name }, folder, record }),
        name,
      ).toThrow();
    }
  });
});

describe('the line a shipped model’s file is hashed in', () => {
  /** A job in a line that ends when the test says so. */
  function heldJob() {
    let end: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      end = resolve;
    });
    return { job: () => done, end: () => end() };
  }
  const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));

  it('waits until no other model’s file is being hashed, and is not used before', async () => {
    const lines = createModelLines();
    const held = heldJob();
    void lines.hash.run(new AbortController().signal, held.job);
    put(BYTES);
    const store = createShippedStore({ model: MODEL, folder, record, lines });
    await pause();
    expect(store.get()).toEqual({ kind: 'checking' });
    expect(store.path()).toBeNull();
    expect(readAiDocument(record.read()).checked.size).toBe(0);

    held.end();
    expect(await settled(store)).toEqual({ kind: 'ready' });
    expect(store.path()).toBe(file());
  });

  it('does not wait for a file that is being fetched', async () => {
    const lines = createModelLines();
    const held = heldJob();
    void lines.fetch.run(new AbortController().signal, held.job);
    put(BYTES);
    const store = createShippedStore({ model: MODEL, folder, record, lines });
    expect(await settled(store)).toEqual({ kind: 'ready' });
    held.end();
  });

  it('leaves the line when the browser quits before its turn, and nothing is recorded', async () => {
    const lines = createModelLines();
    const held = heldJob();
    const before = lines.hash.run(new AbortController().signal, held.job);
    put(BYTES);
    const store = createShippedStore({ model: MODEL, folder, record, lines });
    store.close();
    held.end();
    await before;
    await pause();
    expect(lines.hash.idle()).toBe(true);
    expect(store.get()).toEqual({ kind: 'checking' });
    expect(readAiDocument(record.read()).checked.size).toBe(0);
  });

  it('looks again at a file that was put right, when the person asks and once the line is free', async () => {
    const lines = createModelLines();
    put(OTHER);
    const store = createShippedStore({ model: MODEL, folder, record, lines });
    expect(await settled(store)).toEqual(NOT_THE_FILE);
    put(BYTES);
    const held = heldJob();
    void lines.hash.run(new AbortController().signal, held.job);
    store.download();
    expect(store.get()).toEqual({ kind: 'checking' });
    await pause();
    held.end();
    expect(await settled(store)).toEqual({ kind: 'ready' });
    expect(lines.hash.idle()).toBe(true);
  });
});
