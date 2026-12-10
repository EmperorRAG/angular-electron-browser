/**
 * Oriel's own copies of loaded extensions (`<storage folder>/extensions/<id>/`): written from the very bytes that
 * were checked, read again against their pins before a host is given them. Pure: no `electron` here.
 *
 * Stand-in of part C's lead commit: C1 writes it.
 */
import type { InstalledStore, InstalledStoreDeps, PinnedFile } from './folder-types';

export function createInstalledStore(deps: InstalledStoreDeps): InstalledStore {
  void deps;
  throw new Error('Not built yet: C1');
}

/** The pins of a record in `extensions.json`, read as a stranger's: null when any is not a pin. */
export function readPins(value: unknown): readonly PinnedFile[] | null {
  void value;
  throw new Error('Not built yet: C1');
}
