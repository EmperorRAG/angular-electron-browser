/**
 * Where the model's file stands (`FileState`), and what the person may ask of it: fetch it, stop fetching it,
 * remove it. The file itself is `model-files.ts`, the download `model-download.ts`; this module decides what runs
 * when, and says so in its state. No Electron: the network comes in as `hop`.
 *
 * One thing touches the files at a time. Each request says at once what the state is now, and what it set running
 * waits for whatever ran before it to let go of the files. A request that comes later wins: what an earlier one
 * finds out afterwards is dropped.
 *
 * Nothing starts a download but `download()`. No path, address or server text goes into the state or the log:
 * a failure is one of the contract's codes.
 */
import type { AiDownloadFailure } from '@oriel/contract';
import { createThrottle, type Timers } from '../ipc/throttle';
import type { JsonFile } from '../services';
import { createStore, type Store } from '../store';
import type { FileState } from './ai-state';
import type { CatalogueModel, OfferedModel } from './catalogue';
import type { AddressRule } from './download-rules';
import { downloadModel, type Hop } from './model-download';
import { createModelFiles, type Found } from './model-files';

export interface ModelStoreDeps {
  readonly model: CatalogueModel;
  /** The folder models are kept in, as an absolute path: `<userData>/oriel/models`. */
  readonly folder: string;
  /** The document `ai`, where what was hashed is recorded. */
  readonly record: JsonFile;
  /** Makes one request and follows nothing (`net-hop.ts`). */
  readonly hop: Hop;
  readonly rule: AddressRule;
  /** The space free in a folder, or `undefined` when the disk will not say. */
  readonly freeBytes?: (folder: string) => number | undefined;
  readonly timers?: Timers;
  /** Instead of the download's own: how long a connection may keep silent. Tests wait less. */
  readonly stallMs?: number;
}

export interface ModelStore extends Store<FileState> {
  /** The model whose file this is: its `format` and `contextTokens` are what the engine needs. */
  readonly model: OfferedModel;
  /**
   * Fetches the file, or goes on with what has arrived. Only from `absent`, `partial` or `failed`. A file that
   * came with Oriel is never fetched: for one that `failed`, this looks at it again (`shipped-store.ts`).
   */
  download(): void;
  /** Stops the download. What has arrived is kept: `partial`, or `absent` when nothing had. */
  cancel(): void;
  /** Deletes the file and whatever has arrived of it, stopping anything that runs. */
  remove(): void;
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
  return state.kind === 'partial' || state.kind === 'failed' || state.kind === 'downloading'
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

/** Says in the log why the download stopped, by its code. Nothing of the file, its address or its server. */
function logFailure(reason: AiDownloadFailure): void {
  console.error(`Oriel: the model's download stopped (${reason}).`);
}

export function createModelStore(deps: ModelStoreDeps): ModelStore {
  const files = createModelFiles({ folder: deps.folder, model: deps.model, record: deps.record });
  const found = files.look();
  const store = createStore<FileState>(stateOf(found));

  /** Raised by every request that changes what should happen. What an older request finds out is dropped. */
  let epoch = 0;
  /** The jobs that have not finished, to stop them. */
  const jobs = new Set<AbortController>();
  /** The end of the line of jobs: each one starts once the one before it has let go of the files. */
  let queue: Promise<void> = Promise.resolve();
  /** The bytes the running download has written, as it last said. */
  let latest = 0;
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

  /** Runs `job` after whatever runs now, with a signal that `stopAll` aborts. A stopped job that waits never runs. */
  function enqueue(job: (signal: AbortSignal) => Promise<void>): void {
    const controller = new AbortController();
    jobs.add(controller);
    queue = queue
      .then(() => (controller.signal.aborted ? undefined : job(controller.signal)))
      .catch((error: unknown) => console.error("Oriel: the model's file:", codeOf(error)))
      .finally(() => jobs.delete(controller));
  }

  function stopAll(): void {
    for (const job of jobs) {
      job.abort();
    }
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
        console.error("Oriel: the model's file could not be checked:", codeOf(error));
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
    if (found.kind === 'whole') {
      enqueue(async (signal) => {
        if (!found.checked) {
          await check(mine, signal);
        } else if (files.partBytes() > 0) {
          await dropPart();
        }
      });
    }
  }

  async function fetchFile(mine: number, signal: AbortSignal): Promise<void> {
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
    let ok: boolean;
    try {
      ok = await files.finish(signal);
    } catch (error) {
      if (!signal.aborted && mine === epoch) {
        console.error("Oriel: the model's file could not be checked:", codeOf(error));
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
      settle({ kind: 'downloading', receivedBytes: latest });
      enqueue((signal) => fetchFile(mine, signal));
    },

    cancel() {
      if (closed || store.get().kind !== 'downloading') {
        return;
      }
      const mine = ++epoch;
      stopAll();
      settle(kept(latest));
      // Once the download has let go of the part, its length is what was kept.
      enqueue(async () => {
        const bytes = await keptBytes();
        if (mine === epoch) {
          settle(kept(bytes));
        }
      });
    },

    remove() {
      if (closed) {
        return;
      }
      const mine = ++epoch;
      stopAll();
      settle(ABSENT);
      enqueue(async () => {
        if (!(await files.removeAll()) && mine === epoch) {
          // Whatever stayed is said as it is: a file that is in use, for one, is still the checked file.
          console.error("Oriel: the model's file could not all be deleted.");
          fromDisk(files.look());
        }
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
      return new Promise<boolean>((resolve) => {
        enqueue(async (signal) => resolve(await check(mine, signal)));
        // A job that never runs (a later request stopped it first) answers no.
        void queue.then(() => resolve(false));
      });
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
