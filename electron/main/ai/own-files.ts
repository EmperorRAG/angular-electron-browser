/**
 * A model file that a person adds, on the disk: the look into the file they picked, Oriel's copy of it, and
 * the check of that copy. Node's `fs` and nothing of Electron's. What a header must say is `gguf-rules.ts`;
 * what an added file is called, and what is kept of it, `own-models.ts`.
 *
 *   <userData>/oriel/models/own-xxxxxxxx.gguf        Oriel's copy, once it was checked
 *   <userData>/oriel/models/own-xxxxxxxx.gguf.part   the copy until then
 *   <userData>/oriel/ai.json                         the files that were added, and what each copy was when
 *                                                    it was hashed (`ai-document.ts`)
 *
 * The person's file is read and nothing else: never written, renamed or deleted. It is theirs, wherever it
 * lies, and it may be reached through a link, which is how some tools keep the models they fetch.
 *
 * The copy is the file that counts. What the person was asked about was read in their own file, which they, or
 * anything else, can change while the question is open and while the copy is made. So the copy is looked at
 * again through one open handle: its header must say what the question said, and the hash is taken of the very
 * bytes that header was read from. Only then is it given its name and listed, with that hash for its pin. From
 * then on it is held to its pin as a fetched file is (`model-files.ts`), and a copy that is hashed again is
 * judged again first, in the same way: a document that lists a copy and its pin says nothing of who wrote them.
 *
 * As everywhere in the models folder: nothing is read, written or deleted in a models folder that is itself a
 * link, the copy is made under a name that was not there and checked without following a link, and a file
 * under one of these names that is not what it should be is deleted, not trusted. One thing cannot be held to
 * that: on macOS the clone is made by the system's `cp`, which follows a link at its target. Whatever is under
 * the part's name is removed right before, so a link would have to be put there in that instant, in a folder
 * only the person's own programs can write to.
 */
import { execFile } from 'node:child_process';
import { constants, readdirSync } from 'node:fs';
import { copyFile, type FileHandle, lstat, mkdir, open, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { AiAddRefusal, AiDownloadFailure } from '@oriel/contract';
import { FILE_MODE, FOLDER_MODE } from '../persistence/document-file';
import type { JsonFile } from '../services';
import { addedRecords, asItWas, type Checked, checkedRecord } from './ai-document';
import type { AddedModel } from './catalogue';
import { diskFailure, enoughSpace } from './download-rules';
import { GGUF_LIMITS } from './gguf-header';
import {
  type HeaderRefusal,
  judgeModelFile,
  type ModelFileFacts,
  type ModelFileVerdict,
} from './gguf-rules';
import { entryAt, hashOpen, removeQuietly } from './model-files';
import { ownerOfFile, ownFileName, ownPartName } from './own-models';

/** `O_NOFOLLOW` where the system has it. Windows has none; there the name was made anew right before. */
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;
/**
 * Opens without waiting for whoever writes to a pipe: a pipe under a file's name is then found to be no file,
 * where it would be waited for without end. It changes nothing for a file. Windows has none, and no such pipes.
 */
const NON_BLOCK = constants.O_NONBLOCK ?? 0;
/** How much of a file is copied at a time. */
const COPY_BYTES = 4 * 1024 * 1024;
/**
 * How much of a file is read to judge it, at first. The longest header seen in a model is 16 MB, so this is
 * most often all that is read; a file that needs more is read once more, as far as a header may be long.
 */
const FIRST_HEAD_BYTES = 16 * 1024 * 1024;
/** macOS's own tool for copying files. It is part of the system, and is named by its full path. */
const CP = '/bin/cp';

/** What the file a person picked is, by its header. */
export type HeadRead =
  | { readonly kind: 'model'; readonly facts: ModelFileFacts; readonly sizeBytes: number }
  | {
      readonly kind: 'refused';
      readonly reason: Extract<AiAddRefusal, 'unreadable'> | HeaderRefusal;
    };

/** How adding a file ended. */
export type AddEnd =
  /** Oriel's copy is in its place, checked, and the model is listed. */
  | { readonly kind: 'done' }
  /** The signal aborted. Nothing is left of the copy. */
  | { readonly kind: 'stopped' }
  /**
   * `space`: the disk has no room for the copy. `disk`: the file could not be read, or the copy not written.
   * `mismatch`: the copy is not what was looked at when the person was asked. Nothing is left of the copy.
   */
  | {
      readonly kind: 'failed';
      readonly reason: Extract<AiDownloadFailure, 'space' | 'disk' | 'mismatch'>;
    };

/** What `add` says while it works. */
export interface AddProgress {
  /** How many bytes Oriel's copy holds. Not said of a clone, which is there at once. */
  copied(bytes: number): void;
  /** The copy is whole, and is being looked at. */
  checking(): void;
}

/**
 * Makes `target` a clone of `source`: a second file that shares the first one's blocks until one of them is
 * written to, so that nothing is copied. Rejects where the disk cannot, and when `signal` aborts; whatever it
 * left under `target` is the caller's to remove.
 */
export type Clone = (source: string, target: string, signal: AbortSignal) => Promise<void>;

/** What is there of a copy the document lists, found without hashing anything. */
export type OwnFound =
  | { readonly kind: 'none' }
  /** A file of the listed size. `checked`: it is the file that hashed to the model's pin, unchanged since. */
  | { readonly kind: 'whole'; readonly checked: boolean };

export interface OwnFiles {
  /** Where the checked copy is. Use it only while `unchanged()` says so. */
  readonly file: string;
  /**
   * What is there of a copy the document lists: one `lstat`, nothing hashed. A file under the copy's name that
   * cannot be it (a link, or a file of another size) is deleted on the way. Nothing is there of a model the
   * document does not list, or in a models folder that is a link.
   */
  look(): OwnFound;
  /** Whether the copy is still the one that hashed to the model's pin: as it was recorded then. */
  unchanged(): boolean;
  /**
   * Copies the person's file at `source` into Oriel's folder, checks the copy and lists the model. `facts` are
   * what was read in that file when the person was asked: the copy must be as long as the model says, and its
   * header must say the same. Never rejects.
   */
  add(
    source: string,
    facts: ModelFileFacts,
    signal: AbortSignal,
    progress: AddProgress,
  ): Promise<AddEnd>;
  /**
   * Judges the copy's header again and hashes the copy in place, through one handle: `true` and recorded when
   * its header is a model of the listed way of writing turns and length of conversation, and it hashes to the
   * model's pin; `false` and deleted otherwise. The model stays listed either way. Rejects when `signal`
   * aborts, and when the disk fails.
   */
  check(signal: AbortSignal): Promise<boolean>;
  /**
   * Takes the model off the document's list, and leaves its copy: that is then no model's file, and goes when
   * Oriel next starts (`sweepOwnFiles`) unless `removeAll` deletes it first.
   */
  forget(): void;
  /**
   * Takes the model off the document's list and deletes its copy, whole or not. Resolves `false` when
   * something could not be deleted: it is then no model's file, and goes when Oriel next starts
   * (`sweepOwnFiles`). In a models folder that is a link only the document changes.
   */
  removeAll(): Promise<boolean>;
}

export interface OwnFilesDeps {
  /** The folder models are kept in, as an absolute path: `<userData>/oriel/models`. */
  readonly folder: string;
  readonly model: AddedModel;
  /** The document `ai`, where the added files are listed and what was hashed is recorded. */
  readonly record: JsonFile;
  /** How much memory the computer has, in bytes: a file's header is judged by it. */
  readonly memoryBytes: number;
  /** The space free in a folder, or `undefined` when the disk will not say. */
  readonly freeBytes?: (folder: string) => number | undefined;
  /** How this system makes a clone of a file (`cloneFor`). Without it every file is copied byte by byte. */
  readonly clone?: Clone;
}

function codeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
}

const failed = (reason: Extract<AiDownloadFailure, 'space' | 'disk' | 'mismatch'>): AddEnd => ({
  kind: 'failed',
  reason,
});

/** `length` bytes from the start of an open file, or `null` when the file ends before them. */
async function firstBytes(handle: FileHandle, length: number): Promise<Uint8Array | null> {
  const bytes = new Uint8Array(length);
  for (let position = 0; position < length;) {
    const { bytesRead } = await handle.read(bytes, position, length - position, position);
    if (bytesRead <= 0) {
      return null;
    }
    position += bytesRead;
  }
  return bytes;
}

/**
 * What an open file of `size` bytes is, by its header, or `null` when the file ends before the bytes it was
 * said to have. As much is read as it takes: most headers are in the first read, and one that is not gets a
 * second read, as far as a header may be long. A header that does not end there is no model's.
 */
async function judgeOpen(
  handle: FileHandle,
  size: number,
  memoryBytes: number,
): Promise<Exclude<ModelFileVerdict, { kind: 'more' }> | null> {
  for (const most of [FIRST_HEAD_BYTES, GGUF_LIMITS.headerBytes]) {
    const length = Math.min(size, most);
    const bytes = await firstBytes(handle, length);
    if (!bytes) {
      return null;
    }
    const verdict = judgeModelFile(bytes, size, memoryBytes);
    if (verdict.kind !== 'more') {
      return verdict;
    }
    if (length === size) {
      break;
    }
  }
  return { kind: 'refused', reason: 'not-a-model' };
}

/**
 * Looks into the file a person picked: whether it is a model Oriel runs, and what Oriel will go by when it
 * does (`gguf-rules.ts`). Only its header is read, by Oriel's own rules: no native code sees the file here.
 * `source` is an absolute path, as the system's file dialog gives one. Never rejects: a file that cannot be
 * read is `unreadable`, and nothing of the disk's error goes anywhere.
 */
export async function readModelHead(source: string, memoryBytes: number): Promise<HeadRead> {
  const unreadable: HeadRead = { kind: 'refused', reason: 'unreadable' };
  if (!path.isAbsolute(source)) {
    return unreadable;
  }
  let handle: FileHandle;
  try {
    // A folder, a pipe or a device under the name is not opened at all.
    if (!(await stat(source)).isFile()) {
      return unreadable;
    }
    handle = await open(source, constants.O_RDONLY | NON_BLOCK);
  } catch {
    return unreadable;
  }
  try {
    // What was opened is what is judged, whatever the name stands for by now.
    const found = await handle.stat();
    if (!found.isFile()) {
      return unreadable;
    }
    const verdict = await judgeOpen(handle, found.size, memoryBytes);
    if (!verdict) {
      return unreadable;
    }
    return verdict.kind === 'model'
      ? { kind: 'model', facts: verdict.facts, sizeBytes: found.size }
      : verdict;
  } catch {
    return unreadable;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/**
 * How this system makes a clone of a file, or `undefined` where Oriel knows no way.
 * - macOS: the system's `cp -c`. Node's own `copyFile` never clones there, whatever it is asked. `cp` copies
 *   in full, and silently, where the disk cannot clone, so it is used only between two places on one disk
 *   (`add`), where the disk of a Mac can.
 * - Linux: `copyFile` told to clone or fail. It fails at once on a disk that cannot.
 */
export function cloneFor(platform: NodeJS.Platform): Clone | undefined {
  switch (platform) {
    case 'darwin':
      return (source, target, signal) =>
        new Promise<void>((resolve, reject) => {
          // No shell is involved, and `--` ends the options: each path is one argument, whatever its name
          // is. The tool gets no environment, and what it prints is dropped, since it names the person's file.
          execFile(CP, ['-c', '--', source, target], { signal, env: {} }, (error) => {
            if (error) {
              reject(Object.assign(new Error('The file was not cloned.'), { code: 'ENOTSUP' }));
            } else {
              resolve();
            }
          });
        });
    case 'linux':
      return (source, target) =>
        copyFile(source, target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE_FORCE);
    default:
      return undefined;
  }
}

const sameFacts = (a: ModelFileFacts, b: ModelFileFacts): boolean =>
  a.architecture === b.architecture && a.format === b.format && a.contextTokens === b.contextTokens;

/**
 * The copy of one added model in `deps.folder`. Throws when the folder is not an absolute path or the model's
 * id is not an added file's: either would put the copy somewhere else, or under a name that is another's.
 */
export function createOwnFiles(deps: OwnFilesDeps): OwnFiles {
  const { model } = deps;
  if (!path.isAbsolute(deps.folder) || ownerOfFile(ownFileName(model.id)) !== model.id) {
    throw new Error('The model has no place on the disk.');
  }
  const folder = path.resolve(deps.folder);
  const file = path.join(folder, ownFileName(model.id));
  const part = path.join(folder, ownPartName(model.id));
  const size = model.sizeBytes;
  const records = addedRecords(deps.record);
  /** Whether the models folder is a folder of its own. In a link to one, the names below are somebody else's. */
  const ownFolder = (): boolean => entryAt(folder)?.isDirectory() === true;
  /** The model as the document lists it, with its pin. */
  const listed = (): { readonly id: string; readonly sha256: string } | undefined =>
    records.list().find((each) => each.id === model.id);

  /** The copy as the model has it: a plain file of the model's size. */
  function whole(): ReturnType<typeof entryAt> {
    const found = ownFolder() ? entryAt(file) : undefined;
    return found?.isFile() && found.size === size ? found : undefined;
  }

  function unchanged(): boolean {
    const pin = listed();
    const found = whole();
    return pin !== undefined && found !== undefined && checkedRecord(deps.record, pin).holds(found);
  }

  /**
   * Makes the part a clone of the person's file, where this system can and both are on one disk. `false`:
   * nothing is under the part's name, and the file is to be copied byte by byte.
   */
  async function cloned(source: string, signal: AbortSignal): Promise<boolean> {
    if (!deps.clone) {
      return false;
    }
    try {
      const [from, to] = await Promise.all([stat(source), stat(folder)]);
      if (!from.isFile() || from.size !== size || from.dev !== to.dev) {
        return false;
      }
      await deps.clone(source, part, signal);
      return true;
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      // The disk cannot, or would not. Whatever the try left goes, and the file is copied instead.
      await rm(part, { force: true });
      return false;
    }
  }

  /** Copies the person's file into the part, byte by byte. Resolves with why it could not, or with nothing. */
  async function copied(
    source: string,
    signal: AbortSignal,
    progress: AddProgress,
  ): Promise<AddEnd | undefined> {
    if (!enoughSpace(deps.freeBytes?.(folder), size)) {
      return failed('space');
    }
    const from = await open(source, constants.O_RDONLY | NON_BLOCK);
    try {
      const found = await from.stat();
      // Not the file that was looked at when the person was asked: that one was `size` bytes long.
      if (!found.isFile() || found.size !== size) {
        return failed('mismatch');
      }
      const to = await open(
        part,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW,
        FILE_MODE,
      );
      try {
        const buffer = new Uint8Array(Math.max(Math.min(COPY_BYTES, size), 1));
        for (let position = 0; position < size;) {
          signal.throwIfAborted();
          const { bytesRead } = await from.read(
            buffer,
            0,
            Math.min(buffer.length, size - position),
            position,
          );
          if (bytesRead <= 0) {
            return failed('mismatch');
          }
          for (let offset = 0; offset < bytesRead;) {
            const { bytesWritten } = await to.write(
              buffer,
              offset,
              bytesRead - offset,
              position + offset,
            );
            if (bytesWritten <= 0) {
              throw Object.assign(new Error('Nothing was written.'), { code: 'EIO' });
            }
            offset += bytesWritten;
          }
          position += bytesRead;
          progress.copied(position);
        }
        signal.throwIfAborted();
        await to.sync();
      } finally {
        await to.close();
      }
    } finally {
      await from.close();
    }
    return undefined;
  }

  /**
   * Looks at a copy, the part or the file, through one handle: a file of its own, as long as the model says,
   * whose header says a model that `fits`. Resolves with what it hashed to, or with `null` when it is not such
   * a file. `synced`: its bytes were put on the disk when they were written.
   */
  async function checkedCopy(
    at: string,
    fits: (found: ModelFileFacts) => boolean,
    synced: boolean,
    signal: AbortSignal,
  ): Promise<Checked | null> {
    let handle: FileHandle;
    try {
      handle = await open(at, constants.O_RDONLY | NO_FOLLOW);
    } catch (error) {
      // Nothing there, or a link.
      if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ELOOP') {
        return null;
      }
      throw error;
    }
    try {
      const found = await handle.stat();
      // A file with a second name somewhere is another file's bytes under this name.
      if (!found.isFile() || found.nlink > 1 || found.size !== size) {
        return null;
      }
      if (!synced) {
        // A clone has its original's rights, and Oriel's copy is for the person who runs the browser alone.
        // A copy that was written here was made with those rights, and put on the disk then.
        await handle.chmod(FILE_MODE);
        await handle.sync();
      }
      // From here on nothing of the file may change: what is judged is what is hashed.
      const first = await handle.stat();
      const verdict = await judgeOpen(handle, size, deps.memoryBytes);
      if (verdict?.kind !== 'model' || !fits(verdict.facts)) {
        return null;
      }
      const hashed = await hashOpen(handle, size, signal);
      return hashed && asItWas(hashed, first) ? hashed : null;
    } finally {
      await handle.close();
    }
  }

  /** `add`, as far as it goes without a failure of the disk. */
  async function added(
    source: string,
    facts: ModelFileFacts,
    signal: AbortSignal,
    progress: AddProgress,
  ): Promise<AddEnd> {
    signal.throwIfAborted();
    await mkdir(folder, { recursive: true, mode: FOLDER_MODE });
    // The folder itself may not be a link: the copy would land wherever it points.
    if (!(await lstat(folder)).isDirectory()) {
      return failed('disk');
    }
    // The names are this model's alone, and it has no file yet: whatever is under them goes, and a link is
    // removed, never followed.
    await rm(part, { force: true });
    await rm(file, { force: true });
    const clone = await cloned(source, signal);
    if (!clone) {
      const end = await copied(source, signal, progress);
      if (end) {
        return end;
      }
    }
    progress.checking();
    // Its header must say what the person was asked about.
    const hashed = await checkedCopy(part, (found) => sameFacts(found, facts), !clone, signal);
    if (!hashed) {
      return failed('mismatch');
    }
    await rename(part, file);
    // A new name is a change to the file, so its change time is read where it now is. Its size, modification
    // time and inode are compared with what was hashed: that tells another file under the name, and no more. A
    // program of the same user could change bytes between the hash and the rename and set the time back. Such
    // a program can rewrite the record as well, which is not sealed.
    const placed = entryAt(file);
    const checked = placed && { ...hashed, ctimeMs: placed.ctimeMs };
    if (!placed?.isFile() || !checked || !asItWas(checked, placed)) {
      return failed('mismatch');
    }
    // Listed with its pin and with what it was when it was hashed, in one step.
    if (!records.keep({ ...model, sha256: hashed.sha256 }, checked)) {
      return failed('disk');
    }
    return { kind: 'done' };
  }

  return {
    file,

    look() {
      const pin = listed();
      if (!ownFolder() || !pin) {
        return { kind: 'none' };
      }
      const found = entryAt(file);
      if (found?.isFile() && found.size === size) {
        return { kind: 'whole', checked: checkedRecord(deps.record, pin).holds(found) };
      }
      if (found?.isFile() || found?.isSymbolicLink()) {
        removeQuietly(file);
        checkedRecord(deps.record, pin).forget();
      }
      return { kind: 'none' };
    },

    unchanged,

    async add(source, facts, signal, progress) {
      let end: AddEnd;
      try {
        end = await added(source, facts, signal, progress);
      } catch (error) {
        end = signal.aborted ? { kind: 'stopped' } : failed(diskFailure(codeOf(error)));
      }
      if (end.kind !== 'done' && ownFolder()) {
        // Nothing is kept of a copy that is not the model's file. What cannot be deleted now is no model's,
        // and goes when Oriel next starts.
        await rm(part, { force: true }).catch(() => undefined);
        await rm(file, { force: true }).catch(() => undefined);
      }
      return end;
    },

    async check(signal) {
      const pin = listed();
      if (!ownFolder() || !pin) {
        return false;
      }
      signal.throwIfAborted();
      const record = checkedRecord(deps.record, pin);
      // Judged as it was when it was added: a copy that the document lists with a pin was not therefore ever
      // read by Oriel. The document holds no architecture, so its way of writing turns and its length of
      // conversation are what the header must say.
      const hashed = await checkedCopy(
        file,
        (found) => found.format === model.format && found.contextTokens === model.contextTokens,
        true,
        signal,
      );
      if (hashed?.sha256 !== pin.sha256) {
        await rm(file, { force: true });
        record.forget();
        return false;
      }
      record.keep(hashed);
      return true;
    },

    forget: () => records.forget(model.id),

    async removeAll() {
      records.forget(model.id);
      if (!ownFolder()) {
        return true;
      }
      let removed = true;
      for (const each of [file, part]) {
        try {
          await rm(each, { force: true });
        } catch {
          removed = false;
        }
      }
      return removed;
    },
  };
}

/**
 * Tidies up after added files, when Oriel starts: deletes every copy in `folder`, whole or not, that belongs
 * to no model of `listed` (the ids the document lists), and every copy that was never finished. Those are
 * what a copy that was stopped by a quit leaves, and what could not be deleted when a model was removed.
 * Only names of added files' copies are touched (`ownerOfFile`), and nothing in a models folder that is a link.
 */
export function sweepOwnFiles(folder: string, listed: readonly string[]): void {
  if (!path.isAbsolute(folder) || entryAt(folder)?.isDirectory() !== true) {
    return;
  }
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return;
  }
  for (const name of names) {
    const owner = ownerOfFile(name);
    if (owner !== null && !(listed.includes(owner) && name === ownFileName(owner))) {
      removeQuietly(path.join(folder, name));
    }
  }
}
