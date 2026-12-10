/**
 * Reads the folder the person picked for "Load from folder…": `manifest.json` and every file it names, each read
 * whole without following a link, held to its limits and hashed, as a stranger's files. Pure: what it reads comes
 * through Node's file system alone.
 *
 * Nothing else in the folder is opened, and the folder is not listed. Nothing is written, renamed or deleted in it.
 * The bytes that are kept are the bytes that were hashed: each file is read once, through one handle, and what
 * `fstat` said of that handle is what is judged, whatever the name stands for by then. Nothing of the path or of
 * the disk's errors goes into the answer, a log or an exception.
 */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { type FileHandle, lstat, open, stat } from 'node:fs/promises';
import path from 'node:path';
import type { CheckedFiles, FolderRead, ManifestJudge, PinnedFile } from './folder-types';
import { type ExtensionManifest, FILE_NAME, MANIFEST_LIMITS } from './manifest';

/** The manifest's own name, in the person's folder and in Oriel's copy. */
export const MANIFEST_FILE = 'manifest.json';

/**
 * `O_NOFOLLOW` where the system has it. Windows has none: there a link is looked for with `lstat` first, and the
 * file the open reached is held to the one `lstat` saw (`sameFile`), so that a link put in between is refused.
 */
export const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;
/**
 * Opens without waiting for whoever writes to a pipe: a pipe under a file's name is then found to be no file,
 * where it would be waited for without end. It changes nothing for a file. Windows has none, and no such pipes.
 */
export const NON_BLOCK = constants.O_NONBLOCK ?? 0;

/** How a file under a flat name was opened: `absent` (nothing there), `bad` (a link, no file, a second name). */
type Opened =
  | { readonly kind: 'open'; readonly handle: FileHandle; readonly size: number }
  | { readonly kind: 'absent' }
  | { readonly kind: 'bad' };

export function codeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
}

/** Which file a look found: its device and its number on it, as `bigint` so that none is rounded. */
export interface FileIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
}

/**
 * Whether what a handle opened is the very file `lstat` saw at its name just before. Where the system has no
 * `O_NOFOLLOW` (Windows), the open follows a link that was put at the name between the look and the open, and
 * only this tells: the handle's file is then the link's target, of another number (libuv takes it from the file
 * index there). Everywhere else it refuses a name that came to stand for another file in between as well.
 */
export function sameFile(looked: FileIdentity, opened: FileIdentity): boolean {
  return looked.dev === opened.dev && looked.ino === opened.ino;
}

/**
 * Opens `file` for reading without following a link at its name, and looks at what was opened: a regular file of
 * one name alone (`nlink` 1), the one `lstat` found at its name (`sameFile`). The handle it answers is the
 * caller's to close.
 */
export async function openFlat(file: string): Promise<Opened> {
  let handle: FileHandle;
  let looked: FileIdentity;
  try {
    const there = await lstat(file, { bigint: true });
    if (there.isSymbolicLink()) {
      return { kind: 'bad' };
    }
    looked = there;
    handle = await open(file, constants.O_RDONLY | NO_FOLLOW | NON_BLOCK);
  } catch (error) {
    // A link at the name is `ELOOP` under `O_NOFOLLOW`, also one that leads nowhere.
    return codeOf(error) === 'ENOENT' ? { kind: 'absent' } : { kind: 'bad' };
  }
  try {
    const found = await handle.stat({ bigint: true });
    if (found.isFile() && found.nlink === 1n && sameFile(looked, found)) {
      return { kind: 'open', handle, size: Number(found.size) };
    }
  } catch {
    // Judged below as no file.
  }
  await handle.close().catch(() => undefined);
  return { kind: 'bad' };
}

/**
 * Exactly `size` bytes of an open file, in one buffer of that size, or `null` when the file ends before them or
 * holds more after them (it changed while it was read).
 */
export async function readExactly(handle: FileHandle, size: number): Promise<Uint8Array | null> {
  const bytes = new Uint8Array(size);
  for (let at = 0; at < size;) {
    const { bytesRead } = await handle.read(bytes, at, size - at, at);
    if (bytesRead <= 0) {
      return null;
    }
    at += bytesRead;
  }
  const { bytesRead } = await handle.read(new Uint8Array(1), 0, 1, size);
  return bytesRead === 0 ? bytes : null;
}

/** Text of UTF-8 bytes, or `null` when they are not UTF-8. A leading byte-order mark is dropped. */
export function utf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** The manifest the bytes of `manifest.json` hold, as `judge` reads it, or `null`. */
export function manifestIn(bytes: Uint8Array, judge: ManifestJudge): ExtensionManifest | null {
  const text = utf8(bytes);
  if (text === null) {
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const read = judge(value);
  return read.ok && namesHold(read.manifest.files) ? read.manifest : null;
}

/**
 * Whether the scripts' names can be path parts: each a flat name of `FILE_NAME`, none twice, no more than the
 * limit. The judge has refused anything else already; these names go into paths, so they are held here as well.
 */
function namesHold(files: unknown): files is readonly string[] {
  return (
    Array.isArray(files) &&
    files.length <= MANIFEST_LIMITS.files &&
    files.every((name) => typeof name === 'string' && FILE_NAME.test(name)) &&
    new Set(files).size === files.length
  );
}

export const sha256Of = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

type Refusal = Extract<FolderRead, { ok: false }>['reason'];
const refused = (reason: Refusal): FolderRead => ({ ok: false, reason });

/**
 * Reads the folder at `folder` (absolute, as the system's dialog gives it): its `manifest.json`, judged by
 * `judge`, and every file that manifest names, each whole, within its limits, and hashed. Never rejects.
 */
export async function readExtensionFolder(
  folder: string,
  judge: ManifestJudge,
): Promise<FolderRead> {
  try {
    return await readFolder(folder, judge);
  } catch {
    return refused('files');
  }
}

async function readFolder(folder: string, judge: ManifestJudge): Promise<FolderRead> {
  if (!path.isAbsolute(folder)) {
    return refused('no-manifest');
  }
  try {
    // The person picked the folder: a link at its own name is theirs to make.
    if (!(await stat(folder)).isDirectory()) {
      return refused('no-manifest');
    }
  } catch {
    return refused('no-manifest');
  }

  const files = new Map<string, Uint8Array>();
  const pins: PinnedFile[] = [];
  let total = 0;

  /** Reads one file of the folder, as the rules for `name` say, or answers why it is refused. */
  const take = async (
    name: string,
    rules: { absent: Refusal; empty: Refusal; most: number },
  ): Promise<Refusal | null> => {
    const opened = await openFlat(path.join(folder, name));
    if (opened.kind !== 'open') {
      return opened.kind === 'absent' ? rules.absent : 'files';
    }
    try {
      const size = opened.size;
      if (size === 0) {
        return rules.empty;
      }
      if (size > rules.most || total + size > MANIFEST_LIMITS.totalBytes) {
        return 'too-large';
      }
      const bytes = await readExactly(opened.handle, size);
      if (bytes === null) {
        return 'files';
      }
      total += size;
      files.set(name, bytes);
      // The hash is of the very bytes that are kept, never of a second read.
      pins.push({ name, size, sha256: sha256Of(bytes) });
      return null;
    } finally {
      await opened.handle.close().catch(() => undefined);
    }
  };

  const manifestRefusal = await take(MANIFEST_FILE, {
    absent: 'no-manifest',
    empty: 'manifest',
    most: MANIFEST_LIMITS.bytes,
  });
  if (manifestRefusal !== null) {
    return refused(manifestRefusal);
  }
  const manifestBytes = files.get(MANIFEST_FILE);
  const manifest = manifestBytes === undefined ? null : manifestIn(manifestBytes, judge);
  if (manifest === null) {
    return refused('manifest');
  }

  for (const name of manifest.files) {
    const refusal = await take(name, {
      absent: 'files',
      empty: 'files',
      most: MANIFEST_LIMITS.fileBytes,
    });
    if (refusal !== null) {
      return refused(refusal);
    }
    const bytes = files.get(name);
    // A script must be text; the text itself is not kept, the bytes are.
    if (bytes === undefined || utf8(bytes) === null) {
      return refused('files');
    }
  }

  const checked: CheckedFiles = { manifest, files, pins };
  return { ok: true, checked };
}
