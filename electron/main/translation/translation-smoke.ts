/**
 * Translation's part of the packaging check's smoke start (`ORIEL_SMOKE=1`, which `tools/package.mjs` sets). It
 * proves that what translation reads from inside the archive can be read there, by reading it the way the app
 * does, and says so in lines on stdout:
 *
 * - `oriel:smoke:translation-ok`: the real engine started. Its binary was read from `ENGINE_BINARY_PATH` and
 *   found to be the pinned one, a view opened with the engine's preload and loaded its page and both scripts
 *   from `ENGINES_ROOT`, took `start` with that binary and answered `ready`. Then the view is ended.
 *   `oriel:smoke:translation-failed <step> <times>` otherwise, where the step is one of `EngineSmokeFailure`:
 *   Oriel's own word, never anything the view said, and the times are those of the steps that ended
 *   (`binary 12 view 640`), so that the line alone says where the start stopped and what it took until then.
 * - `oriel:smoke:page-script <bytes>`: the page script's text as `createPageSource()` reads it, by its size in
 *   UTF-8, which the packaging check holds to the staged file's. `oriel:smoke:page-script-failed` when it could
 *   not be read.
 * - `oriel:smoke:reader-ok` (`smokeReader`): the picture reader started. ONNX Runtime's binary was read from
 *   `READER_BINARY_PATH` and found to be the pinned one, a view opened in the reader's own session with the
 *   engine's preload and loaded its page, its script and ONNX Runtime's script from `ENGINES_ROOT`, took `start`
 *   with that binary and answered `ready`, which the reader's page says only once ONNX Runtime has run its
 *   self-test model. Then the view is ended. `oriel:smoke:reader-failed <step> <times>` otherwise, in the
 *   engine's words.
 *
 * And in notes for stderr, which say why:
 *
 * - `oriel:smoke:translation-times binary <ms> view <ms> ready <ms>`, and `oriel:smoke:reader-times` in the
 *   same words, always: how long each step took, in whole milliseconds. A step that did not end is left out.
 * - `oriel:smoke:translation view <errno> <CODE>` (`oriel:smoke:reader view` for the reader's) when the view did
 *   not open, from the error's number and name (`-6 ERR_FILE_NOT_FOUND`), or `unknown`. Nothing else of the
 *   error is repeated.
 *
 * Each start as a whole, from reading the binary to `ready`, has its protocol's limit for a start
 * (`ENGINE_START_MS`, `READER_START_MS`). The clients give the view's opening that limit and the answer that
 * limit again; the smoke start gives both together one, so a view that never answers fails with its line. The
 * translation's part runs after the rest of the smoke start, and the reader's after the engine's view has ended,
 * so that nothing else starts beside either.
 *
 * Pure: the binaries, the views, the page script, the clock and the timers come in as `deps`. It never imports
 * `electron`.
 */
import { ENGINE_START_MS, isFromEngine } from '../../engines/engine-protocol';
import { isFromReader, READER_START_MS } from '../../engines/reader-protocol';
import type { Timers } from '../ipc/throttle';
import type { ReaderLink } from './pictures/types';
import type { EngineLink } from './types';

export const SMOKE_TRANSLATION_OK = 'oriel:smoke:translation-ok';
export const SMOKE_TRANSLATION_FAILED = 'oriel:smoke:translation-failed';
export const SMOKE_PAGE_SCRIPT = 'oriel:smoke:page-script';
export const SMOKE_PAGE_SCRIPT_FAILED = 'oriel:smoke:page-script-failed';
export const SMOKE_TRANSLATION_TIMES = 'oriel:smoke:translation-times';
export const SMOKE_TRANSLATION_VIEW = 'oriel:smoke:translation view';
export const SMOKE_READER_OK = 'oriel:smoke:reader-ok';
export const SMOKE_READER_FAILED = 'oriel:smoke:reader-failed';
export const SMOKE_READER_TIMES = 'oriel:smoke:reader-times';
export const SMOKE_READER_VIEW = 'oriel:smoke:reader view';

/**
 * Which step of a view's start failed, the engine's or the picture reader's:
 *
 * - `binary`: the binary could not be read, is not the pinned one, or none was given, or not within the limit;
 * - `view`: the view did not open: `open()` rejected (its page did not load);
 * - `slow`: the limit passed while the view was still opening;
 * - `start`: `start` could not be sent over the port;
 * - `refused`: the view answered something that is not `ready`: a `failed`, or what the guard drops;
 * - `gone`: the view's process ended before it answered;
 * - `timeout`: no answer to `start` within the limit.
 */
export type EngineSmokeFailure =
  'binary' | 'view' | 'slow' | 'start' | 'refused' | 'gone' | 'timeout';

/** How long each step took, in whole milliseconds. A step that did not end has none. */
export interface EngineSmokeTimes {
  /** Reading the binary, until `wasm()` settled. */
  readonly binary?: number;
  /** Opening the view, until `open()` settled. */
  readonly view?: number;
  /** From `start` to the view's first answer. */
  readonly ready?: number;
}

export interface EngineSmokeResult {
  readonly failure: EngineSmokeFailure | null;
  readonly times: EngineSmokeTimes;
  /** When `open()` rejected: the error's number and name (`-6 ERR_FILE_NOT_FOUND`), or `unknown`. */
  readonly refusal: string | null;
}

export interface TranslationSmokeDeps {
  /** The real engine's binary, held to its pin: `readEngineBinary({ scripted: false })`. */
  readonly wasm: () => Promise<Uint8Array | null>;
  /** Opens an engine view and its port: `openEngineView`. */
  readonly open: () => Promise<EngineLink>;
  /** The page script's text, or `null`: `createPageSource()`. */
  readonly pageScript: () => Promise<string | null>;
  /** A clock in milliseconds, for the times of the steps. */
  readonly now: () => number;
  readonly timers: Timers;
  /** The start's limit. `ENGINE_START_MS` unless a test names another. */
  readonly limitMs?: number;
}

export interface ReaderSmokeDeps {
  /** ONNX Runtime's binary, held to its pin: `readReaderBinary({ scripted: false })`. */
  readonly wasm: () => Promise<Uint8Array | null>;
  /** Opens a picture reader view and its port: `openReaderView`. */
  readonly open: () => Promise<ReaderLink>;
  /** A clock in milliseconds, for the times of the steps. */
  readonly now: () => number;
  readonly timers: Timers;
  /** The start's limit. `READER_START_MS` unless a test names another. */
  readonly limitMs?: number;
}

/** What the smoke start prints: `lines` on stdout, `notes` on stderr. */
export interface TranslationSmoke {
  readonly lines: readonly string[];
  readonly notes: readonly string[];
}

/** A hidden view's link as its start needs it: the engine's and the reader's take the same `start`. */
interface StartLink {
  post(message: { readonly type: 'start'; readonly wasm: Uint8Array }): void;
  listen(heard: (data: unknown) => void): void;
  readonly gone: Promise<void>;
  end(): void;
}

/** What one view's start needs. */
interface StartDeps {
  readonly wasm: () => Promise<Uint8Array | null>;
  readonly open: () => Promise<StartLink>;
  /** Whether the view's first message is its `ready`, read through the view's own guard. */
  readonly isReady: (data: unknown) => boolean;
  readonly now: () => number;
  readonly timers: Timers;
  readonly limitMs: number;
}

/** The words a view's start is said in. */
interface StartWords {
  readonly ok: string;
  readonly failed: string;
  readonly times: string;
  readonly view: string;
}

const ENGINE_WORDS: StartWords = {
  ok: SMOKE_TRANSLATION_OK,
  failed: SMOKE_TRANSLATION_FAILED,
  times: SMOKE_TRANSLATION_TIMES,
  view: SMOKE_TRANSLATION_VIEW,
};

const READER_WORDS: StartWords = {
  ok: SMOKE_READER_OK,
  failed: SMOKE_READER_FAILED,
  times: SMOKE_READER_TIMES,
  view: SMOKE_READER_VIEW,
};

/** An error code as Chromium and Node name one: capitals and underscores. */
const ERROR_CODE = /^[A-Z_]{1,64}$/;

/**
 * Why `open()` rejected, in the two words that may be repeated: the error's `errno`, a whole number, and its
 * `code`, such as `-6 ERR_FILE_NOT_FOUND`. `unknown` when either is not of that kind. Nothing else of the error
 * is read: its message can hold an address.
 */
export function refusalOf(error: unknown): string {
  if (typeof error !== 'object' || error === null) {
    return 'unknown';
  }
  let errno: unknown;
  let code: unknown;
  try {
    errno = Reflect.get(error, 'errno');
    code = Reflect.get(error, 'code');
  } catch {
    return 'unknown';
  }
  // A whole number that prints as digits, never in exponent form.
  return Number.isSafeInteger(errno) && typeof code === 'string' && ERROR_CODE.test(code)
    ? `${String(errno)} ${code}`
    : 'unknown';
}

/** Ends a view, which may be gone already. */
function endLink(link: StartLink): void {
  try {
    link.end();
  } catch {
    // Already gone.
  }
}

/**
 * Starts a view once with its binary and ends the view again. Its `failure` is `null` when the view said
 * `ready` to `start` with the binary within the limit, and otherwise the step that failed. Never rejects.
 */
function startOnce(deps: StartDeps): Promise<EngineSmokeResult> {
  return new Promise((resolve) => {
    let step: 'binary' | 'view' | 'answer' = 'binary';
    let link: StartLink | null = null;
    let settled = false;
    let refusal: string | null = null;
    const times: { binary?: number; view?: number; ready?: number } = {};
    const since = (from: number): number => Math.max(0, Math.round(deps.now() - from));
    const finish = (failure: EngineSmokeFailure | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      deps.timers.clearTimeout(timer);
      if (link !== null) {
        endLink(link);
      }
      resolve({ failure, times: { ...times }, refusal });
    };
    const timer = deps.timers.setTimeout(() => {
      finish(step === 'binary' ? 'binary' : step === 'view' ? 'slow' : 'timeout');
    }, deps.limitMs);

    void (async () => {
      const reading = deps.now();
      let wasm: Uint8Array | null;
      try {
        wasm = await deps.wasm();
      } catch {
        wasm = null;
      }
      if (settled) {
        return;
      }
      times.binary = since(reading);
      // `null` would start the one that answers by rule, which proves nothing of the package.
      if (wasm === null) {
        finish('binary');
        return;
      }
      step = 'view';
      const opening = deps.now();
      let opened: StartLink;
      try {
        opened = await deps.open();
      } catch (error) {
        if (!settled) {
          times.view = since(opening);
          refusal = refusalOf(error);
          finish('view');
        }
        return;
      }
      if (settled) {
        // Opened after the limit: ended as it comes.
        endLink(opened);
        return;
      }
      times.view = since(opening);
      link = opened;
      step = 'answer';
      const starting = deps.now();
      // The first message decides. What it holds is never repeated: only whether it is `ready`.
      opened.listen((data) => {
        if (!settled) {
          times.ready = since(starting);
        }
        finish(deps.isReady(data) ? null : 'refused');
      });
      void opened.gone.then(() => {
        finish('gone');
      });
      try {
        opened.post({ type: 'start', wasm });
      } catch {
        finish('start');
      }
    })();
  });
}

/**
 * Starts the real engine once in a view of its own and ends the view again. Its `failure` is `null` when the
 * view said `ready` to `start` with the binary within the limit, and otherwise the step that failed. Never
 * rejects.
 */
export function startEngineOnce(deps: TranslationSmokeDeps): Promise<EngineSmokeResult> {
  return startOnce({
    wasm: deps.wasm,
    open: deps.open,
    isReady: (data) => isFromEngine(data) && data.type === 'ready',
    now: deps.now,
    timers: deps.timers,
    limitMs: deps.limitMs ?? ENGINE_START_MS,
  });
}

/**
 * Starts the real picture reader once in a view of its own and ends the view again, as `startEngineOnce` does
 * the engine: its `ready` stands behind ONNX Runtime's self-test. Never rejects.
 */
export function startReaderOnce(deps: ReaderSmokeDeps): Promise<EngineSmokeResult> {
  return startOnce({
    wasm: deps.wasm,
    open: deps.open,
    isReady: (data) => isFromReader(data) && data.type === 'ready',
    now: deps.now,
    timers: deps.timers,
    limitMs: deps.limitMs ?? READER_START_MS,
  });
}

/** The steps' times in their order, `binary 12 view 640 ready 310`, leaving out a step that did not end. */
export function stepsOf(times: EngineSmokeTimes): string {
  return (['binary', 'view', 'ready'] as const)
    .flatMap((name) => {
      const ms = times[name];
      return ms === undefined ? [] : [`${name} ${ms}`];
    })
    .join(' ');
}

/**
 * The note of the steps' times: `oriel:smoke:translation-times binary 12 view 640 ready 310`, or under another
 * name (`SMOKE_READER_TIMES`).
 */
export function timesNote(times: EngineSmokeTimes, name: string = SMOKE_TRANSLATION_TIMES): string {
  const steps = stepsOf(times);
  return steps === '' ? name : `${name} ${steps}`;
}

/** A start's line for stdout, and its notes for stderr. */
function startSaid(
  start: EngineSmokeResult,
  words: StartWords,
): { readonly line: string; readonly notes: readonly string[] } {
  const steps = stepsOf(start.times);
  return {
    line:
      start.failure === null
        ? words.ok
        : [words.failed, start.failure, ...(steps === '' ? [] : [steps])].join(' '),
    notes: [
      ...(start.refusal === null ? [] : [`${words.view} ${start.refusal}`]),
      timesNote(start.times, words.times),
    ],
  };
}

/**
 * The line about the page script: its size in UTF-8 as read, which is the file's, or that it could not be read.
 * Never rejects.
 */
export async function pageScriptLine(pageScript: () => Promise<string | null>): Promise<string> {
  let text: string | null;
  try {
    text = await pageScript();
  } catch {
    text = null;
  }
  return text === null
    ? SMOKE_PAGE_SCRIPT_FAILED
    : `${SMOKE_PAGE_SCRIPT} ${Buffer.byteLength(text, 'utf8')}`;
}

/**
 * Both lines of translation's part of the smoke start, the engine's first, and the notes that say why. Never
 * rejects.
 */
export async function smokeTranslation(deps: TranslationSmokeDeps): Promise<TranslationSmoke> {
  const [start, script] = await Promise.all([
    startEngineOnce(deps),
    pageScriptLine(deps.pageScript),
  ]);
  const said = startSaid(start, ENGINE_WORDS);
  return { lines: [said.line, script], notes: said.notes };
}

/**
 * The picture reader's line of the smoke start, and the notes that say why. It is started after the engine's
 * part has ended, never beside it. Never rejects.
 */
export async function smokeReader(deps: ReaderSmokeDeps): Promise<TranslationSmoke> {
  const said = startSaid(await startReaderOnce(deps), READER_WORDS);
  return { lines: [said.line], notes: said.notes };
}
