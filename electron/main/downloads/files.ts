/**
 * What the downloads ask of the disk. It is kept apart from their rules (`downloads.ts`), which are tested
 * without a disk.
 */
import { lstatSync, mkdirSync, statfsSync } from 'node:fs';

/**
 * Whether anything is at `path`: a file, a folder, or a link, even a link that points nowhere. Such a link has
 * to count, because a download written to it would land wherever it points.
 *
 * When the disk will not say, the answer is yes: a path that cannot be looked at is not one to write to.
 */
export function fileExists(path: string): boolean {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return true;
  }
}

/** The space left for new files in `folder`, in bytes, or `undefined` when the disk will not say. */
export function freeBytes(folder: string): number | undefined {
  try {
    const { bavail, bsize } = statfsSync(folder);
    const free = bavail * bsize;
    return Number.isFinite(free) && free >= 0 ? free : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `folder`, made when it is not there: people tidy their downloads folder away, and a download has to land
 * somewhere. It is returned either way. A folder that cannot be made fails the download, which then says so.
 */
export function existingFolder(folder: string): string {
  try {
    mkdirSync(folder, { recursive: true });
  } catch {
    // Something that is no folder is in the way, or the place cannot be written to.
  }
  return folder;
}
