/**
 * The extensions built into Oriel, read from the build's index (`dist/extensions/index.json`, `BUILT_IN_INDEX`)
 * with each file's pin, and, in an unpackaged Oriel only, the tests' further built-ins from the folder that
 * `ORIEL_EXTENSION_FIXTURES` names, through the same reader and index. A built-in's pin is the index's, never a
 * hash taken at first use: a built-in that was changed on disk never becomes a pin (the red team's finding 20).
 * Pure: files come in through `read`.
 *
 * The index, every manifest and every file are read as a stranger's: each is held to its limit and its pin before
 * it is parsed or kept, and a file's bytes are hashed as they were read, then handed on as those very bytes.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { isExtensionId } from '@oriel/contract';
import { MANIFEST_FILE, readPinnedFiles } from './extensions-document';
import { MANIFEST_LIMITS, ownFields, ownList, readManifest } from './manifest';
import type { ExtensionManifest } from './manifest';
import type { PinnedFile, ServedFiles } from './types';

/** The index's own name in each folder of built-ins. */
export const INDEX_FILE = 'index.json';
/** The index's bytes, at most. */
export const INDEX_BYTES = 64 * 1024;
/** Built-ins in one folder's index, at most. */
export const MAX_BUILT_INS = 16;

/**
 * The build's index of one folder of built-ins:
 * `{ oriel: 1, extensions: [{ id, files: [{ name, size, sha256 }] }] }`, sorted by id, each extension's files
 * sorted by name with `manifest.json` among them.
 */
export interface BuiltInIndex {
  readonly oriel: 1;
  readonly extensions: readonly { readonly id: string; readonly files: readonly PinnedFile[] }[];
}

/**
 * One built-in extension: the folder of built-ins it was listed in, whose `<folder>/<id>/<name>` holds each of its
 * files, its manifest, and its pins from that folder's index.
 */
export interface BuiltIn {
  readonly folder: string;
  readonly manifest: ExtensionManifest;
  readonly files: readonly PinnedFile[];
}

export interface BuiltInsDeps {
  /** Reads a whole file; in a package the folder lies inside the archive. */
  read(path: string): Promise<Uint8Array>;
}

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** The bytes of a file, or `null` when it cannot be read. */
async function readOrNull(deps: BuiltInsDeps, file: string): Promise<Uint8Array | null> {
  try {
    const bytes = await deps.read(file);
    return bytes instanceof Uint8Array ? bytes : null;
  } catch {
    return null;
  }
}

/** Bytes that are UTF-8 and JSON, parsed; `undefined` when they are not. */
function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Exactly the shape the build writes: `oriel` 1, at most 16 extensions, each id on `EXTENSION_ID` and there once,
 * each extension's `files` as a folder's (`readPinnedFiles`). `null` for anything else: the index is refused whole.
 */
export function readBuiltInIndex(value: unknown): BuiltInIndex | null {
  const index = ownFields(value, ['oriel', 'extensions']);
  if (!index || index.oriel !== 1) {
    return null;
  }
  const list = ownList(index.extensions, MAX_BUILT_INS);
  if (!list) {
    return null;
  }
  const extensions: { readonly id: string; readonly files: readonly PinnedFile[] }[] = [];
  for (const item of list) {
    const entry = ownFields(item, ['id', 'files']);
    const files = entry && readPinnedFiles(entry.files);
    if (
      !entry ||
      !files ||
      !isExtensionId(entry.id) ||
      extensions.some((known) => known.id === entry.id)
    ) {
      return null;
    }
    extensions.push({ id: entry.id, files });
  }
  return { oriel: 1, extensions };
}

/** Bytes held to a pin: exactly its length, then the SHA-256 of exactly those bytes. */
function holdsPin(bytes: Uint8Array, pin: PinnedFile): boolean {
  return bytes.byteLength === pin.size && sha256Of(bytes) === pin.sha256;
}

/** The same names, each once, in any order. */
function sameNames(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((name) => b.includes(name));
}

/** One extension of an index, or `null` when its manifest is not the pinned one or does not say what the index says. */
async function readBuiltIn(
  deps: BuiltInsDeps,
  folder: string,
  entry: BuiltInIndex['extensions'][number],
): Promise<BuiltIn | null> {
  const pin = entry.files.find((file) => file.name === MANIFEST_FILE);
  if (!pin || pin.size > MANIFEST_LIMITS.bytes) {
    return null;
  }
  const bytes = await readOrNull(deps, path.join(folder, entry.id, MANIFEST_FILE));
  if (!bytes || bytes.byteLength > MANIFEST_LIMITS.bytes || !holdsPin(bytes, pin)) {
    return null;
  }
  const read = readManifest(parseJson(bytes), 'built-in');
  if (!read.ok || read.manifest.id !== entry.id) {
    return null;
  }
  const scripts = entry.files.map((file) => file.name).filter((name) => name !== MANIFEST_FILE);
  if (!sameNames(read.manifest.files, scripts)) {
    return null;
  }
  return { folder, manifest: read.manifest, files: entry.files };
}

/**
 * Every built-in of the folders, the archive's own first. A folder whose index is not there, is over 64 KiB, is
 * not JSON or is not exactly the build's shape gives none. An extension whose manifest is not as its pin says, or
 * says another id or other files than the index, is dropped, and the others are kept. An id that an earlier
 * folder's index listed is dropped from a later folder, whether the earlier one was kept or not: a fixture never
 * stands in for Oriel's own built-in.
 */
export async function readBuiltIns(
  deps: BuiltInsDeps,
  folders: readonly string[],
): Promise<readonly BuiltIn[]> {
  const builtIns: BuiltIn[] = [];
  const listed = new Set<string>();
  for (const folder of folders) {
    const bytes = await readOrNull(deps, path.join(folder, INDEX_FILE));
    const index =
      bytes && bytes.byteLength <= INDEX_BYTES ? readBuiltInIndex(parseJson(bytes)) : null;
    if (!index) {
      continue;
    }
    const earlier = new Set(listed);
    for (const entry of index.extensions) {
      listed.add(entry.id);
      if (earlier.has(entry.id)) {
        continue;
      }
      const builtIn = await readBuiltIn(deps, folder, entry);
      if (builtIn) {
        builtIns.push(builtIn);
      }
    }
  }
  return builtIns;
}

/**
 * Bytes that cover exactly their own buffer: a view of a larger buffer is copied, since a view crosses a port
 * with its whole buffer (`exactBytes` in `engine-client.ts`).
 */
function exactBytes(bytes: Uint8Array): Uint8Array {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? bytes
    : new Uint8Array(bytes);
}

/**
 * The very bytes of every file the manifest names (`manifest.json` aside), each held to its pin: exactly its
 * length, then the SHA-256 of exactly those bytes. `null` when any is missing, of another length or another hash.
 */
export async function readBuiltInFiles(
  deps: BuiltInsDeps,
  builtIn: BuiltIn,
): Promise<ServedFiles | null> {
  const { manifest } = builtIn;
  const files = new Map<string, Uint8Array>();
  for (const name of manifest.files) {
    const pin = builtIn.files.find((file) => file.name === name);
    if (!pin) {
      return null;
    }
    const bytes = await readOrNull(deps, path.join(builtIn.folder, manifest.id, name));
    if (!bytes) {
      return null;
    }
    // Copied before it is hashed, so that what is hashed is what is answered, whoever else holds the buffer.
    const exact = exactBytes(bytes);
    if (!holdsPin(exact, pin)) {
      return null;
    }
    files.set(name, exact);
  }
  if (!files.has(manifest.background)) {
    return null;
  }
  return { background: manifest.background, files };
}
