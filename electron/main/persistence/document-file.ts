/**
 * How one JSON document sits on disk. Nothing else touches these files.
 *
 *   <name>.json          the document
 *   <name>.json.bak      the version before it, kept each time the document is replaced
 *   <name>.json.tmp      a version on its way to disk; whatever is found here was never finished
 *   <name>.json.corrupt  a document that could not be read, set aside for a person to look at
 */
import { readFileSync, renameSync, statSync } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import path from 'node:path';

/** Only the person who runs the browser may look into the folder or at its files. */
export const FOLDER_MODE = 0o700;
export const FILE_MODE = 0o600;

/**
 * Far more than any document the browser writes. A larger file is not parsed: reading it could only stall
 * the start, or fail for want of memory.
 */
export const MAX_DOCUMENT_BYTES = 256 * 1024 * 1024;

/**
 * Some editors put this mark first in a file, and JSON allows none. Named by its number: written out, it could
 * not be seen.
 */
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

export interface DocumentPaths {
  readonly folder: string;
  readonly main: string;
  readonly backup: string;
  readonly temporary: string;
  readonly damaged: string;
}

/** Where the files of the document called `name` are. `name` must already have been checked. */
export function documentPaths(folder: string, name: string): DocumentPaths {
  const main = path.join(folder, `${name}.json`);
  return {
    folder,
    main,
    backup: `${main}.bak`,
    temporary: `${main}.tmp`,
    damaged: `${main}.corrupt`,
  };
}

export interface DocumentRead {
  /** What the document holds, or `undefined` when nothing usable was found. */
  readonly value: unknown;
  /** The document's own file was read. It is then a good version, worth keeping when it is replaced. */
  readonly fromMain: boolean;
}

/** Told what went wrong with a file, in a sentence, and the error behind it when there is one. */
export type Report = (message: string, error?: unknown) => void;

type Found =
  | { readonly state: 'missing' }
  | { readonly state: 'good'; readonly value: unknown }
  | { readonly state: 'damaged'; readonly reason: unknown };

function codeOf(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
}

function readJson(file: string, maxBytes: number): Found {
  let text: string;
  try {
    // Looked at before it is opened: a pipe or a device under the document's name would block a read for ever.
    const stats = statSync(file);
    if (!stats.isFile()) {
      return { state: 'damaged', reason: new Error('It is not a file.') };
    }
    if (stats.size > maxBytes) {
      return { state: 'damaged', reason: new Error(`It is ${stats.size} bytes long.`) };
    }
    text = readFileSync(file, 'utf8');
  } catch (error) {
    return codeOf(error) === 'ENOENT' ? { state: 'missing' } : { state: 'damaged', reason: error };
  }
  try {
    const json = text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text;
    return { state: 'good', value: JSON.parse(json) as unknown };
  } catch (error) {
    return { state: 'damaged', reason: error };
  }
}

/**
 * Reads a document: its own file, or the backup when that file is missing (a write was interrupted between its
 * two renames) or cannot be read. A file that cannot be read is set aside, never deleted, and never stops the
 * browser from starting: the worst outcome is `undefined`.
 */
export function readDocument(
  paths: DocumentPaths,
  report: Report,
  maxBytes: number = MAX_DOCUMENT_BYTES,
): DocumentRead {
  const name = path.basename(paths.main);
  const main = readJson(paths.main, maxBytes);
  if (main.state === 'good') {
    return { value: main.value, fromMain: true };
  }
  let found = `${name} was missing`;
  if (main.state === 'damaged') {
    found = `${name} could not be read`;
    try {
      renameSync(paths.main, paths.damaged);
      found += ` and was set aside as ${path.basename(paths.damaged)}`;
    } catch {
      found += ' and could not be set aside';
    }
  }
  const reason = main.state === 'damaged' ? main.reason : undefined;
  const backup = readJson(paths.backup, maxBytes);
  if (backup.state === 'good') {
    report(`${found}. The version before it is used.`, reason);
    return { value: backup.value, fromMain: false };
  }
  if (main.state === 'damaged') {
    report(
      `${found}. There is no usable version before it, so the browser starts without.`,
      reason,
    );
  }
  return { value: undefined, fromMain: false };
}

/** Makes renames in a folder last through a power cut. Not every system can do it, and none needs it to be right. */
async function syncFolder(folder: string): Promise<void> {
  try {
    const handle = await open(folder, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // Windows cannot open a folder like this; its file system records the rename itself.
  }
}

/**
 * Replaces a document with `text`, such that at every instant a whole version can be read: the text goes to a
 * temporary file in the same folder and is forced to disk; with `keepPrevious` the current file then becomes the
 * backup; then the temporary file takes the document's name. A crash leaves the old file, or the backup, or the
 * new file, and `readDocument` finds whichever it is.
 *
 * `keepPrevious` must be `false` unless the current file is known to be good: a file that was never read, or
 * could not be, must not push a good backup out.
 */
export async function writeDocument(
  paths: DocumentPaths,
  text: string,
  keepPrevious: boolean,
): Promise<void> {
  await mkdir(paths.folder, { recursive: true, mode: FOLDER_MODE });
  // Whatever an interrupted write left behind was never finished. Creating the file anew, and only if nothing is
  // there, also refuses to write through a link put in its place.
  await rm(paths.temporary, { recursive: true, force: true });
  try {
    const file = await open(paths.temporary, 'wx', FILE_MODE);
    try {
      await file.writeFile(text, 'utf8');
      await file.sync();
    } finally {
      await file.close();
    }
    if (keepPrevious) {
      // Until the next rename the document is readable as its backup. If this fails the next rename still swaps
      // the old file for the new one in a single step, only without a backup.
      await rename(paths.main, paths.backup).catch(() => undefined);
    }
    await rename(paths.temporary, paths.main);
  } catch (error) {
    // A write that failed leaves no copy of the text lying about.
    await rm(paths.temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  await syncFolder(paths.folder);
}

/** Deletes a document. The backup goes first: were this interrupted, an older version must not come back. */
export async function removeDocument(paths: DocumentPaths): Promise<void> {
  for (const file of [paths.temporary, paths.backup, paths.main]) {
    await rm(file, { recursive: true, force: true });
  }
  await syncFolder(paths.folder);
}
