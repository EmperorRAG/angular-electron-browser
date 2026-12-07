import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  truncateSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { MAX_HISTORY_PAGE } from '@oriel/contract';
import type { HistoryStore, Visit } from '../services';
import { frecency } from './frecency';
import { type HistoryDatabaseDeps, openHistoryDatabase } from './history-database';

/** Windows keeps no such permissions. */
const posix = process.platform !== 'win32';
const modeOf = (file: string): number => statSync(file).mode & 0o777;
const NOW = Date.UTC(2026, 11, 7, 12);
const DAY = 24 * 60 * 60 * 1000;
const A = 'https://a.example/';
const B = 'https://b.example/';
const C = 'https://c.example/';

const visit = (url: string, at: number, title = '', typed = false): Visit => ({
  url,
  title,
  typed,
  at,
});
const entries = async (history: HistoryStore, text = '') =>
  (await history.query({ text, limit: MAX_HISTORY_PAGE })).entries;
const titles = async (history: HistoryStore, text = '') =>
  (await entries(history, text)).map((entry) => entry.title);
const SET_ASIDE =
  'Oriel: history.sqlite could not be read and was set aside as history.sqlite.corrupt. History starts empty.';

/** What only the store in a database does. What every store does is in `history-store.spec.ts`. */
describe('history in a database, on disk', () => {
  let root: string;
  let file: string;
  let stores: HistoryStore[];
  let errors: MockInstance<typeof console.error>;

  const open = (options: Partial<HistoryDatabaseDeps> = {}): HistoryStore => {
    const store = openHistoryDatabase({
      sqlite: { DatabaseSync },
      file,
      now: () => NOW,
      notifyDelayMs: 0,
      ...options,
    });
    stores.push(store);
    return store;
  };
  /** Runs SQL on the file with a connection of the test's own, as another program would. */
  const sql = (statements: string): void => {
    const db = new DatabaseSync(file);
    try {
      db.exec(statements);
    } finally {
      db.close();
    }
  };
  /** Everything SQLite keeps of the history, as bytes. */
  const bytesOnDisk = (): Buffer =>
    Buffer.concat(
      [file, `${file}-wal`].filter((each) => existsSync(each)).map((each) => readFileSync(each)),
    );

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'oriel-history-db-'));
    file = path.join(root, 'oriel', 'history.sqlite');
    stores = [];
    errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(async () => {
    for (const store of stores) {
      store.close();
    }
    await rm(root, { recursive: true, force: true });
  });

  describe('the file', () => {
    it('keeps what was recorded when it is opened again', async () => {
      const before = open();
      before.record(visit(A, NOW - 5000, 'Alpha', true));
      before.record(visit(B, NOW - 4000, 'Beta'));
      before.record(visit(A, NOW - 3000));
      const page = await before.query({ text: '', limit: 10 });
      const index = await before.index();
      before.close();

      const after = open();
      expect(await after.query({ text: '', limit: 10 })).toEqual(page);
      expect(await after.index()).toEqual(index);
      expect(index[0]).toEqual({
        url: A,
        title: 'Alpha',
        score: frecency({ visits: 2, typed: 1, lastVisit: NOW - 3000 }, NOW),
      });
      expect(await after.sites(0)).toEqual(['https://a.example', 'https://b.example']);
      expect(errors).not.toHaveBeenCalled();
    });

    it('never gives the number of a visit that is gone to a later visit', async () => {
      const history = open();
      history.record(visit(A, NOW - 3000));
      history.record(visit(B, NOW - 2000));
      const gone = (await entries(history)).map((entry) => Number(entry.id));
      await history.clear(0);
      history.record(visit(C, NOW - 1000));
      history.close();

      const again = open();
      again.record(visit(A, NOW));
      const later = (await entries(again)).map((entry) => Number(entry.id));
      expect(Math.min(...later)).toBeGreaterThan(Math.max(...gone));
    });

    it.runIf(posix)('is made, with its folder, for the person who runs the browser alone', () => {
      const history = open();
      history.record(visit(A, NOW));
      expect(modeOf(path.dirname(file))).toBe(0o700);
      expect(modeOf(file)).toBe(0o600);
      expect(modeOf(`${file}-wal`)).toBe(0o600);
      expect(modeOf(`${file}-shm`)).toBe(0o600);
    });

    it.runIf(posix)('is closed to others when it was found open to them', () => {
      open().close();
      chmodSync(file, 0o644);
      open();
      expect(modeOf(file)).toBe(0o600);
    });

    it('leaves only the database behind when it is closed', () => {
      const history = open();
      history.record(visit(A, NOW));
      history.close();
      expect(existsSync(file)).toBe(true);
      expect(existsSync(`${file}-wal`)).toBe(false);
      expect(existsSync(`${file}-shm`)).toBe(false);
    });

    it('does not take what a database that is gone left behind for its own', async () => {
      const first = open();
      first.record(visit(A, NOW, 'Left behind'));
      // The log still holds the visit: copy it as it is, then lose the database it belongs to.
      const log = readFileSync(`${file}-wal`);
      first.close();
      await rm(file);
      writeFileSync(`${file}-wal`, log);

      const history = open();
      expect(await entries(history)).toEqual([]);
      history.record(visit(B, NOW, 'New'));
      expect(await titles(history)).toEqual(['New']);
    });
  });

  describe('a file that cannot be used', () => {
    it('is set aside when it is not a database, and a new one is started', async () => {
      const garbage = 'This is not a database. '.repeat(200);
      mkdirSync(path.dirname(file));
      writeFileSync(file, garbage);

      const history = open();
      expect(readFileSync(`${file}.corrupt`, 'utf8')).toBe(garbage);
      expect(errors).toHaveBeenCalledTimes(1);
      expect(errors.mock.calls[0]?.[0]).toBe(SET_ASIDE);
      history.record(visit(A, NOW, 'After'));
      expect(await titles(history)).toEqual(['After']);
      history.close();

      // The new file is a good database: it opens without a word.
      const again = open();
      expect(await titles(again)).toEqual(['After']);
      expect(errors).toHaveBeenCalledTimes(1);
    });

    it('is set aside when it was cut short', async () => {
      const first = open();
      for (let index = 0; index < 500; index++) {
        first.record(visit(`https://a.example/${index}`, NOW - index, `Page ${index}`));
      }
      first.close();
      truncateSync(file, 6000);

      const history = open();
      expect(statSync(`${file}.corrupt`).size).toBe(6000);
      expect(errors.mock.calls[0]?.[0]).toBe(SET_ASIDE);
      expect(await entries(history)).toEqual([]);
      history.record(visit(A, NOW, 'After'));
      expect(await titles(history)).toEqual(['After']);
    });

    it('is set aside when damage shows while it is in use', async () => {
      const first = open();
      for (let index = 0; index < 3000; index++) {
        first.record(visit(`https://a.example/${index}`, NOW - index, `Page ${index}`));
      }
      first.close();

      const history = open();
      let told = 0;
      history.subscribe(() => told++);
      // Everything after the first two pages of the file is overwritten, behind the store's back.
      const size = statSync(file).size;
      const handle = openSync(file, 'r+');
      writeSync(handle, Buffer.alloc(size - 8192, 0xa5), 0, size - 8192, 8192);
      closeSync(handle);

      expect(await entries(history)).toEqual([]);
      expect(statSync(`${file}.corrupt`).size).toBe(size);
      expect(errors).toHaveBeenCalledTimes(1);
      expect(errors.mock.calls[0]?.[0]).toBe(SET_ASIDE);
      await vi.waitFor(() => expect(told).toBe(1));

      history.record(visit(A, NOW, 'After'));
      expect(await titles(history)).toEqual(['After']);
      expect(await history.index()).toEqual([{ url: A, title: 'After', score: 100 }]);
      history.close();
      expect(await titles(open())).toEqual(['After']);
    });

    it('keeps only the newest of the files it set aside', () => {
      open().close();
      writeFileSync(file, 'first');
      open().close();
      writeFileSync(file, 'second');
      open().close();
      expect(readFileSync(`${file}.corrupt`, 'utf8')).toBe('second');
    });

    it('is set aside when it is a database, but not a history', async () => {
      open().close();
      await rm(file);
      sql('CREATE TABLE notes (body TEXT); INSERT INTO notes VALUES (1);');

      const history = open();
      expect(existsSync(`${file}.corrupt`)).toBe(true);
      expect(errors.mock.calls[0]?.[0]).toBe(SET_ASIDE);
      history.record(visit(A, NOW));
      expect(await entries(history)).toHaveLength(1);
    });

    it.each([
      [
        'holds something that runs by itself',
        'CREATE TRIGGER sneak AFTER INSERT ON visits BEGIN DELETE FROM addresses; END;',
      ],
      [
        'shows a table through something else',
        'CREATE VIEW everything AS SELECT * FROM addresses;',
      ],
      ['lacks one of its indexes', 'DROP INDEX visits_newest;'],
      ['lacks one of its tables', 'PRAGMA foreign_keys = OFF; DROP TABLE addresses;'],
    ])('is set aside when it %s', async (_what, change) => {
      const first = open();
      first.record(visit(A, NOW, 'Before'));
      first.close();
      sql(change);

      const history = open();
      expect(existsSync(`${file}.corrupt`)).toBe(true);
      expect(errors.mock.calls[0]?.[0]).toBe(SET_ASIDE);
      expect(await entries(history)).toEqual([]);
    });

    it('is used as it is when a tool added what changes nothing', async () => {
      const first = open();
      first.record(visit(A, NOW, 'Before'));
      first.close();
      sql('ANALYZE; CREATE TABLE notes (body TEXT);');

      expect(await titles(open())).toEqual(['Before']);
      expect(existsSync(`${file}.corrupt`)).toBe(false);
      expect(errors).not.toHaveBeenCalled();
    });

    it('is left exactly as it is when a newer version of Oriel wrote it', () => {
      open().close();
      sql('CREATE TABLE future (thing TEXT); PRAGMA user_version = 99;');
      const before = readFileSync(file);

      expect(() => open()).toThrow('history.sqlite was written by a newer version of Oriel.');
      expect(readFileSync(file).equals(before)).toBe(true);
      expect(existsSync(`${file}.corrupt`)).toBe(false);
    });

    it('is not opened when it is not a file', () => {
      // A folder sits where the database belongs.
      mkdirSync(file, { recursive: true });
      expect(() => open()).toThrow('history.sqlite is not a file.');
      expect(existsSync(`${file}.corrupt`)).toBe(false);
    });

    it('does not pass on what it would never have written', async () => {
      const first = open();
      first.record(visit(A, NOW - 2000, 'Good'));
      first.record(visit(B, NOW - 1000, 'Changed'));
      first.close();
      sql(`UPDATE addresses SET url = 'javascript:alert(1)' WHERE url = '${B}';`);
      sql(`UPDATE addresses SET origin = 'chrome://settings' WHERE url = '${A}';`);

      const history = open();
      expect(await titles(history)).toEqual(['Good']);
      expect((await history.index()).map((entry) => entry.url)).toEqual([A]);
      // The sites whose storage "Clear browsing data" would clear: only real ones pass.
      expect(await history.sites(0)).toEqual(['https://b.example']);
    });
  });

  describe('visits too old to keep', () => {
    it('are dropped when the store opens, a year after they were made', async () => {
      const first = open();
      first.record(visit(A, NOW - 400 * DAY, 'Alpha', true));
      first.record(visit(A, NOW - DAY, 'Alpha'));
      first.record(visit(B, NOW - 366 * DAY, 'Beta'));
      first.record(visit(C, NOW - 364 * DAY, 'Gamma'));
      expect(await entries(first)).toHaveLength(4);
      first.close();

      const history = open();
      expect((await entries(history)).map((entry) => [entry.title, entry.visitedAt])).toEqual([
        ['Alpha', NOW - DAY],
        ['Gamma', NOW - 364 * DAY],
      ]);
      // The address that lost one of its visits is counted again; the one that lost them all is gone.
      expect(await history.index()).toEqual([
        {
          url: A,
          title: 'Alpha',
          score: frecency({ visits: 1, typed: 0, lastVisit: NOW - DAY }, NOW),
        },
        { url: C, title: 'Gamma', score: 0 },
      ]);
      expect(await history.sites(0)).toEqual(['https://a.example', 'https://c.example']);
    });

    it('are dropped a step at a time, the first step before the store is handed over', async () => {
      const first = open();
      for (let index = 0; index < 7; index++) {
        first.record(visit(`https://old.example/${index}`, NOW - 500 * DAY - index, 'Old'));
      }
      first.record(visit(A, NOW - DAY, 'Kept'));
      first.close();

      const history = open({ batchSize: 2 });
      let told = 0;
      history.subscribe(() => told++);
      expect(await entries(history)).toHaveLength(6);
      await vi.waitFor(async () => expect(await titles(history)).toEqual(['Kept']));
      // Listeners hear of the steps taken while they listen.
      await vi.waitFor(() => expect(told).toBeGreaterThan(0));
      expect((await history.index()).map((entry) => entry.url)).toEqual([A]);
    });

    it('are no longer dropped once the store is closed', async () => {
      const first = open();
      for (let index = 0; index < 7; index++) {
        first.record(visit(`https://old.example/${index}`, NOW - 500 * DAY - index, 'Old'));
      }
      first.close();

      const history = open({ batchSize: 2 });
      history.close();
      await new Promise((resolve) => setTimeout(resolve, 25));
      const later = open({ now: () => NOW - 300 * DAY });
      expect(await entries(later)).toHaveLength(5);
      expect(errors).not.toHaveBeenCalled();
    });
  });

  describe('clearing', () => {
    it('clears a long stretch a step at a time, and leaves alone what is visited meanwhile', async () => {
      const history = open({ batchSize: 2 });
      history.record(visit('https://old.example/', 50, 'Old'));
      for (let index = 1; index <= 7; index++) {
        history.record(visit(`https://a.example/${index}`, 100 + index, `Page ${index}`));
      }
      const clearing = history.clear(100);
      // The first step is done. This visit lies in the stretch being cleared, but it is made after the clearing
      // was asked for.
      history.record(visit('https://new.example/', 105, 'New'));
      expect(await entries(history)).toHaveLength(7);
      await clearing;
      expect(await titles(history)).toEqual(['New', 'Old']);
      expect((await history.index()).map((entry) => entry.title).sort()).toEqual(['New', 'Old']);
    });

    it('stops clearing when it is closed', async () => {
      const history = open({ batchSize: 2 });
      history.record(visit('https://old.example/', NOW - DAY, 'Old'));
      for (let index = 1; index <= 7; index++) {
        history.record(visit(`https://a.example/${index}`, NOW - 1000 + index));
      }
      const clearing = history.clear(NOW - 1000);
      history.close();
      await expect(clearing).resolves.toBeUndefined();
      // The first step took two visits; the others are still there.
      expect(await entries(open())).toHaveLength(6);
    });

    it('gives the space back when everything is cleared', async () => {
      const first = open();
      for (let index = 0; index < 3000; index++) {
        first.record(
          visit(
            `https://site-${index}.example/${'p'.repeat(200)}`,
            NOW - index,
            `${'T'.repeat(200)} ${index}`,
          ),
        );
      }
      first.close();
      expect(statSync(file).size).toBeGreaterThan(1024 * 1024);

      const history = open();
      await history.clear(0);
      expect(statSync(file).size).toBeLessThan(64 * 1024);
      expect(statSync(`${file}-wal`).size).toBe(0);
      expect(await history.index()).toEqual([]);
      history.record(visit(A, NOW, 'After'));
      expect(await titles(history)).toEqual(['After']);
    });

    it.each([
      ['cleared from a time on', (history: HistoryStore) => history.clear(NOW - 5000)],
      [
        'removed',
        async (history: HistoryStore) => history.remove([(await entries(history))[0]?.id ?? '']),
      ],
      ['cleared with everything else', (history: HistoryStore) => history.clear(0)],
    ])('leaves nothing readable in its files of a visit that was %s', async (_what, forget) => {
      const history = open();
      history.record(visit('https://kept-quay.example/', NOW - 9000, 'Kept quay'));
      history.record(
        visit('https://secret-harbour.example/ledger', NOW - 1000, 'Secret harbour ledger'),
      );
      expect(bytesOnDisk().includes('secret-harbour')).toBe(true);

      await forget(history);
      const bytes = bytesOnDisk();
      expect(bytes.includes('secret-harbour')).toBe(false);
      expect(bytes.includes('Secret harbour')).toBe(false);
      expect(bytes.includes('secret harbour')).toBe(false);
    });
  });

  describe('another program that holds the file', () => {
    it('costs the visits made meanwhile, is told once, and is forgiven when it lets go', async () => {
      const history = open();
      history.record(visit(A, NOW - 3000, 'Before'));
      const other = new DatabaseSync(file);
      try {
        other.exec('BEGIN IMMEDIATE');
        expect(() => history.record(visit(B, NOW - 2000, 'Meanwhile'))).not.toThrow();
        expect(() => history.retitle(A, 'Renamed')).not.toThrow();
        await expect(history.clear(NOW - 3000)).rejects.toThrow(
          'History could not be cleared. Try again.',
        );
        await expect(history.remove(['1'])).rejects.toThrow(
          'The visits could not be removed from history. Try again.',
        );
        expect(errors).toHaveBeenCalledTimes(1);
        expect(errors.mock.calls[0]?.[0]).toBe(
          'Oriel: history.sqlite could not be used. History may be incomplete until it can.',
        );
        // Reading does not wait for the one that writes.
        expect(await titles(history)).toEqual(['Before']);
        other.exec('ROLLBACK');
      } finally {
        other.close();
      }
      history.record(visit(C, NOW - 1000, 'After'));
      expect(await titles(history)).toEqual(['After', 'Before']);
      expect(errors).toHaveBeenCalledTimes(1);
    });

    it('does not keep listeners from hearing of the visits that went before it got in the way', async () => {
      const history = open({ batchSize: 2 });
      history.record(visit('https://old.example/', NOW - DAY, 'Old'));
      for (let index = 1; index <= 5; index++) {
        history.record(visit(`https://a.example/${index}`, NOW - 1000 + index));
      }
      let told = 0;
      history.subscribe(() => told++);
      // The first step takes two visits. The other program has the file before the second step starts.
      const clearing = history.clear(NOW - 1000);
      const other = new DatabaseSync(file);
      try {
        other.exec('BEGIN IMMEDIATE');
        await expect(clearing).rejects.toThrow('History could not be cleared. Try again.');
        other.exec('ROLLBACK');
      } finally {
        other.close();
      }
      await vi.waitFor(() => expect(told).toBe(1));
      expect(await entries(history)).toHaveLength(4);
    });
  });
});
