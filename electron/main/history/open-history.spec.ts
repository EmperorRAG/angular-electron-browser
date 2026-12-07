import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { createMemoryStorage } from '../persistence/memory-storage';
import type { HistoryStore, Storage, Visit } from '../services';
import { openHistory, type OpenHistoryOptions } from './open-history';

const NOW = Date.UTC(2026, 11, 7, 12);
const A = 'https://a.example/';

const visit = (url: string, at: number, title = ''): Visit => ({ url, title, typed: false, at });
const titles = async (history: HistoryStore) =>
  (await history.query({ text: '', limit: 10 })).entries.map((entry) => entry.title);

describe('openHistory', () => {
  let root: string;
  let folder: string;
  let file: string;
  let stores: HistoryStore[];
  let errors: MockInstance<typeof console.error>;

  /** Storage whose documents are in memory and whose folder is `where`. */
  const storageIn = (where: string | null): Storage => ({
    ...createMemoryStorage(),
    folder: where,
  });
  const open = (storage: Storage, options: OpenHistoryOptions = {}): HistoryStore => {
    const store = openHistory(storage, { now: () => NOW, notifyDelayMs: 0, ...options });
    stores.push(store);
    return store;
  };
  /** History that is kept in memory is gone when it is closed; the file was never made, or never changed. */
  const expectInMemory = async (history: HistoryStore, reason: string): Promise<void> => {
    expect(errors).toHaveBeenCalledTimes(1);
    expect(errors.mock.calls[0]?.[0]).toBe(
      `Oriel: ${reason} History will last until the browser quits.`,
    );
    history.record(visit(A, NOW, 'Alpha'));
    expect(await titles(history)).toEqual(['Alpha']);
  };

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'oriel-open-history-'));
    folder = path.join(root, 'oriel');
    file = path.join(folder, 'history.sqlite');
    stores = [];
    errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(async () => {
    for (const store of stores) {
      store.close();
    }
    await rm(root, { recursive: true, force: true });
  });

  it('keeps history in history.sqlite in the storage folder, which it makes', async () => {
    const storage = storageIn(folder);
    const history = open(storage);
    history.record(visit(A, NOW, 'Alpha'));
    expect(existsSync(file)).toBe(true);
    history.close();

    expect(await titles(open(storage))).toEqual(['Alpha']);
    expect(errors).not.toHaveBeenCalled();
  });

  it('loads the database module of the Node it runs in', async () => {
    // No module is passed in: this is the path the browser itself takes.
    const history = openHistory(storageIn(folder));
    stores.push(history);
    history.record(visit(A, Date.now(), 'Alpha'));
    expect(await titles(history)).toEqual(['Alpha']);
    history.close();

    const db = new DatabaseSync(file, { readOnly: true });
    try {
      expect(db.prepare('SELECT count(*) AS visits FROM visits').get()).toEqual({ visits: 1 });
    } finally {
      db.close();
    }
    expect(errors).not.toHaveBeenCalled();
  });

  it('gives the same store to whoever asks for the same folder, until it is closed', async () => {
    const one = open(storageIn(folder));
    // The same folder, written another way.
    const two = open(storageIn(`${folder}${path.sep}.`));
    expect(two).toBe(one);

    one.record(visit(A, NOW, 'Alpha'));
    one.close();
    const three = open(storageIn(folder));
    expect(three).not.toBe(one);
    expect(await titles(three)).toEqual(['Alpha']);
    expect(await titles(one)).toEqual([]);
  });

  it('keeps separate histories in separate folders', async () => {
    const here = open(storageIn(folder));
    const there = open(storageIn(path.join(root, 'elsewhere')));
    expect(there).not.toBe(here);
    here.record(visit(A, NOW, 'Alpha'));
    expect(await titles(there)).toEqual([]);
  });

  it('keeps history in memory, and says why once, when there is no folder', async () => {
    const history = open(storageIn(null));
    await expectInMemory(history, 'There is no folder to keep history in.');
  });

  it('keeps history in memory when the database module cannot be loaded', async () => {
    const history = open(storageIn(folder), {
      loadSqlite: () => {
        throw new Error('No such built-in module: node:sqlite');
      },
    });
    await expectInMemory(history, 'The database module could not be loaded.');
    expect(String(errors.mock.calls[0]?.[1])).toContain('No such built-in module');
    expect(existsSync(file)).toBe(false);
  });

  it('keeps history in memory when the folder cannot be made', async () => {
    writeFileSync(path.join(root, 'in-the-way'), '');
    const blocked = path.join(root, 'in-the-way', 'oriel');
    const history = open(storageIn(blocked));
    await expectInMemory(history, `history.sqlite cannot be kept in ${blocked}.`);
  });

  it('keeps history in memory when the file cannot be opened', async () => {
    // A folder sits where the database belongs.
    mkdirSync(file, { recursive: true });
    const history = open(storageIn(folder));
    await expectInMemory(history, 'history.sqlite could not be opened.');
  });

  it('keeps history in memory, and the file as it is, when a newer version of Oriel wrote it', async () => {
    const storage = storageIn(folder);
    open(storage).close();
    const db = new DatabaseSync(file);
    db.exec('PRAGMA user_version = 99');
    db.close();
    const before = readFileSync(file);

    const history = open(storage);
    await expectInMemory(history, 'history.sqlite could not be opened.');
    expect(String(errors.mock.calls[0]?.[1])).toContain('newer version of Oriel');
    expect(readFileSync(file).equals(before)).toBe(true);
  });

  it('starts a new database when the file is damaged, and keeps history in it', async () => {
    const storage = storageIn(folder);
    mkdirSync(folder);
    writeFileSync(file, 'This is not a database.');

    const history = open(storage);
    expect(readFileSync(`${file}.corrupt`, 'utf8')).toBe('This is not a database.');
    history.record(visit(A, NOW, 'Alpha'));
    history.close();
    expect(await titles(open(storage))).toEqual(['Alpha']);
  });
});
