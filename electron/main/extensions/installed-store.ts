/**
 * Oriel's own copies of loaded extensions (`<storage folder>/extensions/<id>/`): written from the very bytes that
 * were checked, read again against their pins before a host is given them. Pure: no `electron` here.
 *
 *   <storage folder>/extensions/<id>/                 a copy, its files under their flat names
 *   <storage folder>/extensions/<id>.part-xxxxxxxx/   a copy being written (`PART_NAME`)
 *   <storage folder>/extensions/<id>.old-xxxxxxxx/    a copy set aside while a new one takes its name (`OLD_NAME`)
 *
 * A copy is never written from the person's folder: only from `CheckedFiles`, the bytes that were read and hashed
 * there. An id is the only part of a path that comes from an extension, and only one of `EXTENSION_ID`; a file's
 * name is one of `FILE_NAME`, or `manifest.json`. Nothing is read, written or deleted through a link: the folder of
 * copies is refused when it is one, a link at a copy's name is removed as a link, and every file is opened without
 * following one. The pins come from a document that can be changed while Oriel is closed, so they are read as a
 * stranger's every time (`readPins`).
 *
 * The store does not serialise its own calls: two `add`s of one id at once could each set the other's copy aside,
 * and a `sweep` during an `add` removes its part or set-aside folder. Its caller runs `add`, `remove` and `sweep`
 * one at a time (or sweeps only as Oriel starts, before any load). A rejection of `add` carries a fixed message of
 * its own, never Node's error, so no path of Oriel's folder goes on with it.
 */
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  rmSync,
  type Stats,
} from 'node:fs';
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { isExtensionId } from '@oriel/contract';
import { FILE_MODE, FOLDER_MODE } from '../persistence/document-file';
import {
  codeOf,
  type FileIdentity,
  MANIFEST_FILE,
  manifestIn,
  NO_FOLLOW,
  NON_BLOCK,
  openFlat,
  readExactly,
  sameFile,
  sha256Of,
} from './folder-read';
import {
  type CheckedFiles,
  type InstalledStore,
  type InstalledStoreDeps,
  OLD_NAME,
  PART_NAME,
  type PinnedFile,
} from './folder-types';
import { type ExtensionManifest, FILE_NAME, MANIFEST_LIMITS } from './manifest';

const SHA256 = /^[0-9a-f]{64}$/;
const PIN_KEYS = ['name', 'sha256', 'size'];

/** A plain object of data properties alone: what `JSON.parse` makes, and nothing that runs when it is read. */
function plainRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return null;
  }
  const keys = Reflect.ownKeys(value);
  if (
    keys.length !== PIN_KEYS.length ||
    !keys.every((key) => typeof key === 'string' && PIN_KEYS.includes(key))
  ) {
    return null;
  }
  const record: Record<string, unknown> = {};
  for (const key of PIN_KEYS) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (property === undefined || !('value' in property)) {
      return null;
    }
    record[key] = property.value;
  }
  return record;
}

/** One pin, or `null`. */
function readPin(value: unknown): PinnedFile | null {
  const record = plainRecord(value);
  if (record === null) {
    return null;
  }
  const { name, size, sha256 } = record;
  if (typeof name !== 'string' || typeof sha256 !== 'string' || !SHA256.test(sha256)) {
    return null;
  }
  const most = name === MANIFEST_FILE ? MANIFEST_LIMITS.bytes : MANIFEST_LIMITS.fileBytes;
  if (name !== MANIFEST_FILE && !FILE_NAME.test(name)) {
    return null;
  }
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > most) {
    return null;
  }
  return { name, size, sha256 };
}

/** The pins of a record in `extensions.json`, read as a stranger's: null when any is not a pin. */
export function readPins(value: unknown): readonly PinnedFile[] | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > MANIFEST_LIMITS.files + 1) {
    return null;
  }
  const pins: PinnedFile[] = [];
  let total = 0;
  for (const item of value as readonly unknown[]) {
    const pin = readPin(item);
    if (pin === null) {
      return null;
    }
    total += pin.size;
    pins.push(pin);
  }
  const names = new Set(pins.map((pin) => pin.name));
  if (
    names.size !== pins.length ||
    !names.has(MANIFEST_FILE) ||
    total > MANIFEST_LIMITS.totalBytes
  ) {
    return null;
  }
  return pins;
}

/** What is at `file` without following a link, or `undefined` when nothing is (or it cannot be told). */
function entryAt(file: string): Stats | undefined {
  try {
    return lstatSync(file, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

/** Deletes what is at `file`: a link as a link, a folder with what it holds. A failure is left for later. */
function removeQuietly(file: string): void {
  try {
    rmSync(file, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // It stays, and is looked at again at the next sweep.
  }
}

/** Makes renames in a folder last through a power cut, where the system can (as `document-file.ts` does). */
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

/** Writes every byte of `bytes` as the new file `file`, never through a link, and forces it to disk. */
async function writeNew(file: string, bytes: Uint8Array): Promise<void> {
  const handle = await open(
    file,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW,
    FILE_MODE,
  );
  try {
    for (let at = 0; at < bytes.length;) {
      const { bytesWritten } = await handle.write(bytes, at, bytes.length - at, at);
      if (bytesWritten <= 0) {
        throw new Error('A file of a copy could not be written.');
      }
      at += bytesWritten;
    }
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** `manifest.json`'s pin first, then the others in their order. */
function manifestFirst(pins: readonly PinnedFile[]): readonly PinnedFile[] {
  return [
    ...pins.filter((pin) => pin.name === MANIFEST_FILE),
    ...pins.filter((pin) => pin.name !== MANIFEST_FILE),
  ];
}

/** Whether the manifest's `files` are exactly the pinned scripts, no more and no fewer. */
function filesArePinned(manifest: ExtensionManifest, pins: readonly PinnedFile[]): boolean {
  const scripts = new Set(pins.filter((pin) => pin.name !== MANIFEST_FILE).map((pin) => pin.name));
  const named = new Set(manifest.files);
  return (
    named.size === manifest.files.length &&
    named.size === scripts.size &&
    [...named].every((name) => scripts.has(name))
  );
}

/** Reads a pinned file of a copy whole: its bytes when it is exactly as pinned, `null` otherwise. */
async function readPinnedFile(file: string, pin: PinnedFile): Promise<Uint8Array | null> {
  const opened = await openFlat(file);
  if (opened.kind !== 'open') {
    return null;
  }
  try {
    if (opened.size !== pin.size) {
      return null;
    }
    const bytes = await readExactly(opened.handle, pin.size);
    return bytes !== null && sha256Of(bytes) === pin.sha256 ? bytes : null;
  } catch {
    return null;
  } finally {
    await opened.handle.close().catch(() => undefined);
  }
}

/** The same as `readPinnedFile`, at once. */
function readPinnedFileSync(file: string, pin: PinnedFile): Uint8Array | null {
  let handle: number;
  let looked: FileIdentity;
  try {
    const there = lstatSync(file, { bigint: true });
    if (there.isSymbolicLink()) {
      return null;
    }
    looked = there;
    handle = openSync(file, constants.O_RDONLY | NO_FOLLOW | NON_BLOCK);
  } catch {
    return null;
  }
  try {
    const found = fstatSync(handle, { bigint: true });
    if (
      !found.isFile() ||
      found.nlink !== 1n ||
      found.size !== BigInt(pin.size) ||
      !sameFile(looked, found)
    ) {
      return null;
    }
    const bytes = new Uint8Array(pin.size);
    for (let at = 0; at < bytes.length;) {
      const read = readSync(handle, bytes, at, bytes.length - at, at);
      if (read <= 0) {
        return null;
      }
      at += read;
    }
    if (readSync(handle, new Uint8Array(1), 0, 1, pin.size) !== 0) {
      return null;
    }
    return sha256Of(bytes) === pin.sha256 ? bytes : null;
  } catch {
    return null;
  } finally {
    try {
      closeSync(handle);
    } catch {
      // Nothing more to do with it.
    }
  }
}

const isFolderOfItsOwn = (entry: Stats | undefined): boolean => entry?.isDirectory() === true;

const randomHex = (): string => randomBytes(4).toString('hex');

export function createInstalledStore(deps: InstalledStoreDeps): InstalledStore {
  if (!path.isAbsolute(deps.folder)) {
    throw new Error('The folder of loaded extensions must be an absolute path.');
  }
  const root = path.resolve(deps.folder);
  const { judge } = deps;
  const copyOf = (id: string): string => path.join(root, id);

  const mustBeId = (id: unknown): void => {
    if (!isExtensionId(id)) {
      throw new Error('Not an extension id.');
    }
  };

  /** The copy's folder when the folder of copies and the copy are both folders of their own, not links. */
  const copyFolder = (id: string): string | null =>
    isFolderOfItsOwn(entryAt(root)) && isFolderOfItsOwn(entryAt(copyOf(id))) ? copyOf(id) : null;

  async function served(id: string, given: readonly PinnedFile[]): Promise<CheckedFiles | null> {
    try {
      const pins = isExtensionId(id) ? readPins(given) : null;
      const folder = pins === null ? null : copyFolder(id);
      if (pins === null || folder === null) {
        return null;
      }
      const ordered = manifestFirst(pins);
      const read = new Map<string, Uint8Array>();
      for (const pin of ordered) {
        const bytes = await readPinnedFile(path.join(folder, pin.name), pin);
        if (bytes === null) {
          return null;
        }
        read.set(pin.name, bytes);
      }
      const manifestBytes = read.get(MANIFEST_FILE);
      const manifest = manifestBytes === undefined ? null : manifestIn(manifestBytes, judge);
      if (manifest === null || manifest.id !== id || !filesArePinned(manifest, pins)) {
        return null;
      }
      // In the order of `CheckedFiles`: `manifest.json`, then the manifest's own order.
      const files = new Map<string, Uint8Array>();
      const servedPins: PinnedFile[] = [];
      for (const name of [MANIFEST_FILE, ...manifest.files]) {
        const bytes = read.get(name);
        const pin = ordered.find((each) => each.name === name);
        if (bytes === undefined || pin === undefined) {
          return null;
        }
        files.set(name, bytes);
        servedPins.push(pin);
      }
      return { manifest, files, pins: servedPins };
    } catch {
      return null;
    }
  }

  function manifestOf(id: string, given: readonly PinnedFile[]): ExtensionManifest | null {
    try {
      const pins = isExtensionId(id) ? readPins(given) : null;
      const folder = pins === null ? null : copyFolder(id);
      const pin = pins?.find((each) => each.name === MANIFEST_FILE);
      if (pins === null || folder === null || pin === undefined) {
        return null;
      }
      const bytes = readPinnedFileSync(path.join(folder, MANIFEST_FILE), pin);
      const manifest = bytes === null ? null : manifestIn(bytes, judge);
      return manifest !== null && manifest.id === id && filesArePinned(manifest, pins)
        ? manifest
        : null;
    } catch {
      return null;
    }
  }

  async function addChecked(id: string, checked: CheckedFiles): Promise<'added' | 'replaced'> {
    // The files' names become path parts: they must be exactly the pinned names, each flat.
    const pins = readPins(checked.pins);
    if (
      pins === null ||
      checked.files.size !== pins.length ||
      !pins.every((pin) => checked.files.has(pin.name))
    ) {
      throw new Error('The checked files are not as their pins name them.');
    }

    await mkdir(root, { recursive: true, mode: FOLDER_MODE });
    if (!isFolderOfItsOwn(await lstat(root))) {
      throw new Error('The folder of loaded extensions is not a folder of its own.');
    }

    const part = path.join(root, `${id}.part-${randomHex()}`);
    const target = copyOf(id);
    let aside: string | null = null;
    let swapped = false;
    try {
      await mkdir(part, { mode: FOLDER_MODE });
      for (const pin of pins) {
        const bytes = checked.files.get(pin.name);
        if (bytes === undefined) {
          throw new Error('A checked file is missing.');
        }
        await writeNew(path.join(part, pin.name), bytes);
      }
      await syncFolder(part);

      const there = await lstat(target).catch((error: unknown) => {
        if (codeOf(error) === 'ENOENT') {
          return undefined;
        }
        throw error;
      });
      if (there?.isDirectory() === true) {
        aside = path.join(root, `${id}.old-${randomHex()}`);
        await rename(target, aside);
      } else if (there !== undefined) {
        // A link is removed as a link, never followed; any other entry is no copy.
        await rm(target, { force: true });
      }

      try {
        await rename(part, target);
      } catch (error) {
        if (aside !== null) {
          await rename(aside, target);
          aside = null;
        }
        throw error;
      }
      swapped = true;
      await syncFolder(root);

      // The new copy is read back against its pins before the old one goes.
      if ((await served(id, pins)) === null) {
        throw new Error('The copy is not as its pins say.');
      }
    } catch (error) {
      await rm(part, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
      if (swapped) {
        await rm(target, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
      }
      if (aside !== null) {
        // The old copy takes its name again; if it cannot, the next sweep removes it.
        await rename(aside, target).catch(() => undefined);
      }
      throw error;
    }
    if (aside !== null) {
      // A failure here leaves it for the next sweep.
      await rm(aside, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    }
    return aside === null ? 'added' : 'replaced';
  }

  async function removeCopy(id: string): Promise<boolean> {
    // Nothing is deleted through a folder of copies that is a link. `add` never writes through one, so nothing behind
    // it is a copy of Oriel's, and nothing of Oriel's is left: `true`. (The next sweep does nothing there either.)
    if (!isFolderOfItsOwn(entryAt(root))) {
      return true;
    }
    const target = copyOf(id);
    try {
      const there = entryAt(target);
      if (there === undefined) {
        return true;
      }
      // `rm` removes a link as a link, and never follows one inside a folder.
      await rm(target, { recursive: there.isDirectory(), force: true, maxRetries: 3 });
      return entryAt(target) === undefined;
    } catch {
      return false;
    }
  }

  return {
    add(checked) {
      const id = checked.manifest.id;
      mustBeId(id);
      return addChecked(id, checked).catch(() => {
        // Node's errors name paths of Oriel's folder: none goes on with the rejection.
        throw new Error('The copy of the extension could not be written.');
      });
    },

    served,

    manifestOf,

    remove(id) {
      mustBeId(id);
      return removeCopy(id);
    },

    sweep(listed) {
      if (!isFolderOfItsOwn(entryAt(root))) {
        return;
      }
      let names: string[];
      try {
        names = readdirSync(root);
      } catch {
        return;
      }
      for (const name of names) {
        const unlisted = isExtensionId(name) && !listed.includes(name);
        if (unlisted || PART_NAME.test(name) || OLD_NAME.test(name)) {
          removeQuietly(path.join(root, name));
        }
      }
    },
  };
}
