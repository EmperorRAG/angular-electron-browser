/**
 * The extensions built into Oriel, read from the build's index (`dist/extensions/index.json`, `BUILT_IN_INDEX`)
 * with each file's pin, and, in an unpackaged Oriel only, the tests' further built-ins from the folder that
 * `ORIEL_EXTENSION_FIXTURES` names, through the same reader and index. A built-in's pin is the index's, never a
 * hash taken at first use. Pure: files come in through `read`.
 *
 * Lead commit: the shapes and signatures, with bodies that find nothing. P1 writes it.
 */
import type { ExtensionManifest } from './manifest';
import type { PinnedFile, ServedFiles } from './types';

/**
 * The build's index of one folder of built-ins:
 * `{ oriel: 1, extensions: [{ id, files: [{ name, size, sha256 }] }] }`, sorted by id, each extension's files
 * sorted by name with `manifest.json` among them.
 */
export interface BuiltInIndex {
  readonly oriel: 1;
  readonly extensions: readonly { readonly id: string; readonly files: readonly PinnedFile[] }[];
}

/** One built-in extension: the folder its files lie in (`<folder>/<id>/<name>`), its manifest, its pins. */
export interface BuiltIn {
  readonly folder: string;
  readonly manifest: ExtensionManifest;
  readonly files: readonly PinnedFile[];
}

export interface BuiltInsDeps {
  /** Reads a whole file; in a package the folder lies inside the archive. */
  read(path: string): Promise<Uint8Array>;
}

/** Every built-in of the folders, the archive's own first; an id a folder already gave is dropped from a later one. Lead commit: none. */
export function readBuiltIns(
  deps: BuiltInsDeps,
  folders: readonly string[],
): Promise<readonly BuiltIn[]> {
  void deps;
  void folders;
  return Promise.resolve([]);
}

/** The very bytes of every file the manifest names, each held to its pin; `null` when any is not. Lead commit: `null`. */
export function readBuiltInFiles(
  deps: BuiltInsDeps,
  builtIn: BuiltIn,
): Promise<ServedFiles | null> {
  void deps;
  void builtIn;
  return Promise.resolve(null);
}
