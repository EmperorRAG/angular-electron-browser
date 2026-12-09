/**
 * What the downloads ask of the disk. It is kept apart from their rules (`downloads.ts`), which are tested
 * without a disk.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, statfsSync } from 'node:fs';
import path from 'node:path';
import { QUARANTINE_ATTRIBUTE, quarantineValue } from './quarantine';

/** macOS's own tool for a file's extended attributes. It is part of the system, and is named by its full path. */
const XATTR = '/usr/bin/xattr';
const MARK_TIMEOUT_MS = 5000;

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

/**
 * Puts the system's mark for a file from the internet on `file` (see `quarantine.ts`), in the name of the app
 * `agent`. Only macOS has such a mark that Chromium does not put on by itself: elsewhere this does nothing.
 * Windows has one too, the `Zone.Identifier` stream beside the file, and Chromium writes it in Electron as well:
 * an end-to-end test on Windows reads it back (`e2e/specs/downloads.spec.ts`).
 *
 * It settles whatever comes of it, and says in the log when the mark is not on: a file on a disk that takes no
 * such mark is still the person's download.
 */
export function markAsDownloaded(
  file: string,
  agent: string,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  if (platform !== 'darwin') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    // Only why is logged. The path and the name of the file stay out of the log.
    const failed = (why: unknown): void => {
      console.error('Oriel: a download could not be marked as a file from the internet.', why);
      resolve();
    };
    if (!path.isAbsolute(file)) {
      failed('no full path');
      return;
    }
    const mark = quarantineValue(Date.now(), agent, randomUUID().toUpperCase());
    try {
      // No shell is involved: the path is one argument, whatever a server put in the file's name.
      execFile(
        XATTR,
        ['-w', QUARANTINE_ATTRIBUTE, mark, file],
        { timeout: MARK_TIMEOUT_MS },
        (error) => {
          if (error) {
            failed(error.killed ? 'timed out' : (error.code ?? 'failed'));
          } else {
            resolve();
          }
        },
      );
    } catch {
      failed('could not start');
    }
  });
}
