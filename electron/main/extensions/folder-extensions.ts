/**
 * Extensions loaded from a folder: "Load from folder…" (the folder dialog, the checks, main's question, Oriel's
 * copy) and Remove (main's question, then the copy, the record and the data it kept). Pure: the dialogs, the store
 * and the records come in as deps.
 *
 * Stand-in of part C's lead commit: C2 writes it.
 */
import type { FolderExtensions, FolderExtensionsDeps } from './folder-types';

export function createFolderExtensions(deps: FolderExtensionsDeps): FolderExtensions {
  void deps;
  throw new Error('Not built yet: C2');
}
