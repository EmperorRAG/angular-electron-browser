/**
 * The model's file on the disk: where it goes, what is there, and whether it is the file the catalogue pins.
 * Node's `fs` and nothing of Electron's; the rules of the download are in `download-rules.ts`. A language's files
 * for translation are kept the same way (`translation/pack-store.ts`), each in its own folder and record: what is
 * said below of the model's file holds for them.
 *
 *   <userData>/oriel/models/<file>        the file, once it has hashed to the pin
 *   <userData>/oriel/models/<file>.part   the download until then; writes go here and nowhere else
 *   <userData>/oriel/ai.json              what each model's file was when it was last hashed (`ai-document.ts`)
 *
 * Native code reads the file, so it is used only once it has hashed to the pin, and only for as long as it is
 * the file recorded then, unchanged (`Checked`). Anything else under its name is deleted, not trusted.
 *
 * Nothing is written through a link: one put where the part goes would send gigabytes from a server wherever it
 * points (see `fileExists` in `downloads/files.ts`). The part is made anew with `O_EXCL`, opened again with
 * `O_NOFOLLOW`, and a link found in its place or the file's is removed, never followed. That holds for both
 * kinds of link: a part that has a second name somewhere is another file's bytes under this name.
 *
 * Nothing is read, written or deleted in a models folder that is itself a link: what happens to files under
 * these names happens in Oriel's own folder or not at all. The folder is looked at before each use. Node cannot
 * open a file by its place in an open folder, so a folder exchanged in the instant between is not caught.
 */
import { createHash } from 'node:crypto';
import { constants, lstatSync, rmSync, type Stats } from 'node:fs';
import { type FileHandle, lstat, mkdir, open, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { FILE_MODE, FOLDER_MODE } from '../persistence/document-file';
import type { JsonFile } from '../services';
import { asItWas, type Checked, type CheckedRecord, checkedRecord } from './ai-document';
import { isPlainFileName } from './catalogue';
import type { PinnedFile } from './download-rules';

/** `O_NOFOLLOW` where the system has it. Windows has none; there the `lstat` before each open has to do. */
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;
/** How much of a file is hashed at a time. */
const READ_BYTES = 4 * 1024 * 1024;
/** What is on the disk of a model, found without hashing anything. */
export type Found =
  | { readonly kind: 'none' }
  /** Part of the file, `bytes` long. */
  | { readonly kind: 'part'; readonly bytes: number }
  /** A file at the pinned size. `checked`: it is the file that hashed to the pin, unchanged since. */
  | { readonly kind: 'whole'; readonly checked: boolean };

/** The part, open for writing. One at a time: whoever opens it closes it before anybody opens it again. */
export interface PartFile {
  /** How many bytes are in it. */
  readonly bytes: number;
  /** Writes `chunk` after them. */
  append(chunk: Uint8Array): Promise<void>;
  /** Drops every byte of it. */
  empty(): Promise<void>;
  /** Waits until what was written is on the disk, power cut or not. */
  sync(): Promise<void>;
  close(): Promise<void>;
}

export interface ModelFiles {
  /** The folder the files are in. */
  readonly folder: string;
  /** Where the checked file is. Use it only while `unchanged()` says so. */
  readonly file: string;
  /**
   * What is there now: a few `lstat`s, nothing hashed. A file under the model's name that cannot be it (a link,
   * or a file of another size) is deleted on the way, and so is a part that is a link or is too long. In a
   * models folder that is a link there is nothing, and nothing is deleted.
   */
  look(): Found;
  /** How many bytes the part holds: 0 when there is none, or none that can be used. */
  partBytes(): number;
  /** Whether the file is still the one that hashed to the pin: as it was recorded then. */
  unchanged(): boolean;
  /** Opens the part to write to, made when there is none. Makes the folder. Rejects with the system's error. */
  openPart(): Promise<PartFile>;
  /**
   * Hashes the whole part. When it is the pinned file it takes the file's place and is recorded: `true`. When it
   * is not it is deleted: `false`. Rejects when `signal` aborts, leaving the part as it was.
   */
  finish(signal: AbortSignal): Promise<boolean>;
  /** Hashes the file in place: `true` and recorded when it is the pinned one, `false` and deleted otherwise. */
  check(signal: AbortSignal): Promise<boolean>;
  removePart(): Promise<void>;
  /**
   * Deletes the file, the part and the record. Resolves `false` when something could not be deleted. In a
   * models folder that is a link only the record goes.
   */
  removeAll(): Promise<boolean>;
  /**
   * Deletes the file and the part at once, and says nothing of how it went: what a browser that is quitting
   * can still do for a file it was asked to remove. The record is left: the next run goes by what is on the
   * disk.
   */
  removeNow(): void;
}

export interface ModelFilesDeps {
  /** The folder models are kept in, as an absolute path: `<userData>/oriel/models`. */
  readonly folder: string;
  /** The file: a catalogue's model, or any other pinned file. Its address is not needed here. */
  readonly model: Omit<PinnedFile, 'url'>;
  /**
   * Where what was hashed is recorded: the document `ai`, which keeps it by `model.id`, or the record of this one
   * file in a document of another kind (`translation/translation-document.ts`).
   */
  readonly record: JsonFile | CheckedRecord;
  /**
   * Whether a name is one this file may have: one part of a path and nothing more, of the kind kept in `folder`.
   * Without it, a model's: `isPlainFileName`, which takes a `.gguf` name alone.
   */
  readonly isFileName?: (name: string) => boolean;
}

/** The record a file's deps name: the one given, or the model's in the document `ai`. */
const recordOf = (deps: ModelFilesDeps): CheckedRecord =>
  'holds' in deps.record ? deps.record : checkedRecord(deps.record, deps.model);

function codeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
}

/** What is at `file`, without following a link, or `undefined` when nothing is (or the disk will not say). */
export function entryAt(file: string): Stats | undefined {
  try {
    return lstatSync(file, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

/** Deletes a file or a link. A folder is left alone: Oriel never made one under these names. */
export function removeQuietly(file: string): void {
  try {
    rmSync(file, { force: true });
  } catch {
    // It stays, and is looked at again next time.
  }
}

/**
 * Hashes an open file when it is a file of `size` bytes, or `null` when it is not, or stops being one while it
 * is read. What it returns is what the file was from the first byte read to the last. Rejects when `signal`
 * aborts, and when the disk fails. The handle stays open: it is its opener's to close.
 */
export async function hashOpen(
  handle: FileHandle,
  size: number,
  signal: AbortSignal,
): Promise<Checked | null> {
  const before = await handle.stat();
  if (!before.isFile() || before.size !== size) {
    return null;
  }
  const hash = createHash('sha256');
  const buffer = new Uint8Array(Math.max(Math.min(READ_BYTES, size), 1));
  for (let position = 0; position < size;) {
    signal.throwIfAborted();
    const { bytesRead } = await handle.read(
      buffer,
      0,
      Math.min(buffer.length, size - position),
      position,
    );
    if (bytesRead <= 0) {
      return null;
    }
    hash.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
  }
  signal.throwIfAborted();
  // Changed while it was read: what was hashed is not what is there.
  const checked: Checked = {
    size,
    mtimeMs: before.mtimeMs,
    ctimeMs: before.ctimeMs,
    ino: before.ino,
    sha256: hash.digest('hex'),
  };
  return asItWas(checked, await handle.stat()) ? checked : null;
}

/**
 * Hashes `file` when it is a file of `size` bytes, or `null` when it is not, or stops being one while it is read.
 * Rejects when `signal` aborts, and when the disk fails.
 */
export async function hashFile(
  file: string,
  size: number,
  signal: AbortSignal,
): Promise<Checked | null> {
  signal.throwIfAborted();
  let handle: FileHandle;
  try {
    handle = await open(file, constants.O_RDONLY | NO_FOLLOW);
  } catch (error) {
    // Nothing there, or a link.
    if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ELOOP') {
      return null;
    }
    throw error;
  }
  try {
    return await hashOpen(handle, size, signal);
  } finally {
    await handle.close();
  }
}

function partFile(handle: FileHandle, start: number): PartFile {
  let bytes = start;
  return {
    get bytes() {
      return bytes;
    },
    async append(chunk) {
      for (let offset = 0; offset < chunk.length;) {
        const { bytesWritten } = await handle.write(chunk, offset, chunk.length - offset, bytes);
        if (bytesWritten <= 0) {
          throw Object.assign(new Error('Nothing was written.'), { code: 'EIO' });
        }
        offset += bytesWritten;
        bytes += bytesWritten;
      }
    },
    async empty() {
      await handle.truncate(0);
      bytes = 0;
    },
    sync: () => handle.sync(),
    close: () => handle.close(),
  };
}

/**
 * The files of one model in `deps.folder`. Throws when the folder is not an absolute path or the catalogue's
 * name for the file is not a plain file name (`deps.isFileName`): either would put the file somewhere else.
 */
export function createModelFiles(deps: ModelFilesDeps): ModelFiles {
  const { model } = deps;
  const isFileName = deps.isFileName ?? isPlainFileName;
  if (!path.isAbsolute(deps.folder) || !isFileName(model.file)) {
    throw new Error('The model has no place on the disk.');
  }
  const folder = path.resolve(deps.folder);
  const file = path.join(folder, model.file);
  // The name may only ever be one part, whatever the rule says.
  if (path.dirname(file) !== folder) {
    throw new Error('The model has no place on the disk.');
  }
  const part = `${file}.part`;
  const record = recordOf(deps);
  const { keep, forget } = record;
  const asRecorded = (stats: Stats): boolean => record.holds(stats);
  /** Whether the models folder is a folder of its own. In a link to one, the names below are somebody else's. */
  const ownFolder = (): boolean => entryAt(folder)?.isDirectory() === true;

  function partBytes(): number {
    const found = ownFolder() ? entryAt(part) : undefined;
    if (!found) {
      return 0;
    }
    if (found.isFile() && found.nlink <= 1 && found.size <= model.sizeBytes) {
      return found.size;
    }
    // A link of either kind, or more bytes than the file has: nothing to go on from. Only the name goes.
    if (found.isFile() || found.isSymbolicLink()) {
      removeQuietly(part);
    }
    return 0;
  }

  async function check(signal: AbortSignal): Promise<boolean> {
    if (!ownFolder()) {
      return false;
    }
    const hashed = await hashFile(file, model.sizeBytes, signal);
    if (hashed?.sha256 !== model.sha256) {
      await rm(file, { force: true });
      forget();
      return false;
    }
    keep(hashed);
    return true;
  }

  return {
    folder,
    file,

    look() {
      if (!ownFolder()) {
        return { kind: 'none' };
      }
      const found = entryAt(file);
      if (found?.isFile() && found.size === model.sizeBytes) {
        return { kind: 'whole', checked: asRecorded(found) };
      }
      if (found?.isFile() || found?.isSymbolicLink()) {
        removeQuietly(file);
        forget();
      }
      const bytes = partBytes();
      return bytes > 0 ? { kind: 'part', bytes } : { kind: 'none' };
    },

    partBytes,

    unchanged() {
      const found = ownFolder() ? entryAt(file) : undefined;
      return (
        found !== undefined && found.isFile() && found.size === model.sizeBytes && asRecorded(found)
      );
    },

    async openPart() {
      await mkdir(folder, { recursive: true, mode: FOLDER_MODE });
      // The folder itself may not be a link either: the part would land wherever it points.
      if (!(await lstat(folder)).isDirectory()) {
        throw Object.assign(new Error('The models folder is not a folder.'), { code: 'ENOTDIR' });
      }
      const found = await lstat(part).catch(() => undefined);
      let handle: FileHandle;
      if (found?.isFile() && found.nlink <= 1) {
        handle = await open(part, constants.O_WRONLY | NO_FOLLOW);
      } else {
        // A link of either kind, or no file: the name goes, and what it named is left as it is.
        if (found) {
          await rm(part, { force: true });
        }
        handle = await open(
          part,
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW,
          FILE_MODE,
        );
      }
      try {
        const stats = await handle.stat();
        if (!stats.isFile()) {
          throw Object.assign(new Error('The part is not a file.'), { code: 'EISDIR' });
        }
        // Given a second name between the look and the open: these are another file's bytes.
        if (stats.nlink > 1) {
          throw Object.assign(new Error('The part has another name.'), { code: 'EMLINK' });
        }
        if (stats.size > model.sizeBytes) {
          await handle.truncate(0);
          return partFile(handle, 0);
        }
        return partFile(handle, stats.size);
      } catch (error) {
        await handle.close().catch(() => undefined);
        throw error;
      }
    },

    async finish(signal) {
      if (!ownFolder()) {
        return false;
      }
      const hashed = await hashFile(part, model.sizeBytes, signal);
      if (hashed?.sha256 !== model.sha256) {
        await rm(part, { force: true });
        return false;
      }
      await rename(part, file);
      // A new name is a change to the file, so its change time is read where it now is. What else is the same
      // says that this is the file that was hashed; anything other in its place is hashed for itself.
      const placed = entryAt(file);
      if (placed?.isFile() && asItWas({ ...hashed, ctimeMs: placed.ctimeMs }, placed)) {
        keep({ ...hashed, ctimeMs: placed.ctimeMs });
        return true;
      }
      return check(signal);
    },

    check,

    async removePart() {
      if (ownFolder()) {
        await rm(part, { force: true });
      }
    },

    async removeAll() {
      if (!ownFolder()) {
        forget();
        return true;
      }
      let removed = true;
      try {
        await rm(file, { force: true });
        forget();
      } catch {
        // Still there, and still the file that was checked: its record stays with it.
        removed = false;
      }
      try {
        await rm(part, { force: true });
      } catch {
        removed = false;
      }
      return removed;
    },

    removeNow() {
      if (ownFolder()) {
        removeQuietly(file);
        removeQuietly(part);
      }
    },
  };
}
