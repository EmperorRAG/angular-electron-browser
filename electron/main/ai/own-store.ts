/**
 * Where the copy of a model file that a person added stands (`FileState`), as the `ModelStore` the rest of the
 * main process knows. The copy itself is `own-files.ts`; this module decides what runs when, and says so in
 * its state. No Electron.
 *
 * A file that is added now is copied, checked and listed, in that order, as one job: `copying`, `checking`,
 * and then `ready` or `failed`. Nothing of it is listed before it is `ready`, so a copy that failed, or that a
 * quit cut short, is gone when Oriel next starts. A file the document lists is looked at as the last run left
 * it: `ready` when its copy is as it was hashed, hashed again (`checking`) when it is not, and `absent` when the
 * copy is gone or hashed to something else, which deletes it. Oriel keeps no way back to the file a model was
 * added from, so nothing can be fetched or copied again: the person removes such a model and adds the file anew.
 *
 * As for every model's file (`model-store.ts`): one thing touches the copy at a time, a request that comes
 * later wins, and the long work, the copy and every hash, waits in the line all models share (`job-line.ts`).
 * No path and no text of a file goes into the state or the log: a failure is one of the contract's codes.
 */
import { createThrottle, type Timers } from '../ipc/throttle';
import type { JsonFile } from '../services';
import { createStore } from '../store';
import type { FileState } from './ai-state';
import type { AddedModel } from './catalogue';
import { createFileJobs, whenFree } from './file-jobs';
import type { ModelFileFacts } from './gguf-rules';
import { createModelLines, type ModelLines } from './job-line';
import type { ModelStore } from './model-store';
import { type Clone, createOwnFiles, type OwnFound } from './own-files';

export interface OwnStoreDeps {
  readonly model: AddedModel;
  /** The folder models are kept in, as an absolute path: `<userData>/oriel/models`. */
  readonly folder: string;
  /** The document `ai`, where the added files are listed and what was hashed is recorded. */
  readonly record: JsonFile;
  /** How much memory the computer has, in bytes: the copy's header is judged by it, as the file's was. */
  readonly memoryBytes: number;
  /**
   * The file the model is added from, now: where it is, and what Oriel read in it before the person was asked.
   * Without it the model is one the document lists, and its copy is taken as the last run left it.
   */
  readonly adding?: { readonly source: string; readonly facts: ModelFileFacts };
  /** The space free in a folder, or `undefined` when the disk will not say. */
  readonly freeBytes?: (folder: string) => number | undefined;
  /** How this system makes a clone of a file (`cloneFor` in `own-files.ts`). */
  readonly clone?: Clone;
  /**
   * The lines every model's long work waits in. Without them the store has lines of its own, and waits for
   * nobody.
   */
  readonly lines?: ModelLines;
  readonly timers?: Timers;
}

/** Progress reaches the window UI at most ten times a second. */
const PROGRESS_INTERVAL_MS = 100;

const ABSENT: FileState = { kind: 'absent' };
const READY: FileState = { kind: 'ready' };
const CHECKING: FileState = { kind: 'checking' };

function stateOf(found: OwnFound): FileState {
  if (found.kind === 'none') {
    return ABSENT;
  }
  return found.checked ? READY : CHECKING;
}

function codeOf(error: unknown): string {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : 'no code';
}

/**
 * The store of one added model's copy. Throws when the folder is not an absolute path or the model's id is not
 * an added file's (`createOwnFiles`).
 */
export function createOwnStore(deps: OwnStoreDeps): ModelStore {
  const { model, adding } = deps;
  const files = createOwnFiles({
    folder: deps.folder,
    model,
    record: deps.record,
    memoryBytes: deps.memoryBytes,
    freeBytes: deps.freeBytes,
    clone: deps.clone,
  });
  const lines = deps.lines ?? createModelLines();
  const store = createStore<FileState>(
    adding ? { kind: 'copying', receivedBytes: 0 } : stateOf(files.look()),
  );

  /** Raised by every request that changes what should happen. What an older request finds out is dropped. */
  let epoch = 0;
  /** What runs for this model's copy, one thing after another. */
  const { enqueueLong, enqueueAlways, stopAll } = createFileJobs((error) =>
    console.error("Oriel: an added model's file:", codeOf(error)),
  );
  let closed = false;

  const showProgress = createThrottle(
    (bytes: number) => {
      if (store.get().kind === 'copying') {
        store.set({ kind: 'copying', receivedBytes: bytes });
      }
    },
    PROGRESS_INTERVAL_MS,
    deps.timers,
  );

  /** A state that is not progress: it replaces whatever progress is still to be shown. */
  function settle(next: FileState): void {
    showProgress.cancel();
    store.set(next);
  }

  /** Copies the person's file, checks the copy and lists the model, once it is this model's turn. */
  async function add(
    mine: number,
    { source, facts }: NonNullable<OwnStoreDeps['adding']>,
    signal: AbortSignal,
  ): Promise<void> {
    if (mine !== epoch) {
      return;
    }
    const end = await files.add(source, facts, signal, {
      copied: (bytes) => {
        if (mine === epoch) {
          showProgress(bytes);
        }
      },
      checking: () => {
        if (mine === epoch) {
          settle(CHECKING);
        }
      },
    });
    // Stopped, removed or closed: whoever did it has said what the state is.
    if (mine !== epoch || end.kind === 'stopped') {
      return;
    }
    if (end.kind === 'failed') {
      console.error(`Oriel: a model file was not added (${end.reason}).`);
    }
    settle(end.kind === 'done' ? READY : { kind: 'failed', reason: end.reason, receivedBytes: 0 });
  }

  /** Hashes the copy in place, and says what came of it, unless a later request has said something else. */
  async function check(mine: number, signal: AbortSignal): Promise<boolean> {
    let ok: boolean;
    try {
      ok = await files.check(signal);
    } catch (error) {
      if (!signal.aborted && mine === epoch) {
        console.error("Oriel: an added model's file could not be checked:", codeOf(error));
        settle({ kind: 'failed', reason: 'disk', receivedBytes: 0 });
      }
      return false;
    }
    if (mine !== epoch) {
      return false;
    }
    // A copy that hashed to something else is gone.
    settle(ok ? READY : ABSENT);
    return ok;
  }

  if (adding) {
    const mine = epoch;
    void enqueueLong(lines.hash, (signal) => add(mine, adding, signal));
  } else if (store.get() === CHECKING) {
    // What the last run left, and not as it was hashed: nobody may use it before it is hashed again.
    const mine = epoch;
    void enqueueLong(lines.hash, (signal) => check(mine, signal));
  }

  /**
   * Stops whatever runs, and deletes the copy and what the document holds of the model. `free`: waited for
   * before the copy is deleted (`ModelStore.remove`).
   */
  function remove(free?: () => Promise<void>): void {
    if (closed) {
      return;
    }
    epoch += 1;
    stopAll();
    settle(ABSENT);
    // Nothing stopped after this stops it: the copy goes whatever comes after.
    void enqueueAlways(async () => {
      // The browser quit while this waited: nothing more is done.
      if (closed) {
        return;
      }
      // Off the list before anything is waited for: a copy that outlives this run is then swept at the next.
      files.forget();
      // The engine may have the copy open: its host was told to let go of it, or ended.
      await whenFree(free);
      if (!(await files.removeAll())) {
        // It is no model's file any more, and goes when Oriel next starts.
        console.error("Oriel: an added model's file could not all be deleted.");
      }
    });
  }

  return {
    model,
    get: store.get,
    subscribe: store.subscribe,

    // Nothing is fetched, and Oriel has only its copy: there is nothing to go on with.
    download: () => undefined,

    cancel() {
      // Only a copy that is being made can be stopped, and nothing is kept of it. No engine ever read it.
      if (store.get().kind === 'copying') {
        remove();
      }
    },

    remove,

    path() {
      return store.get().kind === 'ready' ? files.file : null;
    },

    async confirm() {
      if (closed || store.get().kind !== 'ready') {
        return false;
      }
      if (files.unchanged()) {
        return true;
      }
      const mine = ++epoch;
      settle(CHECKING);
      // A job that never runs (a later request stopped it first) answers no.
      return (await enqueueLong(lines.hash, (signal) => check(mine, signal))) ?? false;
    },

    unchanged() {
      return !closed && store.get().kind === 'ready' && files.unchanged();
    },

    close() {
      closed = true;
      epoch += 1;
      stopAll();
      showProgress.cancel();
    },
  };
}
