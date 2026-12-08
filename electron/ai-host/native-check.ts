/**
 * Checks the engine's native files before any of them is loaded.
 *
 * A packaged Oriel keeps its code in one archive, which Electron checks against a hash kept in the app itself
 * before it runs any of it. Native files cannot be loaded from inside an archive, so the engine's lie beside
 * it, where that check does not reach. `tools/package.mjs` therefore writes a list of them, each with its
 * SHA-256, into the archive. This holds the files on the disk to that list: every file on it, unchanged, and
 * no file that is not on it.
 *
 * It says only yes or no, and no path is in what it says. What is wrong with which file is nobody's to read:
 * the browser shows that the model cannot run on this computer, and the person installs Oriel again.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

/** The list's name, beside the host's own file in the archive. */
export const NATIVE_LIST = 'ai-native.json';
/** The folder of the engine's packages, from the root of the app. Its native files are the ones listed. */
export const NATIVE_FOLDER = 'node_modules/@node-llama-cpp';
/** More files than this is not a list of an engine's native files. */
export const MAX_NATIVE_FILES = 256;
/** Folders nested deeper than this under the engine's folder are not an engine's either. */
export const MAX_NATIVE_DEPTH = 8;

const SHA256 = /^[0-9a-f]{64}$/;

/** The files, by their path from the root of the app with forward slashes, each with its SHA-256 in hex. */
export type NativeList = ReadonlyMap<string, string>;

/**
 * Reads a list as `tools/package.mjs` writes it: `{ "files": { "<path>": "<sha256>" } }`. `null` unless it is
 * exactly that, with at least one file, each inside the folder of the engine's packages.
 */
export function readNativeList(text: string): NativeList | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const files: unknown = (parsed as Readonly<Record<string, unknown>>)['files'];
  if (typeof files !== 'object' || files === null || Array.isArray(files)) {
    return null;
  }
  const entries = Object.entries(files);
  if (!entries.length || entries.length > MAX_NATIVE_FILES) {
    return null;
  }
  const list = new Map<string, string>();
  for (const [file, hash] of entries) {
    const parts = file.split('/');
    if (
      !file.startsWith(`${NATIVE_FOLDER}/`) ||
      parts.some((part) => part === '' || part === '.' || part === '..') ||
      file.includes('\\') ||
      typeof hash !== 'string' ||
      !SHA256.test(hash)
    ) {
      return null;
    }
    list.set(file, hash);
  }
  return list;
}

/**
 * Collects every file under a folder, as paths from `root` with forward slashes, and says whether they are all
 * there is. `false` ends the search: for anything that is neither a folder nor a plain file (a link would be
 * hashed as what it points at today, and loaded as what it points at tomorrow), and for more files or deeper
 * folders than an engine has.
 */
async function filesUnder(
  root: string,
  folder: string,
  found: string[],
  depth = 1,
): Promise<boolean> {
  if (depth > MAX_NATIVE_DEPTH) {
    return false;
  }
  for (const entry of await readdir(path.join(root, folder), { withFileTypes: true })) {
    const file = `${folder}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!(await filesUnder(root, file, found, depth + 1))) {
        return false;
      }
    } else if (entry.isFile() && found.length < MAX_NATIVE_FILES) {
      found.push(file);
    } else {
      return false;
    }
  }
  return true;
}

function hashOf(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

export interface NativeCheck {
  /** The list, inside the archive. */
  readonly list: string;
  /** The folder the files of the list are in: the app's root as it lies beside the archive. */
  readonly root: string;
}

/** Whether the files under the engine's folder are exactly those of the list. Rejects when one cannot be read. */
async function matches(check: NativeCheck): Promise<boolean> {
  const list = readNativeList(await readFile(check.list, 'utf8'));
  if (!list) {
    return false;
  }
  const found: string[] = [];
  if (
    !(await filesUnder(check.root, NATIVE_FOLDER, found)) ||
    found.length !== list.size ||
    !found.every((file) => list.has(file))
  ) {
    return false;
  }
  for (const [file, hash] of list) {
    if ((await hashOf(path.join(check.root, file))) !== hash) {
      return false;
    }
  }
  return true;
}

/**
 * Resolves when the files under the engine's folder in `root` are exactly those of the list, each with the
 * hash the list gives it. Rejects in every other case, with the same words for each: no list, a list that
 * cannot be read, a file missing, changed or added, or something that is not a plain file.
 */
export async function verifyNative(check: NativeCheck): Promise<void> {
  // What could not be read is not the same either, and its error would name a path.
  if (!(await matches(check).catch(() => false))) {
    throw new Error('ai-host: the native files are not the ones Oriel was packaged with');
  }
}
