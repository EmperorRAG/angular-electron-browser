/**
 * Part C's shapes in main: extensions the person loads from a folder ("Load from folder…"), Oriel's own copies of
 * them, and the service that loads and removes them. Pure: types and constants alone, no `electron` here.
 */
import type { ExtensionLoadResult } from '@oriel/contract';
import type { ExtensionManifest, ManifestRead } from './manifest';
import type { PinnedFile, Question } from './types';

export type { PinnedFile };

/** Where loaded extensions' copies are kept, under the storage folder (`<userData>/oriel/extensions`). */
export const LOADED_FOLDER = 'extensions';

/** A copy's own name is the extension's id; these name a copy being written, and one set aside. */
export const PART_NAME = /^[a-z][a-z0-9-]{1,31}\.part-[0-9a-f]{8}$/;
export const OLD_NAME = /^[a-z][a-z0-9-]{1,31}\.old-[0-9a-f]{8}$/;

/** The bytes of one extension that Oriel read and hashed, held in memory, and what it read them as. */
export interface CheckedFiles {
  readonly manifest: ExtensionManifest;
  /** Every file by its name, `manifest.json` among them: the very bytes that were hashed. */
  readonly files: ReadonlyMap<string, Uint8Array>;
  /** `manifest.json` first, then the manifest's `files` in their order. */
  readonly pins: readonly PinnedFile[];
}

export type FolderRead =
  | { readonly ok: true; readonly checked: CheckedFiles }
  | { readonly ok: false; readonly reason: 'no-manifest' | 'manifest' | 'files' | 'too-large' };

/** Judges a parsed manifest.json: `(value) => readManifest(value, 'folder')`, or a fake in a test. */
export type ManifestJudge = (value: unknown) => ManifestRead;

/** Oriel's own copies of loaded extensions, in `<storage folder>/extensions/<id>/` (C1). */
export interface InstalledStore {
  /**
   * Writes `checked.files` as the copy of `checked.manifest.id`, from those very bytes. Rejects when the disk
   * fails; the old copy, if any, is then as it was.
   */
  add(checked: CheckedFiles): Promise<'added' | 'replaced'>;
  /** Reads the copy against `pins`: the checked bytes, or null when anything is not as pinned (damaged). */
  served(id: string, pins: readonly PinnedFile[]): Promise<CheckedFiles | null>;
  /** Reads `manifest.json` alone against its pin, at once: the manifest, or null. */
  manifestOf(id: string, pins: readonly PinnedFile[]): ExtensionManifest | null;
  /** Deletes the copy. `false`: something could not be deleted; it goes at the next sweep. */
  remove(id: string): Promise<boolean>;
  /** Deletes every copy, part and set-aside copy whose id `listed` does not hold. */
  sweep(listed: readonly string[]): void;
}

export interface InstalledStoreDeps {
  readonly folder: string;
  readonly judge: ManifestJudge;
}

/**
 * The system's dialogs of "Load from folder…" and of Remove, on one window (C2's block in window.ts). The plan asks
 * every change of what an extension may do, Remove included, in a box of the system's, never in the window UI.
 */
export interface LoadAsk {
  /** The system's folder dialog. The path stays in main. null: closed. */
  pick(): Promise<string | null>;
  /** A box of the system's: `question.yes` and `question.no`, the second the default. true only for yes. */
  confirm(question: Question): Promise<boolean>;
}

/** A loaded extension as the service's record lists it. */
export interface LoadedRecord {
  readonly id: string;
  readonly version: string;
  readonly files: readonly PinnedFile[];
}

export interface FolderExtensionsDeps {
  /** null: Oriel keeps nothing on disk now. */
  readonly store: InstalledStore | null;
  readFolder(folder: string): Promise<FolderRead>;
  builtInIds(): readonly string[];
  /**
   * The built-ins' manifests: a folder's extension whose name or button title reads as one of theirs
   * (`posesAsBuiltIn`) is refused as `manifest`, with no question. Left out, none.
   */
  builtIns?(): readonly ExtensionManifest[];
  /** The records of origin 'folder' now. */
  loaded(): readonly LoadedRecord[];
  /** Writes the record of a loaded extension, replacing any of that id: off, nothing granted, no switch, no site. */
  keep(record: LoadedRecord): void;
  /** Ends the extension's host (open calls answer `stopped`) and resolves once it is gone; at once if none runs. */
  end(id: string): Promise<void>;
  /** Drops the extension's record. */
  forget(id: string): void;
  /**
   * Deletes the data it kept: `Storage.remove('ext-' + id)`. Called at Remove, and before other code takes the id:
   * at every new load (what a removal could not delete, or a record dropped at start, left behind) and at a
   * replace whose name or author is not the replaced one's.
   */
  dropData(id: string): Promise<void>;
}

export interface FolderExtensions {
  load(ask: LoadAsk): Promise<ExtensionLoadResult>;
  /** Main's question first (`ask.confirm`); a no changes nothing and resolves. */
  remove(id: string, ask: LoadAsk): Promise<void>;
  served(id: string): Promise<CheckedFiles | null>;
  manifestOf(id: string): ExtensionManifest | null;
  sweep(): void;
}
