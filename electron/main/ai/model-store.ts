/**
 * Where the model's file stands (`FileState`), and what the person may ask of it: fetch it, stop fetching it,
 * remove it. The file itself is `model-files.ts`, the download `model-download.ts`; this module decides what runs
 * when, and says so in its state. No Electron: the network comes in as `hop`.
 *
 * One thing touches the files at a time. Each request says at once what the state is now, and what it set running
 * waits for whatever ran before it to let go of the files. A request that comes later wins: what an earlier one
 * finds out afterwards is dropped.
 *
 * Several models' files are looked after at once, each by a store of its own, and the long work of all of them
 * shares two lines (`job-line.ts`): one file is fetched at a time, and one is hashed at a time. A download that
 * must wait says so (`waiting`), and can be stopped while it waits.
 *
 * Nothing starts a download but `download()`. No path, address or server text goes into the state or the log:
 * a failure is one of the contract's codes.
 *
 * A language's files for translation are looked after the same way, one store for each file
 * (`translation/pack-store.ts`), in lines of their own: none waits behind a model of gigabytes.
 */
import type { AiDownloadFailure } from '@oriel/contract';
import { createThrottle, type Timers } from '../ipc/throttle';
import type { JsonFile } from '../services';
import { createStore, type Store } from '../store';
import type { CheckedRecord } from './ai-document';
import type { FileState } from './ai-state';
import type { CatalogueModel, KnownModel } from './catalogue';
import type { AddressRule, PinnedFile } from './download-rules';
import { createFileJobs, whenFree } from './file-jobs';
import { createModelLines, type ModelLines } from './job-line';
import { downloadModel, type Hop } from './model-download';
import { createModelFiles, type Found } from './model-files';

/** `M`: the file this store looks after. A catalogue's model, or another pinned file (a language's). */
export interface ModelStoreDeps<M extends PinnedFile = CatalogueModel> {
  readonly model: M;
  /** The folder models are kept in, as an absolute path: `<userData>/oriel/models`. */
  readonly folder: string;
  /**
   * The document `ai`, where what was hashed is recorded; or for a file that is no model, its own record in a
   * document of another kind.
   */
  readonly record: JsonFile | CheckedRecord;
  /** Whether a name is one the file may have. Without it, a model's (`.gguf`): see `ModelFilesDeps`. */
  readonly isFileName?: (name: string) => boolean;
  /** What the log calls the file, by its kind and never by its name: "the model's file" without it. */
  readonly noun?: string;
  /** Makes one request and follows nothing (`net-hop.ts`). */
  readonly hop: Hop;
  readonly rule: AddressRule;
  /** The space free in a folder, or `undefined` when the disk will not say. */
  readonly freeBytes?: (folder: string) => number | undefined;
  /**
   * The lines this model's long work waits in, which every model's store is given alike. Without them the
   * store has lines of its own, and waits for nobody.
   */
  readonly lines?: ModelLines;
  readonly timers?: Timers;
  /** Instead of the download's own: how long a connection may keep silent. Tests wait less. */
  readonly stallMs?: number;
}

export interface ModelStore<M = KnownModel> extends Store<FileState> {
  /** The model whose file this is: its `format` and `contextTokens` are what the engine needs. */
  readonly model: M;
  /**
   * Fetches the file, or goes on with what has arrived. Only from `absent`, `partial` or `failed`. While
   * another model's file is being fetched it is `waiting` first. A file that came with Oriel is never fetched:
   * for one that `failed`, this looks at it again (`shipped-store.ts`). For a file the person added it does
   * nothing: Oriel has only its copy (`own-store.ts`).
   */
  download(): void;
  /**
   * Stops the download, or takes it out of the line it waits in. What has arrived is kept: `partial`, or
   * `absent` when nothing had. Of a file the person added it stops the copy, and nothing of that is kept.
   */
  cancel(): void;
  /**
   * Deletes the file and whatever has arrived of it, stopping anything that runs. The file is `absent` at
   * once. `free` is asked before anything is deleted, and waited for: it resolves once nothing else has the
   * file open, which the AI host's engine may. A browser that quits meanwhile waits no longer.
   */
  remove(free?: () => Promise<void>): void;
  /** Where the checked file is, or `null` unless it is `ready`. Ask `confirm()` before handing it to the engine. */
  path(): string | null;
  /**
   * Whether the file is still the one that was checked. When its size or time has changed since, it is hashed
   * again first (`checking`): it is `ready` again when it still is the pinned file, and deleted when it is not.
   * `false` whenever it is not `ready`.
   */
  confirm(): Promise<boolean>;
  /**
   * Whether the file is `ready` and its size and time are still what they were when it was checked. Nothing is
   * hashed and nothing changes: `confirm()` is what looks into a file that this says no to.
   */
  unchanged(): boolean;
  /** The browser is quitting: stops whatever runs and keeps the part. Nothing changes after this. */
  close(): void;
}

/** Progress reaches the window UI at most ten times a second. */
const PROGRESS_INTERVAL_MS = 100;

const ABSENT: FileState = { kind: 'absent' };
const READY: FileState = { kind: 'ready' };
const CHECKING: FileState = { kind: 'checking' };

const kept = (bytes: number): FileState =>
  bytes > 0 ? { kind: 'partial', receivedBytes: bytes } : ABSENT;

function stateOf(found: Found): FileState {
  switch (found.kind) {
    case 'none':
      return ABSENT;
    case 'part':
      return kept(found.bytes);
    case 'whole':
      return found.checked ? READY : CHECKING;
  }
}

/** The bytes a state says are on the disk. */
function bytesOf(state: FileState): number {
  return state.kind === 'partial' ||
    state.kind === 'failed' ||
    state.kind === 'waiting' ||
    state.kind === 'downloading'
    ? state.receivedBytes
    : 0;
}

function codeOf(error: unknown): string {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : 'no code';
}

export function createModelStore<M extends PinnedFile>(
  deps: ModelStoreDeps<M>,
): ModelStore<M> {
  const files = createModelFiles({
    folder: deps.folder,
    model: deps.model,
    record: deps.record,
    isFileName: deps.isFileName,
  });
  const noun = deps.noun ?? "the model's file";
  /** Says in the log why the download stopped, by its code. Nothing of the file, its address or its server. */
  const logFailure = (reason: AiDownloadFailure): void => {
    console.error(`Oriel: the download of ${noun} stopped (${reason}).`);
  };
  const lines = deps.lines ?? createModelLines();
  const found = files.look();
  const store = createStore<FileState>(stateOf(found));

  /** Raised by every request that changes what should happen. What an older request finds out is dropped. */
  let epoch = 0;
  /** What runs for this model's file, one thing after another. */
  const { enqueue, enqueueLong, enqueueAlways, stopAll } = createFileJobs((error) =>
    console.error(`Oriel: ${noun}:`, codeOf(error)),
  );
  /** The bytes the running download has written, as it last said. */
  let latest = 0;
  /** How many removals were asked for and have not ended: the file is still to be deleted. */
  let removing = 0;
  let closed = false;

  const showProgress = createThrottle(
    (bytes: number) => {
      if (store.get().kind === 'downloading') {
        store.set({ kind: 'downloading', receivedBytes: bytes });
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

  /** Deletes the part. One that cannot be deleted stays, and is looked at again next time. */
  const dropPart = (): Promise<void> => files.removePart().catch(() => undefined);

  /** The bytes kept of a download that stopped. A part with none is deleted: `absent` means nothing is there. */
  async function keptBytes(): Promise<number> {
    const bytes = files.partBytes();
    if (bytes === 0) {
      await dropPart();
    }
    return bytes;
  }

  /** Hashes the file in place, and says what came of it, unless a later request has said something else. */
  async function check(mine: number, signal: AbortSignal): Promise<boolean> {
    let ok: boolean;
    try {
      ok = await files.check(signal);
    } catch (error) {
      if (!signal.aborted && mine === epoch) {
        console.error(`Oriel: ${noun} could not be checked:`, codeOf(error));
        settle({ kind: 'failed', reason: 'disk', receivedBytes: 0 });
      }
      return false;
    }
    if (mine !== epoch) {
      return false;
    }
    // A file that hashed wrong is gone: what is left is a part, or nothing.
    settle(ok ? READY : stateOf(files.look()));
    if (ok) {
      // Beside the checked file, a part is of no more use.
      await dropPart();
    }
    return ok;
  }

  /**
   * Says what is on the disk, as at start: a whole file that is not as it was checked is hashed before anybody may
   * use it, and a part beside a checked file is of no more use.
   */
  function fromDisk(found: Found): void {
    const mine = epoch;
    settle(stateOf(found));
    if (found.kind !== 'whole') {
      return;
    }
    if (!found.checked) {
      void enqueueLong(lines.hash, (signal) => check(mine, signal));
    } else {
      void enqueue(async () => {
        if (files.partBytes() > 0) {
          await dropPart();
        }
      });
    }
  }

  /** Fetches the file, once it is this model's turn. What has arrived is hashed as a job of its own. */
  async function fetchFile(mine: number, signal: AbortSignal): Promise<void> {
    if (mine !== epoch) {
      return;
    }
    if (store.get().kind === 'waiting') {
      settle({ kind: 'downloading', receivedBytes: latest });
    }
    const end = await downloadModel({
      model: deps.model,
      files,
      hop: deps.hop,
      rule: deps.rule,
      signal,
      progress: (bytes) => {
        if (mine === epoch) {
          latest = bytes;
          showProgress(bytes);
        }
      },
      freeBytes: deps.freeBytes,
      timers: deps.timers,
      stallMs: deps.stallMs,
    });
    // Stopped, removed or closed: whoever did it has said what the state is.
    if (mine !== epoch || end.kind === 'stopped') {
      return;
    }
    if (end.kind === 'failed') {
      logFailure(end.reason);
      if (end.reason === 'mismatch') {
        await dropPart();
      }
      const bytes = await keptBytes();
      if (mine === epoch) {
        settle({ kind: 'failed', reason: end.reason, receivedBytes: bytes });
      }
      return;
    }
    settle(CHECKING);
    // The next model's file may be fetched from here on: the hash waits in the line of its own.
    void enqueueLong(lines.hash, (hashing) => finishFile(mine, hashing));
  }

  /** Hashes what a download brought, and puts it in the file's place when it is the pinned file. */
  async function finishFile(mine: number, signal: AbortSignal): Promise<void> {
    if (mine !== epoch) {
      return;
    }
    let ok: boolean;
    try {
      ok = await files.finish(signal);
    } catch (error) {
      if (!signal.aborted && mine === epoch) {
        console.error(`Oriel: ${noun} could not be checked:`, codeOf(error));
        settle({ kind: 'failed', reason: 'disk', receivedBytes: await keptBytes() });
      }
      return;
    }
    if (!ok) {
      logFailure('mismatch');
    }
    if (mine === epoch) {
      settle(ok ? READY : { kind: 'failed', reason: 'mismatch', receivedBytes: 0 });
    }
  }

  // What the last run left.
  fromDisk(found);

  return {
    model: deps.model,
    get: store.get,
    subscribe: store.subscribe,

    download() {
      const state = store.get();
      if (
        closed ||
        (state.kind !== 'absent' && state.kind !== 'partial' && state.kind !== 'failed')
      ) {
        return;
      }
      const mine = ++epoch;
      latest = bytesOf(state);
      // The download joins the line in this very step, so whether it must wait is known now.
      settle({ kind: lines.fetch.idle() ? 'downloading' : 'waiting', receivedBytes: latest });
      void enqueueLong(lines.fetch, (signal) => fetchFile(mine, signal));
    },

    cancel() {
      const { kind } = store.get();
      if (closed || (kind !== 'downloading' && kind !== 'waiting')) {
        return;
      }
      const mine = ++epoch;
      stopAll();
      settle(kept(latest));
      // Once the download has let go of the part, its length is what was kept.
      void enqueue(async () => {
        const bytes = await keptBytes();
        if (mine === epoch) {
          settle(kept(bytes));
        }
      });
    },

    remove(free) {
      if (closed) {
        return;
      }
      const mine = ++epoch;
      stopAll();
      settle(ABSENT);
      removing += 1;
      // A download asked for and stopped meanwhile does not stop this: the files go whatever comes after.
      void enqueueAlways(async () => {
        // The browser quit while this waited, and the files went then (`close`).
        if (closed) {
          return;
        }
        // The engine may have the file open: it was told to let go when the file said `absent`.
        await whenFree(free);
        if (!(await files.removeAll()) && mine === epoch) {
          // Whatever stayed is said as it is: a file that is in use, for one, is still the checked file.
          console.error(`Oriel: ${noun} could not all be deleted.`);
          fromDisk(files.look());
        }
      }).finally(() => {
        removing -= 1;
      });
    },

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
      if (removing > 0) {
        // The person asked for the file to go, and what was to delete it may never come to: nothing is waited
        // for any more, and a job cut short by the quit deletes nothing. So it goes now. Where an open file
        // cannot be deleted and the host has not ended yet, it stays, and is the model's file at the next start.
        files.removeNow();
      }
    },
  };
}
