import { mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { FOLDER_MODE } from '../persistence/document-file';
import type { HistoryStore, Storage } from '../services';
import { openHistoryDatabase, type Sqlite } from './history-database';
import { createMemoryHistory, type HistoryOptions } from './history-store';

/** The database's file, in the storage folder. */
export const HISTORY_FILE = 'history.sqlite';

export interface OpenHistoryOptions extends HistoryOptions {
  /** Loads Node's SQLite module. Tests pass one that fails. */
  readonly loadSqlite?: () => Sqlite;
  /** How many visits one step of a long deletion takes. Tests take fewer. */
  readonly batchSize?: number;
}

/** The stores that are open, by the file each one uses. One file never has two. */
const open = new Map<string, HistoryStore>();

function builtInSqlite(): Sqlite {
  // Asked for when it is needed, not imported at the top of the file: an import that fails stops the whole main
  // process from loading, and the browser must start with or without its history.
  const sqlite: Sqlite | undefined = process.getBuiltinModule('node:sqlite');
  if (!sqlite) {
    throw new Error('This build of Node has no node:sqlite module.');
  }
  return sqlite;
}

function inMemory(why: string, error: unknown, options: HistoryOptions): HistoryStore {
  console.error(
    `Oriel: ${why} History will last until the browser quits.`,
    ...(error === undefined ? [] : [error]),
  );
  return createMemoryHistory(options);
}

/**
 * The normal profile's history: a database, `history.sqlite`, in the storage folder. The browser must start
 * whatever happens to that file, so when there is no folder, when the database module cannot be loaded or when
 * the file cannot be opened, the reason is logged once and history is kept in memory instead.
 *
 * Asking twice for the history of one folder gives the same store: closing it closes it for everyone.
 */
export function openHistory(storage: Storage, options: OpenHistoryOptions = {}): HistoryStore {
  const { folder } = storage;
  if (folder === null) {
    return inMemory('There is no folder to keep history in.', undefined, options);
  }
  let sqlite: Sqlite;
  try {
    sqlite = (options.loadSqlite ?? builtInSqlite)();
  } catch (error) {
    return inMemory('The database module could not be loaded.', error, options);
  }
  let file: string;
  try {
    // The folder's real path names the file the same way however the folder was reached.
    mkdirSync(folder, { recursive: true, mode: FOLDER_MODE });
    file = path.join(realpathSync.native(folder), HISTORY_FILE);
  } catch (error) {
    return inMemory(`${HISTORY_FILE} cannot be kept in ${folder}.`, error, options);
  }
  const known = open.get(file);
  if (known) {
    return known;
  }
  try {
    const store = openHistoryDatabase({
      sqlite,
      file,
      now: options.now,
      notifyDelayMs: options.notifyDelayMs,
      batchSize: options.batchSize,
      onClose: () => {
        open.delete(file);
      },
    });
    open.set(file, store);
    return store;
  } catch (error) {
    return inMemory(`${HISTORY_FILE} could not be opened.`, error, options);
  }
}
