import { accessSync, chmodSync, constants, mkdirSync, statSync } from 'node:fs';
import type { JsonFile, Storage } from '../services';
import {
  documentPaths,
  FOLDER_MODE,
  readDocument,
  removeDocument,
  writeDocument,
} from './document-file';
import { createMemoryStorage } from './memory-storage';
import { createSaver } from './saver';

/** The only names a document may have. No path is ever built from anything else. */
const DOCUMENT_NAME = /^[a-z][a-z0-9-]*$/;

/** How long a change waits for others before it is written: a burst of changes costs one write. */
const WRITE_DELAY_MS = 500;

export interface FileStorageOptions {
  /** Instead of `WRITE_DELAY_MS`. Tests wait less. */
  readonly delayMs?: number;
}

interface Document extends JsonFile {
  readonly name: string;
  /** Writes now what is waiting. Resolves `false` when the newest value is not on disk. */
  flush(): Promise<boolean>;
}

/**
 * The browser's storage, in `folder`: one JSON file per document, replaced whole and never left half-written
 * (`document-file.ts` has the file protocol, `saver.ts` the queueing). The folder is made here, for the person who
 * runs the browser alone. Without a folder that can be written to, the browser still starts: everything is then
 * kept in memory and is gone when it quits.
 */
export function openStorage(folder: string): Storage {
  try {
    mkdirSync(folder, { recursive: true, mode: FOLDER_MODE });
    accessSync(folder, constants.R_OK | constants.W_OK | constants.X_OK);
  } catch (error) {
    console.error(
      `Oriel: nothing can be kept in ${folder}. Settings, bookmarks and history will last until the browser quits.`,
      error,
    );
    return createMemoryStorage();
  }
  closeToOthers(folder);
  return createFileStorage(folder);
}

/**
 * A folder that was already there may have been made open to others (by hand, or by a copy from elsewhere).
 * It holds history and sign-in state, so it is closed again. Failing to do so stops nothing.
 */
function closeToOthers(folder: string): void {
  if (process.platform === 'win32') {
    return;
  }
  try {
    if ((statSync(folder).mode & 0o077) !== 0) {
      chmodSync(folder, FOLDER_MODE);
    }
  } catch {
    // Someone else owns the folder; what it allows is theirs to decide.
  }
}

/** Storage in `folder`, whether or not the folder exists yet: a write makes it. */
export function createFileStorage(folder: string, options: FileStorageOptions = {}): Storage {
  const delayMs = options.delayMs ?? WRITE_DELAY_MS;
  const documents = new Map<string, Document>();

  function createDocument(name: string): Document {
    const paths = documentPaths(folder, name);
    const file = `${name}.json`;
    let loaded = false;
    let value: unknown;
    /** The file on disk is a version known to be good: one that was read, or one written here. */
    let onDiskIsGood = false;

    const saver = createSaver({
      delayMs,
      async save(next) {
        // Nothing to keep is no file at all, so that `read()` answers the same after a restart.
        if (next === undefined) {
          await removeDocument(paths);
          onDiskIsGood = false;
          return;
        }
        const text: string | undefined = JSON.stringify(next);
        if (text === undefined) {
          throw new TypeError('The value cannot be written as JSON.');
        }
        await writeDocument(paths, text, onDiskIsGood);
        onDiskIsGood = true;
      },
      onFailure: (error) =>
        console.error(
          `Oriel: ${file} could not be saved. It is tried again at the next change.`,
          error,
        ),
    });

    return {
      name,
      read() {
        if (!loaded) {
          const found = readDocument(paths, (message, error) =>
            console.error(`Oriel: ${message}`, ...(error === undefined ? [] : [error])),
          );
          value = found.value;
          onDiskIsGood = found.fromMain;
          loaded = true;
        }
        return value;
      },
      write(next) {
        value = next;
        loaded = true;
        saver.set(next);
      },
      flush: saver.flush,
    };
  }

  return {
    folder,
    file(name) {
      if (!DOCUMENT_NAME.test(name)) {
        throw new Error(
          `"${name}" cannot name a document: use lower-case letters, digits and "-".`,
        );
      }
      let document = documents.get(name);
      if (!document) {
        document = createDocument(name);
        documents.set(name, document);
      }
      return document;
    },
    async flush() {
      const saved = await Promise.all(
        [...documents.values()].map(async (document) => ({
          name: document.name,
          ok: await document.flush(),
        })),
      );
      const failed = saved.filter((each) => !each.ok).map((each) => `${each.name}.json`);
      if (failed.length) {
        throw new Error(`Not saved: ${failed.join(', ')}.`);
      }
    },
    // Stand-in of part C's lead commit: C3 writes it.
    remove: () => Promise.reject(new Error('Not built yet: C3')),
  };
}
