/**
 * Fetches one pinned file (a model's, or one of a language's) into its part (`model-files.ts`) with the rules of
 * `download-rules.ts`, through a function that makes one request and follows nothing: `net-hop.ts` in the
 * browser, a script in the tests.
 *
 * Each try starts at the pinned address, follows the redirects itself (every hop held to the address rule), and
 * asks for the rest of the file once part of it is on the disk. A dropped connection, a silent one and an
 * expired signed address are tried again without anybody asking, for as long as tries bring new bytes. No
 * Electron, and no clock of its own: the timers are passed in.
 */
import type { AiDownloadFailure } from '@oriel/contract';
import type { Timers } from '../ipc/throttle';
import {
  type AddressRule,
  allowedAddress,
  diskFailure,
  enoughSpace,
  judge,
  nextWait,
  type PinnedFile,
  rangeHeader,
} from './download-rules';
import type { ModelFiles, PartFile } from './model-files';

/** One answer to one request. */
export interface HopAnswer {
  readonly status: number;
  /** A header by its lower-case name, or `null`. A redirect's `location` is here as the server wrote it. */
  header(name: string): string | null;
  /** The body. It ends, or throws, when the connection does. */
  readonly body: AsyncIterable<Uint8Array>;
  /** Lets go of the answer and its connection. Safe to call more than once, and after the body ended. */
  cancel(): void;
}

export interface HopRequest {
  readonly headers: Readonly<Record<string, string>>;
  /** Aborts the request, and the body of its answer, whenever it fires. */
  readonly signal: AbortSignal;
}

/**
 * Makes one GET request and follows nothing: a redirect is answered as it is, with its status and `location`.
 * Rejects when no answer comes at all (no connection, a refused certificate).
 */
export type Hop = (url: string, request: HopRequest) => Promise<HopAnswer>;

export interface ModelDownloadDeps {
  /** The file to fetch: a catalogue's model, or any other pinned file. Only its address, size and hash are read. */
  readonly model: Pick<PinnedFile, 'url' | 'sizeBytes' | 'sha256'>;
  readonly files: ModelFiles;
  readonly hop: Hop;
  readonly rule: AddressRule;
  /** Stops the download. What has arrived stays in the part. */
  readonly signal: AbortSignal;
  /** Told how many bytes the part holds, at the start and after each write. */
  readonly progress: (bytes: number) => void;
  /** The space free in a folder, or `undefined` when the disk will not say. */
  readonly freeBytes?: (folder: string) => number | undefined;
  readonly timers?: Timers;
  /** How long a request may wait for its answer, or a body for its next bytes, before the try is given up. */
  readonly stallMs?: number;
}

export type DownloadEnd =
  /** The part holds as many bytes as the pinned file, and they are on the disk. Hashing it is next. */
  | { readonly kind: 'whole' }
  /** With `mismatch` the part is not the pinned file and is to be deleted; otherwise it is kept to go on from. */
  | { readonly kind: 'failed'; readonly reason: AiDownloadFailure }
  /** `signal` aborted. The part is kept. */
  | { readonly kind: 'stopped' };

interface Failed {
  readonly kind: 'failed';
  readonly reason: AiDownloadFailure;
}

/** How one try ended. */
type TryEnd =
  | { readonly kind: 'whole' }
  | Failed
  /** The body brought all it said it would, which was less than the rest of the file: ask for more at once. */
  | { readonly kind: 'more' }
  /** The signed address expired: ask the pinned address again at once. */
  | { readonly kind: 'again' }
  /** Ask again after a wait. */
  | { readonly kind: 'retry' };

const WHOLE = { kind: 'whole' } as const;
const STOPPED = { kind: 'stopped' } as const;
const MORE = { kind: 'more' } as const;
const AGAIN = { kind: 'again' } as const;
const RETRY = { kind: 'retry' } as const;
const failed = (reason: AiDownloadFailure): Failed => ({ kind: 'failed', reason });

/** A minute without a byte: the connection is gone, whatever it says. */
const STALL_MS = 60_000;

const GLOBAL_TIMERS: Timers = {
  now: () => performance.now(),
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (handle) => {
    clearTimeout(handle as Parameters<typeof clearTimeout>[0]);
  },
};

function codeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
}

/**
 * `promise`'s value, or `null` once `signal` aborts or `ms` pass first. Rejects when `promise` does first. Should
 * `promise` settle later, its value goes to `late`.
 */
function within<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  ms: number,
  timers: Timers,
  late: (value: T) => void = () => undefined,
): Promise<{ readonly value: T } | null> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (): boolean => {
      if (settled) {
        return false;
      }
      settled = true;
      timers.clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      return true;
    };
    const onAbort = (): void => {
      if (finish()) {
        resolve(null);
      }
    };
    const timer = timers.setTimeout(onAbort, ms);
    signal.addEventListener('abort', onAbort);
    if (signal.aborted) {
      onAbort();
    }
    promise.then(
      (value) => (finish() ? resolve({ value }) : late(value)),
      (error: unknown) => {
        if (finish()) {
          reject(error);
        }
      },
    );
  });
}

/** Waits `ms`, or less when `signal` aborts. */
function sleep(ms: number, signal: AbortSignal, timers: Timers): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      timers.clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = timers.setTimeout(done, ms);
    signal.addEventListener('abort', done);
    if (signal.aborted) {
      done();
    }
  });
}

/** Fetches the file into its part, and resolves with how that ended. Never rejects. */
export async function downloadModel(deps: ModelDownloadDeps): Promise<DownloadEnd> {
  const { model, files, signal } = deps;
  const timers = deps.timers ?? GLOBAL_TIMERS;
  const stallMs = deps.stallMs ?? STALL_MS;
  const pinned = allowedAddress(model.url, deps.rule);
  if (pinned === null) {
    // The catalogue names an address Oriel may not fetch: there is no file to be had from it.
    return failed('gone');
  }
  if (signal.aborted) {
    return STOPPED;
  }

  /** Writes to the part, or says why the disk would not have it. */
  async function written(write: () => Promise<void>): Promise<Failed | null> {
    try {
      await write();
      return null;
    } catch (error) {
      return failed(diskFailure(codeOf(error)));
    }
  }

  /** Reads an answer's body into the part. `end`: where the file stands when the body has brought all of it. */
  async function readBody(
    answer: HopAnswer,
    part: PartFile,
    end: number,
    attempt: AbortSignal,
  ): Promise<TryEnd> {
    const chunks = answer.body[Symbol.asyncIterator]();
    try {
      for (;;) {
        let step: IteratorResult<Uint8Array>;
        try {
          const got = await within(chunks.next(), attempt, stallMs, timers);
          if (!got) {
            return RETRY; // silent for too long, or stopped
          }
          step = got.value;
        } catch {
          return RETRY; // the connection dropped
        }
        if (step.done) {
          break;
        }
        const chunk = step.value;
        // Never more bytes on the disk than the file has, whatever the server sends.
        if (chunk.length > model.sizeBytes - part.bytes) {
          return failed('mismatch');
        }
        const problem = await written(() => part.append(chunk));
        if (problem) {
          return problem;
        }
        deps.progress(part.bytes);
      }
    } finally {
      answer.cancel();
      // An iterator that is still waiting for its next bytes gets this once they come, or never.
      void Promise.resolve(chunks.return?.()).catch(() => undefined);
    }
    if (part.bytes === model.sizeBytes) {
      return WHOLE;
    }
    // A body that ended early is a connection that dropped.
    return part.bytes === end ? MORE : RETRY;
  }

  /** From the pinned address, through its redirects, to a body or a reason to stop. */
  async function oneTry(part: PartFile, url: string, attempt: AbortSignal): Promise<TryEnd> {
    for (let followed = 0; ; followed++) {
      const have = part.bytes;
      const range = rangeHeader(have);
      const headers = { 'Accept-Encoding': 'identity', ...(range ? { Range: range } : {}) };
      let answer: HopAnswer;
      try {
        // An answer that comes after the try was given up is let go at once.
        const got = await within(
          deps.hop(url, { headers, signal: attempt }),
          attempt,
          stallMs,
          timers,
          (late) => late.cancel(),
        );
        if (!got) {
          return RETRY;
        }
        answer = got.value;
      } catch {
        return RETRY; // no answer: no connection, or none that could be trusted
      }
      const asked = { url, followed, have, sizeBytes: model.sizeBytes, sha256: model.sha256 };
      const verdict = judge(answer, asked, deps.rule);
      switch (verdict.kind) {
        case 'redirect':
          answer.cancel();
          url = verdict.url;
          continue;
        case 'restart': {
          const problem = await written(() => part.empty());
          if (problem) {
            answer.cancel();
            return problem;
          }
          deps.progress(0);
          return readBody(answer, part, model.sizeBytes, attempt);
        }
        case 'append':
          return readBody(answer, part, verdict.end, attempt);
        case 'whole':
          answer.cancel();
          return WHOLE;
        case 'again':
          answer.cancel();
          return AGAIN;
        case 'retry':
          answer.cancel();
          return RETRY;
        case 'fail':
          answer.cancel();
          return failed(verdict.reason);
      }
    }
  }

  async function fetchInto(part: PartFile, url: string): Promise<DownloadEnd> {
    deps.progress(part.bytes);
    const missing = model.sizeBytes - part.bytes;
    if (missing > 0 && !enoughSpace(deps.freeBytes?.(files.folder), missing)) {
      return failed('space');
    }
    let idle = 0;
    while (part.bytes < model.sizeBytes) {
      const before = part.bytes;
      // One controller a try: whatever the try leaves open is let go when it ends.
      const attempt = new AbortController();
      const stop = (): void => attempt.abort();
      signal.addEventListener('abort', stop);
      let end: TryEnd;
      try {
        end = await oneTry(part, url, attempt.signal);
      } finally {
        signal.removeEventListener('abort', stop);
        attempt.abort();
      }
      if (signal.aborted) {
        return STOPPED;
      }
      if (end.kind === 'whole') {
        break;
      }
      if (end.kind === 'failed') {
        return end;
      }
      if (end.kind === 'more') {
        idle = 0;
        continue;
      }
      // A try that brought new bytes earns the next one; a few in a row that bring nothing end the download.
      idle = part.bytes > before ? 0 : idle + 1;
      const wait = nextWait(idle);
      if (wait === null) {
        return failed('network');
      }
      if (end.kind === 'retry') {
        await sleep(wait, signal, timers);
        if (signal.aborted) {
          return STOPPED;
        }
      }
    }
    const problem = await written(() => part.sync());
    return problem ?? WHOLE;
  }

  let part: PartFile;
  try {
    part = await files.openPart();
  } catch (error) {
    return signal.aborted ? STOPPED : failed(diskFailure(codeOf(error)));
  }
  try {
    return await fetchInto(part, pinned);
  } catch (error) {
    // Nothing above throws on purpose. Should something, the part is kept and the download says so.
    console.error('Oriel: a download stopped unexpectedly.', codeOf(error) ?? 'no code');
    return signal.aborted ? STOPPED : failed('network');
  } finally {
    await part.close().catch(() => undefined);
  }
}
