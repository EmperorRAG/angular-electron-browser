/**
 * History in an SQLite database, through Node's own `node:sqlite`.
 *
 *   addresses   one row per address: its title, the text a search looks through, and the counts the index scores by
 *   visits      one row per visit, pointing at its address
 *
 * SQLite works on the main process's only thread, so every call here is kept short: a long deletion is done a
 * step at a time with the event loop running in between, a search asks the smaller table first, and the index
 * looks at the likeliest addresses only.
 *
 * The file is treated like anything else read from disk. A file that is not a database, or not this one, is set
 * aside and a new one is started; what is read from it is checked before it is passed on.
 */
import { chmodSync, closeSync, lstatSync, mkdirSync, openSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import {
  HISTORY_INDEX_SIZE,
  type HistoryEntry,
  type HistoryIndexEntry,
  type HistoryPage,
  type HistoryQuery,
} from '@oriel/contract';
import { FILE_MODE, FOLDER_MODE } from '../persistence/document-file';
import type { HistoryStore } from '../services';
import {
  createNotifier,
  folded,
  HISTORY_KEPT_MS,
  type IndexCandidate,
  isRecordedAddress,
  isRecordedOrigin,
  keptTitle,
  keptVisit,
  MAX_RECORDED_URL_LENGTH,
  NOTIFY_DELAY_MS,
  pageSize,
  pageStart,
  rankedIndex,
  searchTerms,
  visitNumber,
} from './history-rules';

/** Node's SQLite module. Whoever opens the store loads it, and decides what to do when it cannot be loaded. */
export type Sqlite = Pick<typeof import('node:sqlite'), 'DatabaseSync'>;

export interface HistoryDatabaseDeps {
  readonly sqlite: Sqlite;
  /** The database's file. Its folder is made when it is missing. */
  readonly file: string;
  /** The clock: which visits are too old to keep, and how an address scores in the index. */
  readonly now?: () => number;
  /** Instead of `NOTIFY_DELAY_MS`. Tests wait less. */
  readonly notifyDelayMs?: number;
  /** How many visits one step of a long deletion takes. Tests take fewer. */
  readonly batchSize?: number;
  /** Called once, when the store has stopped using the file. */
  readonly onClose?: () => void;
}

/**
 * Each entry takes the database from one version to the next; `PRAGMA user_version` counts the ones applied.
 * An entry is never changed once a build has shipped with it: a change to the tables is a new entry.
 *
 * `folded` is the title and the address in lower case, made by JavaScript, because SQLite's own `lower()` and
 * `LIKE` know the letters of ASCII only. The counts in `addresses` repeat what `visits` holds, so that the index
 * and the list of sites never have to read every visit. Visit numbers are never used twice (AUTOINCREMENT): an
 * id that a window still holds cannot come to mean a later visit.
 */
const MIGRATIONS: readonly string[] = [
  `CREATE TABLE addresses (
     id INTEGER PRIMARY KEY,
     url TEXT NOT NULL UNIQUE,
     title TEXT NOT NULL,
     folded TEXT NOT NULL,
     origin TEXT,
     visits INTEGER NOT NULL,
     typed INTEGER NOT NULL,
     last_visit INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE visits (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     address_id INTEGER NOT NULL REFERENCES addresses (id) ON DELETE CASCADE,
     at INTEGER NOT NULL,
     typed INTEGER NOT NULL
   ) STRICT;
   CREATE INDEX visits_newest ON visits (at DESC, id DESC);
   CREATE INDEX visits_of_address ON visits (address_id, at, typed);
   CREATE INDEX addresses_recent ON addresses (last_visit DESC);
   CREATE INDEX addresses_most_visited ON addresses (visits DESC);
   CREATE INDEX addresses_most_typed ON addresses (typed DESC) WHERE typed > 0;`,
];

/** What the database must hold, as `sqlite_schema` names it, for the statements below to mean what they say. */
const OBJECTS: readonly string[] = [
  'table addresses',
  'table visits',
  'index visits_newest',
  'index visits_of_address',
  'index addresses_recent',
  'index addresses_most_visited',
  'index addresses_most_typed',
];

/**
 * - WAL: a reader never waits for a writer, and a crash loses the last moments at most, never the file.
 * - `synchronous = NORMAL` is what WAL needs to stay whole; a power cut may take the last visits with it.
 * - `secure_delete`: what is deleted is overwritten, so that cleared history is not left readable in the file.
 * - `trusted_schema = OFF` and `cell_size_check`: the file is not trusted to be what this code wrote.
 * - `journal_size_limit`: the log does not stay as large as the largest change ever made.
 */
const PRAGMAS = `
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA secure_delete = ON;
  PRAGMA trusted_schema = OFF;
  PRAGMA cell_size_check = ON;
  PRAGMA journal_size_limit = 8388608;`;

/** How long a call waits for another program that holds the file, before it gives up. The thread waits with it. */
const BUSY_TIMEOUT_MS = 100;
/** Nothing this code writes comes near it. A larger value in the file is refused, not loaded into memory. */
const MAX_VALUE_BYTES = 1024 * 1024;
/** How many visits one step of a long deletion takes: about ten milliseconds of work. */
const DELETE_BATCH = 200;
/**
 * The index is chosen among this many of the most recent addresses, and half as many of the most visited and of
 * the most typed. A history with fewer addresses than this is ranked whole.
 */
const INDEX_CANDIDATES = 2 * HISTORY_INDEX_SIZE;
/** Scores change by the day, so an index that no visit has changed is good for a while. */
const INDEX_FRESH_MS = 60 * 1000;
/** A search that matches no more addresses than this, with no more visits, reads their visits directly. */
const FEW_ADDRESSES = 500;
const FEW_VISITS = 20_000;
/** Beyond any time a visit can have. */
const LATEST = 2 ** 53;
const EARLIEST = -LATEST;
/** SQLite keeps these next to a database in WAL mode. They belong to it and go where it goes. */
const COMPANIONS: readonly string[] = ['-wal', '-shm'];
/** SQLITE_CORRUPT and SQLITE_NOTADB: the file is damaged, or is no database. */
const DAMAGE_CODES: readonly number[] = [11, 26];

const READ_PROBLEM = 'History could not be read. Try again.';
const CLEAR_PROBLEM = 'History could not be cleared. Try again.';
const REMOVE_PROBLEM = 'The visits could not be removed from history. Try again.';

type Row = Readonly<Record<string, unknown>>;

interface Statements {
  readonly upsertAddress: StatementSync;
  readonly insertVisit: StatementSync;
  readonly retitle: StatementSync;
  readonly visitsOf: StatementSync;
  readonly deleteRange: StatementSync;
  readonly deleteIds: StatementSync;
  readonly recount: StatementSync;
  readonly dropUnvisited: StatementSync;
  readonly lastVisitId: StatementSync;
  readonly anyVisit: StatementSync;
  readonly anyVisitBefore: StatementSync;
  readonly sites: StatementSync;
  readonly mostRecent: StatementSync;
  readonly mostVisited: StatementSync;
  readonly mostTyped: StatementSync;
}

interface Connection {
  readonly db: DatabaseSync;
  readonly statements: Statements;
  /** Visits newest first, of addresses that hold every one of `terms` words. Made when first asked for. */
  scan(terms: number): StatementSync;
  /** The addresses that hold every one of `terms` words. */
  match(terms: number): StatementSync;
}

const notNull = <T>(value: T | null): value is T => value !== null;
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const whole = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) ? value : null;

/** An error that says the file is not a history database this code can use. It is set aside like a damaged one. */
function notOurs(message: string): Error {
  return Object.assign(new Error(message), { damaged: true });
}

function isDamage(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  if ('damaged' in error && error.damaged === true) {
    return true;
  }
  const code = 'errcode' in error ? error.errcode : undefined;
  return typeof code === 'number' && DAMAGE_CODES.includes(code & 0xff);
}

function closeQuietly(db: DatabaseSync): void {
  try {
    db.close();
  } catch {
    // It was not open.
  }
}

/** Runs `work` as one change: all of it is kept, or none of it. */
function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      if (db.isTransaction) {
        db.exec('ROLLBACK');
      }
    } catch {
      // The first error is the one that says what went wrong.
    }
    throw error;
  }
}

/** Makes sure the file is there, and its owner's alone, before SQLite opens it. */
function prepareFile(file: string): void {
  mkdirSync(path.dirname(file), { recursive: true, mode: FOLDER_MODE });
  const found = lstatSync(file, { throwIfNoEntry: false });
  if (!found) {
    // What a database that is gone left behind belongs to no file, and must not be taken for this one's.
    for (const suffix of COMPANIONS) {
      rmSync(file + suffix, { force: true, recursive: true });
    }
    // SQLite would make a file that everyone the system's defaults allow could read.
    closeSync(openSync(file, 'wx', FILE_MODE));
    return;
  }
  if (!found.isFile()) {
    throw new Error(`${path.basename(file)} is not a file.`);
  }
  if (process.platform !== 'win32' && (found.mode & 0o077) !== 0) {
    chmodSync(file, FILE_MODE);
  }
}

/** Moves the database out of the way, with what belongs to it, for a person to look at. Nothing is deleted. */
function setAside(file: string): void {
  const aside = `${file}.corrupt`;
  // Only the newest damaged database is kept.
  for (const suffix of ['', ...COMPANIONS]) {
    rmSync(aside + suffix, { force: true, recursive: true });
  }
  renameSync(file, aside);
  for (const suffix of COMPANIONS) {
    if (lstatSync(file + suffix, { throwIfNoEntry: false })) {
      renameSync(file + suffix, aside + suffix);
    }
  }
}

function versionOf(db: DatabaseSync): number {
  return whole(db.prepare('PRAGMA user_version').get()?.['user_version']) ?? 0;
}

/** Brings the tables to the version this code works with. */
function migrate(db: DatabaseSync, version: number): void {
  const objects = db.prepare('SELECT count(*) AS count FROM sqlite_schema').get()?.['count'];
  if (version === 0 && objects !== 0) {
    throw notOurs('The file is a database, but not a history.');
  }
  for (const [index, sql] of MIGRATIONS.entries()) {
    if (index >= version) {
      transaction(db, () => {
        db.exec(sql);
        // A pragma takes no bound value. This one is a number counted here, never anything read or given.
        db.exec(`PRAGMA user_version = ${index + 1}`);
      });
    }
  }
}

/**
 * The tables and indexes must be there, and nothing that runs by itself: a trigger or a view in the file could
 * make a statement do something other than what it says.
 */
function checkObjects(db: DatabaseSync): void {
  const found = db
    .prepare("SELECT type || ' ' || name AS object FROM sqlite_schema")
    .all()
    .map((row) => text(row['object']) ?? '');
  const missing = OBJECTS.filter((object) => !found.includes(object));
  const extra = found.filter((object) => /^(?:trigger|view) /.test(object));
  if (missing.length || extra.length) {
    throw notOurs(`The history's tables are not the ones expected (${[...missing, ...extra][0]}).`);
  }
}

const ENTRY = 'v.id AS id, a.url AS url, a.title AS title, v.at AS at';
const CANDIDATE = 'url, title, visits, typed, last_visit AS lastVisit';
/** One word of a search. `instr` looks for the very characters: `%` and `_` mean nothing special to it. */
const WORD = 'instr(a.folded, ?) > 0';

function prepare(db: DatabaseSync): Statements {
  return {
    upsertAddress: db.prepare(
      `INSERT INTO addresses (url, title, folded, origin, visits, typed, last_visit)
       VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6)
       ON CONFLICT (url) DO UPDATE SET
         title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE title END,
         folded = CASE WHEN excluded.title <> '' THEN excluded.folded ELSE folded END,
         visits = visits + 1,
         typed = typed + excluded.typed,
         last_visit = max(last_visit, excluded.last_visit)
       RETURNING id`,
    ),
    insertVisit: db.prepare('INSERT INTO visits (address_id, at, typed) VALUES (?1, ?2, ?3)'),
    retitle: db.prepare(
      'UPDATE addresses SET title = ?2, folded = ?3 WHERE url = ?1 AND title <> ?2',
    ),
    // The joins are written in the order they must run in: SQLite keeps the order of a CROSS JOIN.
    visitsOf: db.prepare(
      `SELECT ${ENTRY}
       FROM json_each(?1) AS wanted
       CROSS JOIN addresses AS a ON a.id = wanted.value
       CROSS JOIN visits AS v ON v.address_id = a.id
       WHERE (v.at, v.id) < (?2, ?3)
       ORDER BY v.at DESC, v.id DESC
       LIMIT ?4`,
    ),
    deleteRange: db.prepare(
      `DELETE FROM visits WHERE id IN (
         SELECT id FROM visits WHERE at >= ?1 AND at < ?2 AND id <= ?3
         ORDER BY at DESC, id DESC LIMIT ?4
       ) RETURNING address_id`,
    ),
    deleteIds: db.prepare(
      'DELETE FROM visits WHERE id IN (SELECT value FROM json_each(?1)) RETURNING address_id',
    ),
    recount: db.prepare(
      `UPDATE addresses SET
         visits = (SELECT count(*) FROM visits AS v WHERE v.address_id = addresses.id),
         typed = (SELECT coalesce(sum(v.typed), 0) FROM visits AS v WHERE v.address_id = addresses.id),
         last_visit = (SELECT coalesce(max(v.at), 0) FROM visits AS v WHERE v.address_id = addresses.id)
       WHERE id IN (SELECT value FROM json_each(?1))`,
    ),
    dropUnvisited: db.prepare(
      'DELETE FROM addresses WHERE visits = 0 AND id IN (SELECT value FROM json_each(?1))',
    ),
    lastVisitId: db.prepare('SELECT coalesce(max(id), 0) AS id FROM visits'),
    anyVisit: db.prepare('SELECT EXISTS (SELECT 1 FROM visits) AS found'),
    anyVisitBefore: db.prepare('SELECT EXISTS (SELECT 1 FROM visits WHERE at < ?1) AS found'),
    sites: db.prepare(
      'SELECT DISTINCT origin FROM addresses WHERE last_visit >= ?1 AND origin IS NOT NULL',
    ),
    mostRecent: db.prepare(`SELECT ${CANDIDATE} FROM addresses ORDER BY last_visit DESC LIMIT ?1`),
    mostVisited: db.prepare(`SELECT ${CANDIDATE} FROM addresses ORDER BY visits DESC LIMIT ?1`),
    mostTyped: db.prepare(
      `SELECT ${CANDIDATE} FROM addresses WHERE typed > 0 ORDER BY typed DESC LIMIT ?1`,
    ),
  };
}

/**
 * Opens the file as a history database, or throws. The statement of a search is made of the same clause once
 * per word, never of anything that was typed: every value is bound.
 */
function connect(sqlite: Sqlite, file: string): Connection {
  prepareFile(file);
  const db = new sqlite.DatabaseSync(file, {
    timeout: BUSY_TIMEOUT_MS,
    enableForeignKeyConstraints: true,
    defensive: true,
    limits: { length: MAX_VALUE_BYTES },
  });
  try {
    // Read before anything is written: a database from a newer Oriel is left exactly as it is.
    const version = versionOf(db);
    if (version > MIGRATIONS.length) {
      throw new Error(`${path.basename(file)} was written by a newer version of Oriel.`);
    }
    db.exec(PRAGMAS);
    migrate(db, version);
    checkObjects(db);
    const scans = new Map<number, StatementSync>();
    const matches = new Map<number, StatementSync>();
    const made = (
      known: Map<number, StatementSync>,
      terms: number,
      sql: () => string,
    ): StatementSync => {
      let statement = known.get(terms);
      if (!statement) {
        statement = db.prepare(sql());
        known.set(terms, statement);
      }
      return statement;
    };
    return {
      db,
      statements: prepare(db),
      scan: (terms) =>
        made(
          scans,
          terms,
          () =>
            // The place a page starts at is a time and an id, compared as the list is ordered: a time alone
            // would pass over the visits that share the millisecond the page before ended in.
            `SELECT ${ENTRY} FROM visits AS v CROSS JOIN addresses AS a ON a.id = v.address_id
             WHERE (v.at, v.id) < (?, ?)${` AND ${WORD}`.repeat(terms)}
             ORDER BY v.at DESC, v.id DESC LIMIT ?`,
        ),
      match: (terms) =>
        made(
          matches,
          terms,
          () =>
            `SELECT a.id AS id, a.visits AS visits FROM addresses AS a
             WHERE ${Array.from({ length: terms }, () => WORD).join(' AND ')} LIMIT ?`,
        ),
    };
  } catch (error) {
    closeQuietly(db);
    throw error;
  }
}

function toEntry(row: Row): HistoryEntry | null {
  const id = whole(row['id']);
  const url = text(row['url']);
  const title = text(row['title']);
  const at = whole(row['at']);
  return id === null || url === null || title === null || at === null || !isRecordedAddress(url)
    ? null
    : { id: String(id), url, title: title || url, visitedAt: at, favicon: null };
}

function toCandidate(row: Row): IndexCandidate | null {
  const url = text(row['url']);
  const title = text(row['title']);
  const visits = whole(row['visits']);
  const typed = whole(row['typed']);
  const lastVisit = whole(row['lastVisit']);
  return url === null ||
    title === null ||
    visits === null ||
    typed === null ||
    lastVisit === null ||
    !isRecordedAddress(url)
    ? null
    : { url, title, visits, typed, lastVisit };
}

/** A page of visits, newest first. */
function page({ statements, scan, match }: Connection, query: HistoryQuery): HistoryPage {
  const terms = searchTerms(query.text);
  const size = pageSize(query.limit);
  const start = pageStart(query.after);
  // SQLite holds whole numbers of 64 bits: a place past them all is the largest it is sure to hold.
  const at = Math.max(EARLIEST, Math.min(start.at, LATEST));
  const id = Math.max(0, Math.min(start.id, LATEST));
  let rows: readonly Row[];
  if (terms.length === 0) {
    rows = scan(0).all(at, id, size + 1);
  } else {
    // There are far fewer addresses than visits, so they are asked first which of them hold the words.
    const matched = match(terms.length).all(...terms, FEW_ADDRESSES + 1);
    const visits = matched.reduce((sum, row) => sum + (whole(row['visits']) ?? 0), 0);
    if (matched.length === 0) {
      rows = [];
    } else if (matched.length <= FEW_ADDRESSES && visits <= FEW_VISITS) {
      const ids = matched.map((row) => whole(row['id'])).filter(notNull);
      rows = statements.visitsOf.all(JSON.stringify(ids), at, id, size + 1);
    } else {
      // The words are common: reading the visits newest first soon finds a page of them.
      rows = scan(terms.length).all(at, id, ...terms, size + 1);
    }
  }
  return { entries: rows.slice(0, size).map(toEntry).filter(notNull), more: rows.length > size };
}

/**
 * The lists the index is chosen from, and how much is read of each. Scoring every address would mean reading
 * every address: the best are found among the most recent, the most visited and the most typed, each of which
 * an index of the table lists in order.
 */
const CANDIDATE_LISTS: readonly (readonly [keyof Statements, number])[] = [
  ['mostRecent', INDEX_CANDIDATES],
  ['mostVisited', INDEX_CANDIDATES / 2],
  ['mostTyped', INDEX_CANDIDATES / 2],
];

/**
 * Deletes the visits `select` returns, in one change with what follows from it: the counts of their addresses
 * are made right again, and an address left without a visit goes too. Returns how many visits went.
 */
function deleteStep({ db, statements }: Connection, select: () => readonly Row[]): number {
  return transaction(db, () => {
    const rows = select();
    const addresses = JSON.stringify([
      ...new Set(rows.map((row) => whole(row['address_id'])).filter(notNull)),
    ]);
    statements.recount.run(addresses);
    statements.dropUnvisited.run(addresses);
    return rows.length;
  });
}

/**
 * Work that only tidies the file. When it cannot be done now nothing is lost, so the only failure passed on is
 * the one that says the file is damaged.
 */
function tidy(work: () => void): void {
  try {
    work();
  } catch (error) {
    if (isDamage(error)) {
      throw error;
    }
  }
}

/** Folds what the log holds into the file, so that what was deleted is not left readable in either. */
function settle({ db }: Connection): void {
  tidy(() => db.exec('PRAGMA wal_checkpoint(TRUNCATE)'));
}

/** Empties the history. Returns whether there was anything in it. */
function empty({ db, statements }: Connection): boolean {
  const any = statements.anyVisit.get()?.['found'] === 1;
  // With nothing to check for each row, SQLite empties a table in one step instead of row by row.
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    transaction(db, () => db.exec('DELETE FROM visits; DELETE FROM addresses;'));
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
  return any;
}

/** Gives the space of an emptied history back: the file shrinks to its tables alone. */
function reclaim({ db }: Connection): void {
  tidy(() => {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.exec('VACUUM');
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  });
}

const pause = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/**
 * Opens the history database in `deps.file`, making it when it is not there. A file that is damaged, or is not a
 * history database, is set aside as `<file>.corrupt` and a new one is started; the same is done when damage shows
 * later, while the store is in use.
 *
 * Throws when no database can be had: the folder cannot be written to, another program holds the file, or the
 * file comes from a newer version of Oriel (it is then left as it is).
 */
export function openHistoryDatabase(deps: HistoryDatabaseDeps): HistoryStore {
  const { sqlite, file } = deps;
  const now = deps.now ?? Date.now;
  const batchSize = Math.max(1, deps.batchSize ?? DELETE_BATCH);
  const notifier = createNotifier(deps.notifyDelayMs ?? NOTIFY_DELAY_MS);
  const name = path.basename(file);

  /** `null` once the store is closed, or when a damaged database could not be replaced. */
  let connection: Connection | null = null;
  /** Counts the databases this store has used. A long deletion stops when the one it started on is gone. */
  let epoch = 0;
  /** Counts the changes. What `index` answered stays good until the next one. */
  let changes = 0;
  /** The last index that was asked for, or the one being made: whoever asks meanwhile gets the same. */
  let lastIndex:
    | {
        readonly changes: number;
        readonly at: number;
        readonly entries: Promise<readonly HistoryIndexEntry[]>;
      }
    | undefined;
  /**
   * A failure has been told, and nothing has been written since: the next one is not told again. Reading does
   * not count, because another program that holds the file stops the writing only.
   */
  let failing = false;

  /** Something was written, and it changed what the history holds. */
  function changed(): void {
    failing = false;
    changes++;
    notifier.changed();
  }

  function tell(error: unknown): void {
    if (!failing) {
      failing = true;
      console.error(
        `Oriel: ${name} could not be used. History may be incomplete until it can.`,
        error,
      );
    }
  }

  /** The store stops using the file, for good. */
  function shut(): void {
    const closing = connection;
    connection = null;
    epoch++;
    notifier.stop();
    if (closing) {
      closeQuietly(closing.db);
    }
    deps.onClose?.();
  }

  function replaceDamaged(reason: unknown): void {
    if (connection) {
      closeQuietly(connection.db);
      connection = null;
    }
    epoch++;
    setAside(file);
    console.error(
      `Oriel: ${name} could not be read and was set aside as ${name}.corrupt. History starts empty.`,
      reason,
    );
    connection = connect(sqlite, file);
  }

  /**
   * Runs `work` on the database. When the database turns out to be damaged it is set aside, a new one is started,
   * and `work` runs once more, on that one.
   */
  function use<T>(work: (connection: Connection) => T): T {
    if (!connection) {
      throw new Error(`${name} is closed.`);
    }
    try {
      return work(connection);
    } catch (error) {
      if (!isDamage(error)) {
        throw error;
      }
      let fresh: Connection | null;
      try {
        replaceDamaged(error);
        fresh = connection;
      } catch (failure) {
        fresh = null;
        tell(failure);
      }
      if (!fresh) {
        shut();
        throw error;
      }
      changed();
      return work(fresh);
    }
  }

  /** What an asking call answers: `nothing` once the store is closed, a plain sentence when it fails. */
  function asked<T>(nothing: T, problem: string, work: (connection: Connection) => T): Promise<T> {
    if (!connection) {
      return Promise.resolve(nothing);
    }
    try {
      return Promise.resolve(use(work));
    } catch (error) {
      tell(error);
      return Promise.reject(new Error(problem, { cause: error }));
    }
  }

  /**
   * Ranks the likeliest addresses at the time `at`. Each list is read in a turn of the event loop of its own; a
   * visit made in between shows in the lists read after it, which is as good as any other moment.
   */
  async function makeIndex(at: number): Promise<readonly HistoryIndexEntry[]> {
    const found = new Map<string, IndexCandidate>();
    try {
      for (const [position, [list, limit]] of CANDIDATE_LISTS.entries()) {
        if (position > 0) {
          await pause();
        }
        if (!connection) {
          return [];
        }
        const rows = use(({ statements }) => statements[list].all(limit));
        for (const row of rows) {
          const candidate = toCandidate(row);
          if (candidate) {
            found.set(candidate.url, candidate);
          }
        }
        if (position === 0 && rows.length < limit) {
          // That was every address there is.
          break;
        }
      }
    } catch (error) {
      tell(error);
      throw new Error(READ_PROBLEM, { cause: error });
    }
    return rankedIndex(found.values(), at);
  }

  /**
   * One step of a deletion: the visits `select` returns go, with what follows from it (see `deleteStep`), and
   * listeners hear of it. Returns how many visits went.
   */
  function deleteNow(select: (connection: Connection) => readonly Row[]): number {
    const deleted = use((each) => deleteStep(each, () => select(each)));
    if (deleted > 0) {
      changed();
    }
    return deleted;
  }

  /**
   * Deletes the visits from `from` up to, not including, `to`, a step at a time. Visits recorded after it has
   * started are left alone, whatever their time. Returns how many visits went.
   */
  async function deleteRange(from: number, to: number): Promise<number> {
    const started = epoch;
    const last = use(({ statements }) => whole(statements.lastVisitId.get()?.['id']) ?? 0);
    let deleted = 0;
    for (;;) {
      const step = deleteNow(({ statements }) =>
        statements.deleteRange.all(from, to, last, batchSize),
      );
      deleted += step;
      if (step < batchSize) {
        return deleted;
      }
      await pause();
      if (!connection || epoch !== started) {
        return deleted;
      }
    }
  }

  /** Drops the visits too old to keep: the first step now, the rest while the browser runs. */
  async function prune(): Promise<void> {
    try {
      const deleted = await deleteRange(EARLIEST, now() - HISTORY_KEPT_MS);
      if (deleted > 0 && connection) {
        use(settle);
      }
    } catch (error) {
      tell(error);
    }
  }

  try {
    connection = connect(sqlite, file);
  } catch (error) {
    if (!isDamage(error)) {
      throw error;
    }
    replaceDamaged(error);
  }
  void prune();
  if (!connection) {
    throw new Error(`${name} could not be replaced by a new database.`);
  }

  return {
    record(visit) {
      const kept = connection ? keptVisit(visit) : null;
      if (!kept) {
        return;
      }
      try {
        use(({ db, statements }) =>
          transaction(db, () => {
            const typed = kept.typed ? 1 : 0;
            const address = whole(
              statements.upsertAddress.get(
                kept.url,
                kept.title,
                folded(kept.title, kept.url),
                kept.origin,
                typed,
                kept.at,
              )?.['id'],
            );
            if (address === null) {
              throw new Error('The address was given no number.');
            }
            statements.insertVisit.run(address, kept.at, typed);
          }),
        );
        changed();
      } catch (error) {
        tell(error);
      }
    },
    retitle(url, title) {
      const next = connection ? keptTitle(title, url) : '';
      // No address that long was ever recorded.
      if (!next || typeof url !== 'string' || url.length > MAX_RECORDED_URL_LENGTH) {
        return;
      }
      try {
        const { changes: retitled } = use(({ statements }) =>
          statements.retitle.run(url, next, folded(next, url)),
        );
        if (Number(retitled) > 0) {
          changed();
        }
      } catch (error) {
        tell(error);
      }
    },
    query(query) {
      return asked<HistoryPage>({ entries: [], more: false }, READ_PROBLEM, (each) =>
        page(each, query),
      );
    },
    async remove(ids) {
      if (!connection) {
        return;
      }
      const numbers = [...new Set(ids.map(visitNumber).filter(notNull))];
      const started = epoch;
      let deleted = 0;
      try {
        for (let from = 0; from < numbers.length; from += batchSize) {
          if (from > 0) {
            await pause();
            if (!connection || epoch !== started) {
              break;
            }
          }
          const wanted = JSON.stringify(numbers.slice(from, from + batchSize));
          deleted += deleteNow(({ statements }) => statements.deleteIds.all(wanted));
        }
        if (deleted > 0 && connection) {
          use(settle);
        }
      } catch (error) {
        tell(error);
        throw new Error(REMOVE_PROBLEM, { cause: error });
      }
    },
    index() {
      if (!connection) {
        return Promise.resolve([]);
      }
      const at = now();
      if (
        !lastIndex ||
        lastIndex.changes !== changes ||
        Math.abs(at - lastIndex.at) > INDEX_FRESH_MS
      ) {
        const made = { changes, at, entries: makeIndex(at) };
        lastIndex = made;
        // An index that could not be made is not the answer to the next call.
        made.entries.catch(() => {
          if (lastIndex === made) {
            lastIndex = undefined;
          }
        });
      }
      return lastIndex.entries;
    },
    sites(since) {
      return asked<readonly string[]>([], READ_PROBLEM, ({ statements }) =>
        statements.sites
          .all(since)
          .map((row) => text(row['origin']))
          .filter((origin): origin is string => origin !== null && isRecordedOrigin(origin))
          .sort(),
      );
    },
    async clear(since) {
      if (!connection || Number.isNaN(since)) {
        return;
      }
      try {
        // When no visit is older than `since`, everything goes, and that is done in one step.
        const everything =
          since <= 0 ||
          use(({ statements }) => statements.anyVisitBefore.get(since)?.['found'] !== 1);
        if (everything) {
          if (use(empty)) {
            changed();
          }
          use(reclaim);
        } else if ((await deleteRange(since, LATEST)) > 0 && connection) {
          use(settle);
        }
      } catch (error) {
        tell(error);
        throw new Error(CLEAR_PROBLEM, { cause: error });
      }
    },
    subscribe: notifier.subscribe,
    close() {
      if (connection) {
        shut();
      }
    },
  };
}
