/**
 * Translation's part of the packaging check's smoke start (`ORIEL_SMOKE=1`, which `tools/package.mjs` sets). It
 * proves that what translation reads from inside the archive can be read there, by reading it the way the app
 * does, and says so in two lines on stdout:
 *
 * - `oriel:smoke:translation-ok`: the real engine started. Its binary was read from `ENGINE_BINARY_PATH` and
 *   found to be the pinned one, a view opened with the engine's preload and loaded its page and both scripts
 *   from `ENGINES_ROOT`, took `start` with that binary and answered `ready`. Then the view is ended.
 *   `oriel:smoke:translation-failed <step>` otherwise, where the step is one of `EngineSmokeFailure`: Oriel's
 *   own word, never anything the view said.
 * - `oriel:smoke:page-script <bytes>`: the page script's text as `createPageSource()` reads it, by its size in
 *   UTF-8, which the packaging check holds to the staged file's. `oriel:smoke:page-script-failed` when it could
 *   not be read.
 *
 * And in notes for stderr, which say why:
 *
 * - `oriel:smoke:translation-times binary <ms> view <ms> ready <ms>`, always: how long each step took, in whole
 *   milliseconds. A step that did not end is left out.
 * - `oriel:smoke:translation view <errno> <CODE>` when the view did not open, from the error's number and name
 *   (`-6 ERR_FILE_NOT_FOUND`), or `oriel:smoke:translation view unknown`. Nothing else of the error is repeated.
 *
 * The start as a whole, from reading the binary to `ready`, has the protocol's limit for a start
 * (`ENGINE_START_MS`). The engine's client gives the view's opening that limit and the answer that limit again;
 * the smoke start gives both together one. It runs after the rest of the smoke start, so that nothing else
 * starts beside it.
 *
 * Pure: the binary, the view, the page script, the clock and the timers come in as `deps`. It never imports
 * `electron`.
 */
import { ENGINE_START_MS, isFromEngine } from '../../engines/engine-protocol';
import type { Timers } from '../ipc/throttle';
import type { EngineLink } from './types';

export const SMOKE_TRANSLATION_OK = 'oriel:smoke:translation-ok';
export const SMOKE_TRANSLATION_FAILED = 'oriel:smoke:translation-failed';
export const SMOKE_PAGE_SCRIPT = 'oriel:smoke:page-script';
export const SMOKE_PAGE_SCRIPT_FAILED = 'oriel:smoke:page-script-failed';
export const SMOKE_TRANSLATION_TIMES = 'oriel:smoke:translation-times';
export const SMOKE_TRANSLATION_VIEW = 'oriel:smoke:translation view';

/**
 * Which step of the engine's start failed:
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

/** What the smoke start prints: `lines` on stdout, `notes` on stderr. */
export interface TranslationSmoke {
  readonly lines: readonly string[];
  readonly notes: readonly string[];
}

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
function endLink(link: EngineLink): void {
  try {
    link.end();
  } catch {
    // Already gone.
  }
}

/**
 * Starts the real engine once in a view of its own and ends the view again. Its `failure` is `null` when the
 * view said `ready` to `start` with the binary within the limit, and otherwise the step that failed. Never
 * rejects.
 */
export function startEngineOnce(deps: TranslationSmokeDeps): Promise<EngineSmokeResult> {
  const limit = deps.limitMs ?? ENGINE_START_MS;
  return new Promise((resolve) => {
    let step: 'binary' | 'view' | 'answer' = 'binary';
    let link: EngineLink | null = null;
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
    }, limit);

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
      // `null` would start the engine that answers by rule, which proves nothing of the package.
      if (wasm === null) {
        finish('binary');
        return;
      }
      step = 'view';
      const opening = deps.now();
      let opened: EngineLink;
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
        finish(isFromEngine(data) && data.type === 'ready' ? null : 'refused');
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

/** The note of the steps' times: `oriel:smoke:translation-times binary 12 view 640 ready 310`. */
export function timesNote(times: EngineSmokeTimes): string {
  const steps = (['binary', 'view', 'ready'] as const).flatMap((name) => {
    const ms = times[name];
    return ms === undefined ? [] : [`${name} ${ms}`];
  });
  return [SMOKE_TRANSLATION_TIMES, ...steps].join(' ');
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
  return {
    lines: [
      start.failure === null
        ? SMOKE_TRANSLATION_OK
        : `${SMOKE_TRANSLATION_FAILED} ${start.failure}`,
      script,
    ],
    notes: [
      ...(start.refusal === null ? [] : [`${SMOKE_TRANSLATION_VIEW} ${start.refusal}`]),
      timesNote(start.times),
    ],
  };
}
