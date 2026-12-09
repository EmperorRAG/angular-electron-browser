/**
 * The file of a model that came with this copy of Oriel, as the `ModelStore` the rest of the main process knows.
 * The package put the file in `<resources>/models/` and wrote its size and its SHA-256 into the archive
 * (`tools/package.mjs --models`). Electron checks the archive when the app starts; the file lies beside it,
 * where nothing checks it. So it is hashed here before native code reads it, and held to the size and the time
 * it had then before every later use: the rule of a file that was fetched (`model-files.ts`), and its record.
 *
 * Nothing is written, renamed or deleted here. The file belongs to the installed app, and a link is not
 * followed. A file that is not the listed one is `failed`, which the `ai` slice says as a model that stopped
 * working; `download()`, the one request that can follow, looks at the file again.
 */
import type { Stats } from 'node:fs';
import path from 'node:path';
import type { JsonFile } from '../services';
import { createStore } from '../store';
import type { FileState } from './ai-state';
import { checkedRecord } from './ai-document';
import { isPlainFileName, type ShippedModel } from './catalogue';
import { createModelLines, type ModelLines } from './job-line';
import { entryAt, hashFile } from './model-files';
import type { ModelStore } from './model-store';

export interface ShippedStoreDeps {
  readonly model: ShippedModel;
  /** The folder the package put its models in, as an absolute path: `<resources>/models`. */
  readonly folder: string;
  /** The document `ai`, where what was hashed is recorded. */
  readonly record: JsonFile;
  /**
   * The lines every model's long work waits in (`job-line.ts`): this file is hashed when no other is. Without
   * them the store has lines of its own, and waits for nobody.
   */
  readonly lines?: ModelLines;
}

const READY: FileState = { kind: 'ready' };
const CHECKING: FileState = { kind: 'checking' };
/** Not there, or not the file the package listed. */
const NOT_THE_FILE: FileState = { kind: 'failed', reason: 'mismatch', receivedBytes: 0 };
/** There, and the disk would not let it be read. */
const UNREAD: FileState = { kind: 'failed', reason: 'disk', receivedBytes: 0 };

/**
 * The store of one shipped model's file. Throws when the folder is not an absolute path or the list's name for
 * the file is not a plain file name: either would name a file somewhere else.
 */
export function createShippedStore(deps: ShippedStoreDeps): ModelStore {
  const { model } = deps;
  if (!path.isAbsolute(deps.folder) || !isPlainFileName(model.file)) {
    throw new Error('The model has no place on the disk.');
  }
  const file = path.join(path.resolve(deps.folder), model.file);
  const record = checkedRecord(deps.record, model);
  const lines = deps.lines ?? createModelLines();

  /** The file as the list has it: a plain file of the listed size. */
  function listed(): Stats | undefined {
    const found = entryAt(file);
    return found?.isFile() && found.size === model.sizeBytes ? found : undefined;
  }

  /** Whether the file is as it was when it hashed to the list's hash. Nothing is read of it. */
  function asChecked(): boolean {
    const found = listed();
    return found !== undefined && record.holds(found);
  }

  const store = createStore<FileState>(asChecked() ? READY : CHECKING);
  /** Raised by every look into the file. What an older look finds out afterwards is dropped. */
  let epoch = 0;
  let hashing: AbortController | null = null;
  let closed = false;

  /**
   * Hashes the file, once no other model's file is being hashed, and says what it is. Resolves with whether it
   * is the listed one.
   */
  async function check(): Promise<boolean> {
    epoch += 1;
    const mine = epoch;
    hashing?.abort();
    const controller = new AbortController();
    hashing = controller;
    store.set(CHECKING);
    let next: FileState;
    try {
      // A look that a later one has overtaken leaves the line without a word: `mine` is then not the last.
      const hashed = await lines.hash.run(controller.signal, () =>
        hashFile(file, model.sizeBytes, controller.signal),
      );
      if (mine !== epoch) {
        return false;
      }
      if (hashed?.sha256 === model.sha256) {
        record.keep(hashed);
        next = READY;
      } else {
        record.forget();
        next = NOT_THE_FILE;
      }
    } catch {
      if (mine !== epoch) {
        return false;
      }
      // No code, path or text of the disk's error goes anywhere: the state is all that is said.
      next = UNREAD;
    }
    hashing = null;
    store.set(next);
    return next === READY;
  }

  // What the package left, looked into once unless it is as the last run found it.
  if (store.get() === CHECKING) {
    void check();
  }

  return {
    model,
    get: store.get,
    subscribe: store.subscribe,

    download() {
      if (!closed && store.get().kind === 'failed') {
        void check();
      }
    },

    // Nothing is fetched, so nothing is there to stop; and the file is the app's, not the person's, to delete.
    cancel: () => undefined,
    remove: () => undefined,

    path() {
      return store.get().kind === 'ready' ? file : null;
    },

    async confirm() {
      if (closed || store.get().kind !== 'ready') {
        return false;
      }
      return asChecked() || check();
    },

    unchanged() {
      return !closed && store.get().kind === 'ready' && asChecked();
    },

    close() {
      closed = true;
      epoch += 1;
      hashing?.abort();
    },
  };
}
