/**
 * Reads the folder the person picked for "Load from folder…": `manifest.json` and every file it names, each read
 * whole without following a link, held to its limits and hashed, as a stranger's files. Pure: what it reads comes
 * through Node's file system alone.
 *
 * Stand-in of part C's lead commit: C1 writes it.
 */
import type { FolderRead, ManifestJudge } from './folder-types';

export function readExtensionFolder(folder: string, judge: ManifestJudge): Promise<FolderRead> {
  void folder;
  void judge;
  throw new Error('Not built yet: C1');
}
