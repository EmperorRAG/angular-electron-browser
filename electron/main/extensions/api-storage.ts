/**
 * Main's handlers for `storage.*`: the data an extension keeps on this computer, one document for each extension
 * (`ext-<id>`), read as a stranger's file and held to `STORAGE_LIMITS`. Pure: the documents come in as `JsonFile`s.
 *
 * Stand-in of part C's lead commit: C3 writes it.
 */
import type { JsonValue } from '../../extension-host/json-value';
import type { JsonFile } from '../services';
import type { NamespaceHandlers } from './types';

export interface StorageApiDeps {
  /** The document of the extension's data. */
  file(id: string): JsonFile;
}

/** What a document of an extension's data holds, read as a stranger's file. */
export function readStorageDocument(saved: unknown): ReadonlyMap<string, JsonValue> {
  void saved;
  throw new Error('Not built yet: C3');
}

export function createStorageApi(deps: StorageApiDeps): NamespaceHandlers<'storage'> {
  void deps;
  throw new Error('Not built yet: C3');
}
