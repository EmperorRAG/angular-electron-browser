/**
 * One profile's downloads: where each file goes, what the list shows, and what is kept between runs.
 *
 * A page starts a download and a server names the file, so both are hostile here. The path is chosen in this
 * module and nowhere else: the downloads folder, the name made safe, and a number added until nothing is in the
 * way. No save dialog opens, nothing is overwritten, and the path never leaves this module except to the disk.
 *
 * Opening a file is the one thing a download does to the computer. A file of a kind that can run programs is
 * opened only after the person has said so, and it is this module that asks, whoever asked for the file to be
 * opened and whatever they asked before.
 *
 * Everything of Electron's arrives in `deps` or as a plain shape (`DownloadItemLike`, `DownloadSessionLike`), so
 * the rules are tested with fakes.
 */
import path from 'node:path';
import {
  type DownloadsState,
  type DownloadState,
  type NoticeEvent,
  quotableFileName,
  schemeOf,
} from '@oriel/contract';
import { createThrottle, type Timers } from '../ipc/throttle';
import type { Downloads, JsonFile } from '../services';
import { createStore } from '../store';
import { isRiskyFileType, safeFileName, uniqueFileName } from './file-name';

/** What this module asks of one of Electron's download items. */
export interface DownloadItemLike {
  getFilename(): string;
  getURL(): string;
  getURLChain(): string[];
  getTotalBytes(): number;
  getReceivedBytes(): number;
  getCurrentBytesPerSecond(): number;
  isPaused(): boolean;
  setSavePath(path: string): void;
  pause(): void;
  resume(): void;
  cancel(): void;
  on(
    event: 'updated',
    listener: (event: unknown, state: 'progressing' | 'interrupted') => void,
  ): unknown;
  on(
    event: 'done',
    listener: (event: unknown, state: 'completed' | 'cancelled' | 'interrupted') => void,
  ): unknown;
}

/** What this module asks of one of Electron's sessions. */
export interface DownloadSessionLike {
  on(
    event: 'will-download',
    listener: (
      event: { preventDefault(): void },
      item: DownloadItemLike,
      /** The page that started the download, as Electron hands it over. Absent for none. */
      contents?: unknown,
    ) => void,
  ): unknown;
  downloadURL(url: string): void;
}

export interface DownloadsDeps {
  /** The folder files are saved in, as an absolute path. Asked for each download. */
  readonly folder: () => string;
  /** Opens a file with the system's app for it. Resolves with `''`, or with what went wrong. */
  readonly openPath: (path: string) => Promise<string>;
  readonly showItemInFolder: (path: string) => void;
  /** Whether anything is at `path`. Asked before a name is used, and before a file is opened or shown. */
  readonly exists: (path: string) => boolean;
  readonly notify: (notice: NoticeEvent) => void;
  /** Where the list is kept between runs. `null`: nowhere, as for a private window. */
  readonly file: JsonFile | null;
  /**
   * The space left in a folder, in bytes, or `undefined` when it cannot be told. Electron does not say why a
   * download stopped, so a full disk is told from a lost connection by looking.
   */
  readonly freeBytes?: (folder: string) => number | undefined;
  /**
   * Puts the system's mark for a file from the internet on a finished download, where the system has one: with
   * it, macOS checks a program before it first runs. Settles when the mark is on, or could not be put on.
   */
  readonly mark?: (path: string) => Promise<unknown>;
  /** Milliseconds since the epoch. */
  readonly now?: () => number;
  readonly timers?: Timers;
  /** Makes an id no other download has. Tests pass a counter. */
  readonly newId?: () => string;
  /**
   * Who controls the page that started a download (Electron's `webContents` of `will-download`, as it is):
   * an extension holds its tab (`tab`), or controls the window that shows it (`window`); `null` when nobody
   * does or the download came from no page. Absent: nobody controls anything. It is asked about every
   * download but the person's own retry from the list, so `contents` may be `null` or `undefined`: Electron
   * names no page when the one that started the download went away before the item was made. It must answer
   * for that too, and not throw (a throw refuses the download without a word).
   */
  readonly controlledBy?: (
    contents: unknown,
  ) => { readonly name: string; readonly what: 'tab' | 'window' } | null;
  /** A development Oriel the bridge started (`ORIEL_AUTOMATION_SEED`): a controlled tab's downloads are kept. */
  readonly seeded?: boolean;
  /**
   * Told once, right after the notice, of each download `controlledBy` refused, with the same `contents`, so that
   * the refusal goes on the list of what the tab's page asked and was refused (A.7). Never for a seeded run, a
   * download that was not refused, or the person's own retry. A throw changes nothing: the download stays refused.
   */
  readonly refusedIn?: (contents: unknown) => void;
}

export interface ProfileDownloads extends Downloads {
  watch(session: DownloadSessionLike): void;
}

/** The list keeps this many downloads. The oldest finished ones make room; a running one is never dropped. */
const MAX_ENTRIES = 500;
/** Progress reaches the window UI at most ten times a second. */
const PROGRESS_INTERVAL_MS = 100;
/** How long a download that was started again may take to appear before it counts as failed. */
const RETRY_WAIT_MS = 5 * 60_000;
/** The longest address kept for a download. A `data:` address can be megabytes, and the list is sent whole. */
const MAX_ADDRESS_LENGTH = 4096;
const MAX_ID_LENGTH = 64;
const MAX_PATH_LENGTH = 4096;
/** A notice names the file. A name longer than this loses its middle, so it cannot fill the snack bar. */
const MAX_NAME_IN_NOTICE = 48;
/** With less room than this left, a download that stopped is put down to the disk. */
const LOW_DISK_BYTES = 1024 * 1024;
const FALLBACK_NAME = 'download';
/** The most of an extension's name that a notice gives. */
const MAX_HOLDER_IN_NOTICE = 40;
/** Characters that could change how a notice reads, or break its line: controls, format marks, separators. */
const UNSHOWN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

const SHOW_DOWNLOADS = { label: 'Show downloads', command: 'open.downloads' } as const;

/** Why a download failed, as it is saved, and the sentence the list shows for it. */
const REASONS = {
  space: 'There is not enough disk space.',
  connection: 'The connection was lost.',
  start: 'The download could not start.',
  unfinished: 'The download could not be finished.',
  missing: 'The file was moved or deleted.',
  closed: 'The browser closed before it finished.',
} as const;
type Reason = keyof typeof REASONS;

const STATES = ['in-progress', 'paused', 'complete', 'failed', 'cancelled'] as const;

/** A download that was started again and that Electron has not announced yet. */
interface Waiting {
  readonly url: string;
  readonly timer: unknown;
}

interface Entry {
  readonly id: string;
  fileName: string;
  /** Where the file came from, for the list: cut down to something short and without a password. */
  url: string;
  /** The address the download was asked for, to ask for it again. `''`: it cannot be asked for again. */
  source: string;
  /** Where the file is. This goes to the disk and nowhere else. */
  path: string;
  startedAt: number;
  state: DownloadState['state'];
  receivedBytes: number;
  totalBytes: number;
  bytesPerSecond: number;
  reason?: Reason;
  /** The transfer, for as long as it runs. Whatever an item says once it is no longer here is ignored. */
  item?: DownloadItemLike;
  session?: DownloadSessionLike;
  waiting?: Waiting;
  /** The system's mark going on the finished file. It settles either way, and the file is not opened before. */
  marking?: Promise<unknown>;
  /** The question that is open about this file, which can run programs: whether it is to be opened. */
  asking?: object;
  /** What the list shows for this entry, kept until the entry changes. */
  view?: DownloadState;
}

const GLOBAL_TIMERS: Timers = {
  now: () => performance.now(),
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (handle) => {
    clearTimeout(handle as Parameters<typeof clearTimeout>[0]);
  },
};

let counter = 0;
const defaultId = (): string => `dl-${Date.now().toString(36)}-${(++counter).toString(36)}`;

/** A count of bytes: a whole number that is not negative, whatever was given. */
function bytes(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(Math.floor(value), Number.MAX_SAFE_INTEGER)
    : 0;
}

/** One part of a path and nothing more: joined to a folder, it names a file in that folder. */
function isSegment(name: string): boolean {
  return name !== '' && name !== '.' && name !== '..' && !/[\\/\0]/.test(name);
}

/** A path as a file system that ignores case and the form of accents would compare it. */
function folded(file: string): string {
  return file.normalize('NFC').toLowerCase();
}

/**
 * An `http:` or `https:` address without a name and a password in it, or `''` for anything else. Only such an
 * address is asked for again, and a password is kept neither in the list nor on disk.
 */
function webAddress(url: string): string {
  if (url.length > MAX_ADDRESS_LENGTH || !/^https?:/i.test(url) || !URL.canParse(url)) {
    return '';
  }
  const parsed = new URL(url);
  parsed.username = '';
  parsed.password = '';
  return parsed.href;
}

/**
 * The address the list shows. One that is too long is replaced by where it points (`https://example.com/`) or
 * by its scheme (`data:`): cutting it could leave an address that reads as another site's.
 */
function listedAddress(url: string): string {
  const scheme = schemeOf(url);
  if (scheme === 'http' || scheme === 'https') {
    const web = webAddress(url);
    if (web) {
      return web;
    }
    return URL.canParse(url) ? `${new URL(url).origin}/` : '';
  }
  if (url.length <= MAX_ADDRESS_LENGTH) {
    return url;
  }
  return scheme ? `${scheme}:` : '';
}

function sameAddress(one: string, other: string): boolean {
  const spelled = (url: string): string => (URL.canParse(url) ? new URL(url).href : url);
  return one === other || spelled(one) === spelled(other);
}

/**
 * A file's name as a notice gives it. A server chose the name, and it could be a sentence of its own ("Your
 * computer is at risk, call…"). So every notice starts with Oriel's words, and the name comes after them between
 * quotation marks, without marks of its own and with its end in sight.
 */
function quoted(name: string): string {
  return `“${quotableFileName(name, MAX_NAME_IN_NOTICE)}”`;
}

/**
 * An extension's name as a notice gives it: without control, format or separator characters, and 40 characters
 * at most. It comes from a manifest main has read, and the notice is the last place to be careful.
 */
function holderName(name: string): string {
  const shown = Array.from(name.replace(UNSHOWN, '').trim())
    .slice(0, MAX_HOLDER_IN_NOTICE)
    .join('')
    .trim();
  return shown || 'An extension';
}

const isActive = (entry: Entry): boolean =>
  entry.state === 'in-progress' || entry.state === 'paused';

function viewOf(entry: Entry): DownloadState {
  entry.view ??= {
    id: entry.id,
    fileName: entry.fileName,
    url: entry.url,
    state: entry.state,
    receivedBytes: entry.receivedBytes,
    totalBytes: entry.totalBytes,
    startedAt: entry.startedAt,
    bytesPerSecond: entry.bytesPerSecond,
    ...(entry.state === 'failed' ? { error: REASONS[entry.reason ?? 'unfinished'] } : {}),
  };
  return entry.view;
}

/** What is kept on disk for one download. */
function savedOf(entry: Entry): Record<string, unknown> {
  return {
    id: entry.id,
    fileName: entry.fileName,
    url: entry.url,
    source: entry.source,
    path: entry.path,
    state: entry.state,
    reason: entry.reason,
    receivedBytes: entry.receivedBytes,
    totalBytes: entry.totalBytes,
    startedAt: entry.startedAt,
  };
}

/** The oldest finished downloads go until the list fits. `list` is newest first. */
function capped(list: readonly Entry[]): readonly Entry[] {
  let excess = list.length - MAX_ENTRIES;
  if (excess <= 0) {
    return list;
  }
  const kept: Entry[] = [];
  for (const entry of [...list].reverse()) {
    if (excess > 0 && !isActive(entry)) {
      excess -= 1;
    } else {
      kept.push(entry);
    }
  }
  return kept.reverse();
}

/**
 * One saved download, or `null` when it is not one. The file may have been edited or damaged, so nothing in it
 * is taken on trust: the name must be one this module would give, and the path must be that name in `folder`,
 * the downloads folder, so that what the list shows is what `open` opens, and it is a file this module saved.
 * (Should the system's downloads folder change, the downloads saved in the old one leave the list. Their files
 * stay where they are.)
 */
function readEntry(raw: unknown, now: number, folder: string): Entry | null {
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const saved = raw as Record<string, unknown>;
  const { id, fileName, path: file, state, startedAt, reason, url, source } = saved;
  if (typeof id !== 'string' || id === '' || id.length > MAX_ID_LENGTH) {
    return null;
  }
  if (typeof fileName !== 'string' || safeFileName(fileName) !== fileName) {
    return null;
  }
  if (
    typeof file !== 'string' ||
    file.length > MAX_PATH_LENGTH ||
    file.includes('\0') ||
    !path.isAbsolute(file) ||
    path.normalize(file) !== file ||
    path.basename(file) !== fileName ||
    path.dirname(file) !== folder
  ) {
    return null;
  }
  const known = STATES.find((each) => each === state);
  if (!known) {
    return null;
  }
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt) || startedAt < 0) {
    return null;
  }
  // The browser closed, or crashed, while this one ran. Nothing of the transfer is left to go on with.
  const wasRunning = known === 'in-progress' || known === 'paused';
  const entry: Entry = {
    id,
    fileName,
    path: file,
    url: typeof url === 'string' ? listedAddress(url) : '',
    source: typeof source === 'string' ? webAddress(source) : '',
    // A time in the future would keep an entry at the top of the list for good.
    startedAt: Math.min(startedAt, now),
    state: wasRunning ? 'failed' : known,
    receivedBytes: bytes(saved['receivedBytes']),
    totalBytes: bytes(saved['totalBytes']),
    bytesPerSecond: 0,
  };
  if (wasRunning) {
    entry.reason = 'closed';
  } else if (known === 'failed') {
    entry.reason = Object.hasOwn(REASONS, String(reason)) ? (reason as Reason) : 'unfinished';
  }
  return entry;
}

/**
 * The list saved last time, newest first. Anything that is not a list of downloads is ignored. The downloads
 * folder is asked for only when there is something to read: asking makes the folder when it is not there.
 */
function readSaved(value: unknown, now: number, folder: () => string): readonly Entry[] {
  if (!Array.isArray(value) || !value.length) {
    return [];
  }
  const asked = folder();
  if (!path.isAbsolute(asked)) {
    return [];
  }
  // As `path.join` writes it: no `.` or `..` in it, and no separator at its end.
  const inFolder = path.resolve(asked);
  const seen = new Set<string>();
  const entries: Entry[] = [];
  for (const raw of value as readonly unknown[]) {
    const entry = readEntry(raw, now, inFolder);
    if (entry && !seen.has(entry.id)) {
      seen.add(entry.id);
      entries.push(entry);
    }
  }
  // The sort is stable: downloads started in the same millisecond keep the order they were saved in.
  return capped(entries.sort((one, other) => other.startedAt - one.startedAt));
}

export function createDownloads(deps: DownloadsDeps): ProfileDownloads {
  const now = deps.now ?? Date.now;
  const timers = deps.timers ?? GLOBAL_TIMERS;
  const newId = deps.newId ?? defaultId;

  /** Newest first. */
  let entries: readonly Entry[] = readSaved(deps.file?.read(), now(), deps.folder);
  /** Downloads that were started again and then cancelled before Electron announced them. */
  let dropped: readonly { readonly url: string; readonly until: number }[] = [];
  const watched = new Set<DownloadSessionLike>();
  let lastSession: DownloadSessionLike | undefined;

  const store = createStore<DownloadsState>({ items: entries.map(viewOf) });
  const publish = createThrottle(
    () => store.set({ items: entries.map(viewOf) }),
    PROGRESS_INTERVAL_MS,
    timers,
  );

  const find = (id: string): Entry | undefined => entries.find((entry) => entry.id === id);
  const nameOf = (entry: Entry): string => quoted(entry.fileName);

  /** A state changed: the window UI hears at once, and the list is kept for the next run. */
  function commit(): void {
    entries = capped(entries);
    publish();
    publish.flush();
    deps.file?.write(entries.map(savedOf));
  }

  function settle(entry: Entry, state: DownloadState['state'], reason?: Reason): void {
    entry.state = state;
    entry.reason = reason;
    entry.bytesPerSecond = 0;
    entry.item = undefined;
    entry.view = undefined;
  }

  /**
   * Ends whatever still runs for an entry. The item is let go first, so what it says while it stops is ignored.
   * Chromium deletes the part of the file that had arrived.
   */
  function stop(entry: Entry): void {
    const { item, waiting } = entry;
    entry.item = undefined;
    entry.waiting = undefined;
    if (waiting) {
      timers.clearTimeout(waiting.timer);
      dropped = [...dropped, { url: waiting.url, until: timers.now() + RETRY_WAIT_MS }];
    }
    try {
      item?.cancel();
    } catch {
      // An item that Electron has destroyed throws. Then nothing is left to cancel, and the entry must
      // still be able to leave the list.
    }
  }

  function freeIn(folder: string): number | undefined {
    try {
      return deps.freeBytes?.(folder);
    } catch {
      return undefined;
    }
  }

  /**
   * Why a download stopped, as far as it can be told: Electron passes on no reason. `canContinue` is Chromium's
   * word that the transfer could go on, which is what it says after a lost connection.
   */
  function reasonFor(entry: Entry, canContinue: boolean): Reason {
    const free = freeIn(path.dirname(entry.path));
    const missing = Math.max(entry.totalBytes - entry.receivedBytes, 0);
    if (free !== undefined && free < Math.max(missing, LOW_DISK_BYTES)) {
      return 'space';
    }
    if (entry.receivedBytes === 0) {
      return 'start';
    }
    return canContinue ? 'connection' : 'unfinished';
  }

  /** Asks for the system's mark on a finished file. What comes back never rejects. */
  function marked(file: string): Promise<unknown> | undefined {
    try {
      return deps.mark?.(file).catch(() => undefined);
    } catch {
      return undefined;
    }
  }

  function measure(entry: Entry, item: DownloadItemLike): void {
    const received = bytes(item.getReceivedBytes());
    const total = bytes(item.getTotalBytes());
    entry.receivedBytes = received;
    // Without a length from the server the item reports 0, and at the very end the size of what arrived.
    // Only a total that is ahead of what has arrived is one the server gave.
    if (total > received) {
      entry.totalBytes = total;
    }
    entry.view = undefined;
  }

  function progressed(entry: Entry, item: DownloadItemLike): void {
    const state = item.isPaused() ? 'paused' : 'in-progress';
    const changed = state !== entry.state;
    measure(entry, item);
    entry.state = state;
    entry.bytesPerSecond = state === 'paused' ? 0 : bytes(item.getCurrentBytesPerSecond());
    if (changed) {
      commit();
    } else {
      publish();
    }
  }

  function failed(entry: Entry, reason: Reason): void {
    settle(entry, 'failed', reason);
    deps.notify({
      message: `Could not download ${nameOf(entry)}`,
      action: SHOW_DOWNLOADS,
      alsoIn: 'downloads',
    });
    commit();
  }

  function follow(entry: Entry, item: DownloadItemLike): void {
    item.on('updated', (_event, state) => {
      if (entry.item !== item) {
        return;
      }
      if (state === 'progressing') {
        progressed(entry, item);
        return;
      }
      measure(entry, item);
      const reason = reasonFor(entry, true);
      // Chromium keeps what arrived, to go on from there. `retry` starts again from the address, so the part
      // is given up: a cut-off file under its final name would pass for the whole one.
      stop(entry);
      failed(entry, reason);
    });
    item.on('done', (_event, state) => {
      if (entry.item !== item) {
        return;
      }
      measure(entry, item);
      if (state === 'completed') {
        settle(entry, 'complete');
        // Asked for before anybody hears that the file is there.
        entry.marking = marked(entry.path);
        deps.notify({
          message: `Downloaded ${nameOf(entry)}`,
          action: SHOW_DOWNLOADS,
          alsoIn: 'downloads',
        });
        commit();
      } else if (state === 'cancelled') {
        // Nobody here asked for this: Chromium cancels what still runs when the browser quits.
        settle(entry, 'failed', 'closed');
        commit();
      } else {
        failed(entry, reasonFor(entry, false));
      }
    });
  }

  /** Where a download goes, or `null` when no place can be given to it. */
  function placeFor(suggested: string): { readonly name: string; readonly path: string } | null {
    const folder = deps.folder();
    if (!path.isAbsolute(folder)) {
      return null;
    }
    // `safeFileName` gives one part of a path. That is checked again here, where the name becomes a path.
    const safe = safeFileName(suggested, FALLBACK_NAME);
    const base = isSegment(safe) ? safe : FALLBACK_NAME;
    // A running download owns its path before its file exists.
    const busy = new Set(entries.filter((entry) => entry.item).map((entry) => folded(entry.path)));
    let name: string;
    try {
      name = uniqueFileName(base, (candidate) => {
        const file = path.join(folder, candidate);
        return busy.has(folded(file)) || deps.exists(file);
      });
    } catch {
      // Every name tried is taken: the folder is saying yes to everything.
      return null;
    }
    return isSegment(name) ? { name, path: path.join(folder, name) } : null;
  }

  /** The entry a new item restarts, `'dropped'` for one nobody waits for any more, or `undefined`. */
  function claim(asked: string): Entry | 'dropped' | undefined {
    // The retry that has waited longest gets the download.
    const entry = entries.findLast(
      (each) => each.waiting !== undefined && sameAddress(each.waiting.url, asked),
    );
    if (entry?.waiting) {
      timers.clearTimeout(entry.waiting.timer);
      entry.waiting = undefined;
      return entry;
    }
    dropped = dropped.filter((each) => each.until >= timers.now());
    const gone = dropped.find((each) => sameAddress(each.url, asked));
    if (gone) {
      dropped = dropped.filter((each) => each !== gone);
      return 'dropped';
    }
    return undefined;
  }

  /** Whether a retry from the list waits for this address. Claims nothing: `claim` does that afterwards. */
  function retryWaitsFor(asked: string): boolean {
    return entries.some(
      (each) => each.waiting !== undefined && sameAddress(each.waiting.url, asked),
    );
  }

  /**
   * Refuses a download that a page under an extension's control started, unless the run is seeded. Asked
   * before anything else: no entry, no place, no file. `true` when it was refused.
   */
  function refusedUnderControl(
    event: { preventDefault(): void },
    item: DownloadItemLike,
    contents: unknown,
  ): boolean {
    if (deps.seeded === true || deps.controlledBy === undefined) {
      return false;
    }
    // The person's own retry from the list comes from no page, and is nobody's to control. Any other download
    // that names no page is asked about all the same: Electron names none, too, when the page that started it
    // went away before the item was made (a held tab that closed at once), and `controlledBy` decides that.
    const fromNoPage = contents === undefined || contents === null;
    if (fromNoPage && retryWaitsFor(item.getURLChain()[0] ?? item.getURL())) {
      return false;
    }
    const holder = deps.controlledBy(contents);
    if (!holder) {
      return false;
    }
    event.preventDefault();
    const name = holderName(holder.name);
    const file = quoted(safeFileName(item.getFilename(), FALLBACK_NAME));
    deps.notify({
      message:
        holder.what === 'tab'
          ? `${name} controls this tab, so ${file} was not downloaded. Take the tab back to download it.`
          : `${name} controls this window, so ${file} was not downloaded.`,
    });
    try {
      deps.refusedIn?.(contents);
    } catch {
      // The download is refused all the same; only the extension's list misses it.
    }
    return true;
  }

  function accept(
    session: DownloadSessionLike,
    event: { preventDefault(): void },
    item: DownloadItemLike,
    contents: unknown,
  ): void {
    if (refusedUnderControl(event, item, contents)) {
      return;
    }
    const asked = item.getURLChain()[0] ?? item.getURL();
    const retried = claim(asked);
    if (retried === 'dropped') {
      event.preventDefault();
      return;
    }
    const place = placeFor(item.getFilename());
    if (!place) {
      event.preventDefault();
      const name = quoted(safeFileName(item.getFilename(), FALLBACK_NAME));
      deps.notify({ message: `Could not save ${name} in the downloads folder` });
      if (retried) {
        settle(retried, 'failed', 'start');
        commit();
      }
      return;
    }
    item.setSavePath(place.path);

    let id = retried?.id ?? newId();
    while (!retried && find(id)) {
      id = newId();
    }
    const entry: Entry = retried ?? {
      id,
      fileName: place.name,
      url: '',
      source: '',
      path: place.path,
      startedAt: now(),
      state: 'in-progress',
      receivedBytes: 0,
      totalBytes: 0,
      bytesPerSecond: 0,
    };
    entry.fileName = place.name;
    entry.path = place.path;
    entry.url = listedAddress(item.getURL());
    entry.source = webAddress(asked);
    entry.state = item.isPaused() ? 'paused' : 'in-progress';
    entry.reason = undefined;
    entry.receivedBytes = bytes(item.getReceivedBytes());
    // The response's headers are in by now: this is the length the server gave, or 0 when it gave none.
    entry.totalBytes = bytes(item.getTotalBytes());
    entry.bytesPerSecond = 0;
    entry.item = item;
    entry.session = session;
    entry.view = undefined;
    follow(entry, item);
    if (!retried) {
      entries = [entry, ...entries];
    }
    commit();
  }

  /** A download that was started again never appeared. */
  function giveUp(entry: Entry, waiting: Waiting): void {
    if (entry.waiting === waiting) {
      stop(entry);
      failed(entry, 'start');
    }
  }

  /** `true` when the file of a finished download is still there. Otherwise the entry says that it is gone. */
  function present(entry: Entry): boolean {
    if (deps.exists(entry.path)) {
      return true;
    }
    settle(entry, 'failed', 'missing');
    commit();
    return false;
  }

  /** Hands the file to the system's app for it, and says so when the system could not open it. */
  function launch(entry: Entry): void {
    const tell = (): void => deps.notify({ message: `Could not open ${nameOf(entry)}` });
    const open = (): Promise<string> => deps.openPath(entry.path);
    // The system looks for its mark when it is asked to open the file: the mark goes on first.
    (entry.marking ? entry.marking.then(open) : open()).then((problem) => {
      if (problem) {
        tell();
      }
    }, tell);
  }

  return {
    get: store.get,
    subscribe: store.subscribe,

    watch(session) {
      lastSession = session;
      if (watched.has(session)) {
        return;
      }
      watched.add(session);
      session.on('will-download', (event, item, contents) => {
        try {
          accept(session, event, item, contents);
        } catch (error) {
          // Whatever went wrong, the download must not fall through to Electron's own handling: a save dialog.
          event.preventDefault();
          console.error('Oriel: a download was refused.', error);
        }
      });
    },

    pause(id) {
      const entry = find(id);
      const item = entry?.item;
      if (entry && item && entry.state === 'in-progress') {
        item.pause();
        // Electron tells of the pause at once, which has already brought the entry up to date. This holds if
        // it ever tells later.
        if (entry.item === item) {
          progressed(entry, item);
        }
      }
    },

    resume(id) {
      const entry = find(id);
      const item = entry?.item;
      if (entry && item && entry.state === 'paused') {
        item.resume();
        if (entry.item === item) {
          progressed(entry, item);
        }
      }
    },

    cancel(id) {
      const entry = find(id);
      if (entry && isActive(entry)) {
        stop(entry);
        settle(entry, 'cancelled');
        commit();
      }
    },

    retry(id) {
      const entry = find(id);
      if (!entry || (entry.state !== 'failed' && entry.state !== 'cancelled')) {
        return;
      }
      const session = entry.session ?? lastSession;
      const url = entry.source;
      if (!url || !session) {
        // A file a page made (`blob:`, `data:`) has no address to ask again.
        deps.notify({ message: `Download ${nameOf(entry)} again from its page` });
        return;
      }
      const waiting: Waiting = {
        url,
        timer: timers.setTimeout(() => giveUp(entry, waiting), RETRY_WAIT_MS),
      };
      entry.waiting = waiting;
      entry.session = session;
      entry.state = 'in-progress';
      entry.reason = undefined;
      // A question that is still open was about the file that is gone: its answer opens nothing.
      entry.asking = undefined;
      entry.receivedBytes = 0;
      entry.totalBytes = 0;
      entry.bytesPerSecond = 0;
      entry.startedAt = now();
      entry.view = undefined;
      entries = [entry, ...entries.filter((each) => each !== entry)];
      commit();
      try {
        session.downloadURL(url);
      } catch {
        // Electron would not take the address, so nothing is on its way.
        timers.clearTimeout(waiting.timer);
        entry.waiting = undefined;
        failed(entry, 'start');
      }
    },

    open(id, confirm) {
      const entry = find(id);
      if (entry?.state !== 'complete' || !present(entry)) {
        return;
      }
      if (!isRiskyFileType(entry.fileName)) {
        launch(entry);
        return;
      }
      // One question at a time for a file: a second request while it is open asks nothing more.
      if (entry.asking) {
        return;
      }
      const question = {};
      entry.asking = question;
      const answered = (open: boolean): void => {
        // A download that was started again since is another file, and this answer is not about it.
        if (entry.asking !== question) {
          return;
        }
        entry.asking = undefined;
        // A yes is for the file as the list has it now. The question may have been open for a long time, with
        // another window at work: the entry and the file are looked at again.
        if (open && find(id) === entry && entry.state === 'complete' && present(entry)) {
          launch(entry);
        }
      };
      // A question that could not be put is one that nobody has said yes to.
      new Promise<boolean>((resolve) => {
        resolve(confirm(entry.fileName));
      }).then(answered, () => answered(false));
    },

    show(id) {
      const entry = find(id);
      if (entry?.state === 'complete' && present(entry)) {
        deps.showItemInFolder(entry.path);
      }
    },

    remove(id) {
      const entry = find(id);
      if (entry) {
        stop(entry);
        entries = entries.filter((each) => each !== entry);
        commit();
      }
    },

    clear() {
      const kept = entries.filter(isActive);
      if (kept.length !== entries.length) {
        entries = kept;
        commit();
      }
    },

    forget(since) {
      // A time that is no time clears everything: clearing too much is the safer mistake here.
      const from = Number.isNaN(since) ? 0 : since;
      // A download that is running stays, where the person can see it and stop it.
      const kept = entries.filter((entry) => isActive(entry) || entry.startedAt < from);
      if (kept.length !== entries.length) {
        entries = kept;
        commit();
      }
    },
  };
}
