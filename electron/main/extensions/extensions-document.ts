/**
 * The document `extensions` (`<userData>/oriel/extensions.json`, plan A.3), after `translation-document.ts`: what
 * the person allowed each extension, read as if a stranger wrote it and written whole. Pure: the document comes
 * in as a `JsonFile`.
 *
 * Lead commit: the shapes and signatures, with bodies that keep nothing. P1 writes it.
 */
import type { ExtensionPermission, ExtensionSwitch } from '@oriel/contract';
import type { JsonFile } from '../services';
import type { PinnedFile } from './types';

export type { PinnedFile };

/** Sites kept for one extension, at most. */
export const MAX_SITES = 200;

/** What Oriel keeps of one extension. */
export interface InstalledRecord {
  readonly id: string;
  readonly origin: 'built-in' | 'folder';
  readonly version: string;
  readonly enabled: boolean;
  readonly granted: readonly ExtensionPermission[];
  readonly switches: readonly ExtensionSwitch[];
  /** The sites the person answered for this extension alone, by origin, in the order they were kept. */
  readonly sites: Readonly<Record<string, 'allow' | 'block'>>;
  /** `[]` for a built-in. */
  readonly files: readonly PinnedFile[];
}

export interface ExtensionsDocument {
  readonly installed: readonly InstalledRecord[];
}

export const NO_EXTENSIONS_DOCUMENT: ExtensionsDocument = { installed: [] };

/** Lead commit: keeps nothing. */
export function readExtensionsDocument(saved: unknown): ExtensionsDocument {
  void saved;
  return NO_EXTENSIONS_DOCUMENT;
}

/** What is written: `undefined` when nothing is installed. Lead commit: always `undefined`. */
export function savedExtensionsDocument(document: ExtensionsDocument): unknown {
  void document;
  return undefined;
}

/** Reads the document anew, applies `change`, and writes it back whole when `change` gave another object. */
export function changeExtensionsDocument(
  file: JsonFile,
  change: (now: ExtensionsDocument) => ExtensionsDocument,
): void {
  void file;
  void change;
}

/** Off, nothing granted, no switch, no site, no files. */
export function newRecord(
  id: string,
  origin: InstalledRecord['origin'],
  version: string,
): InstalledRecord {
  return { id, origin, version, enabled: false, granted: [], switches: [], sites: {}, files: [] };
}

/** `granted` cut to the manifest's own permissions, then `switches` cut to what is granted. Lead commit: as given. */
export function fitRecord(
  record: InstalledRecord,
  manifest: { readonly permissions: readonly ExtensionPermission[] },
): InstalledRecord {
  void manifest;
  return record;
}

/** Keeps one site's answer; past 200, the oldest goes. Lead commit: as given. */
export function keepSite(
  record: InstalledRecord,
  origin: string,
  setting: 'allow' | 'block',
): InstalledRecord {
  void origin;
  void setting;
  return record;
}

/** No sites. Lead commit: as given. */
export function forgetSites(record: InstalledRecord): InstalledRecord {
  return record;
}

/** Lead commit: as given. */
export function withGranted(
  record: InstalledRecord,
  granted: readonly ExtensionPermission[],
): InstalledRecord {
  void granted;
  return record;
}

/** A switch is never kept without its permission. Lead commit: as given. */
export function withSwitch(
  record: InstalledRecord,
  name: ExtensionSwitch,
  on: boolean,
): InstalledRecord {
  void name;
  void on;
  return record;
}

/** Lead commit: as given. */
export function withEnabled(record: InstalledRecord, on: boolean): InstalledRecord {
  void on;
  return record;
}
