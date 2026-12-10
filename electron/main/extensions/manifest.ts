/**
 * An extension's `manifest.json` (plan A.3), read as a stranger's file with a limit on every count and length.
 * Pure.
 *
 * Lead commit: the limits and shapes of the interface, and a reader that refuses everything. P1 writes it.
 */
import type { ActionIcon, ExtensionPermission } from '@oriel/contract';

export const MANIFEST_LIMITS = {
  bytes: 64 * 1024,
  name: 40,
  author: 64,
  description: 200,
  files: 32,
  fileBytes: 1024 * 1024,
  totalBytes: 4 * 1024 * 1024,
  commands: 8,
  commandTitle: 40,
} as const;

/** Flat names, scripts alone. */
export const FILE_NAME = /^[a-z0-9][a-z0-9_-]{0,58}\.js$/;
export const VERSION = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;

export interface ExtensionManifest {
  readonly oriel: 1;
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly author: string;
  readonly description: string;
  readonly permissions: readonly ExtensionPermission[];
  /** An ES module among `files`. */
  readonly background: string;
  readonly files: readonly string[];
  readonly action: { readonly title: string; readonly icon: ActionIcon } | null;
  readonly commands: readonly { readonly id: string; readonly title: string }[];
}

export type ManifestRead =
  | { readonly ok: true; readonly manifest: ExtensionManifest }
  | { readonly ok: false; readonly field: string };

/**
 * Refuses: anything but a plain object; a key it does not name or a missing one (`Reflect.ownKeys`); `oriel`
 * other than 1; an id off EXTENSION_ID; a name or author that is not printable ASCII, or a name that holds
 * "oriel" in any case (a built-in is exempt); a text over its limit, empty where required, or holding a
 * character of Cc, Cf, Zl or Zp; a version off VERSION; a permission not in the list, or twice; a file name
 * off FILE_NAME or twice; a background not among the files; an icon not in ACTION_ICONS; a command id off
 * EXTENSION_COMMAND or twice.
 *
 * Lead commit: refuses everything, until P1 writes it.
 */
export function readManifest(value: unknown, origin: 'built-in' | 'folder'): ManifestRead {
  void value;
  void origin;
  return { ok: false, field: 'manifest' };
}
