/**
 * The extensions' part of the packaging check's smoke start (`ORIEL_SMOKE=1`), after the picture reader's. It
 * proves that an extension's host starts from the files inside the archive, by starting it the way the service
 * does, and says so in a line on stdout:
 *
 * - `oriel:smoke:extension-ok`: the built-in `claude`'s files were read from the archive and found to be the ones
 *   its index pins, a host view opened in its own session with them, took `start` (from the manifest, granted
 *   nothing) and answered `ready`, read through `isFromHost`. Then the view is ended.
 * - `oriel:smoke:extension-failed <step> <times>` otherwise, where the step is one of `ExtensionSmokeFailure`:
 *   Oriel's own word, never anything the host said, and the times are those of the steps that ended
 *   (`files 3 view 640 ready 310`).
 *
 * And in notes for stderr: `oriel:smoke:extension-times files <ms> view <ms> ready <ms>`, always, and
 * `oriel:smoke:extension view <errno> <CODE>` when the view did not open (`refusalOf`).
 *
 * One limit lies over the whole start, from reading the files to `ready`: `HOST_LIMITS.startMs`. It never turns
 * the extension on and never touches `extensions.json`: it starts a host and nothing else.
 *
 * Pure: the files, the view, the clock and the timers come in as `deps`. It never imports `electron`.
 */
import { HOST_LIMITS, isFromHost } from '../../extension-host/ext-protocol';
import type { Timers } from '../ipc/throttle';
import { refusalOf, type TranslationSmoke } from '../translation/translation-smoke';
import type { HostLink, HostStart, ServedFiles } from './types';

export const SMOKE_EXTENSION_OK = 'oriel:smoke:extension-ok';
export const SMOKE_EXTENSION_FAILED = 'oriel:smoke:extension-failed';
export const SMOKE_EXTENSION_TIMES = 'oriel:smoke:extension-times';
export const SMOKE_EXTENSION_VIEW = 'oriel:smoke:extension view';

/** The built-in the smoke start starts. */
export const SMOKE_EXTENSION = 'claude';

/**
 * Which step of the host's start failed:
 *
 * - `files`: there is no such built-in, or its files are not as its index pins them, or not read within the limit;
 * - `view`: the view did not open: `open()` rejected;
 * - `slow`: the limit passed while the view was still opening;
 * - `start`: `start` could not be sent over the port;
 * - `refused`: the host answered something that is not `ready`: a `failed`, a port, or what the guard drops;
 * - `gone`: the host's process ended before it answered;
 * - `timeout`: no answer to `start` within the limit.
 */
export type ExtensionSmokeFailure =
  'files' | 'view' | 'slow' | 'start' | 'refused' | 'gone' | 'timeout';

/** How long each step took, in whole milliseconds. A step that did not end has none. */
export interface ExtensionSmokeTimes {
  /** Reading the files, until `files()` settled. */
  readonly files?: number;
  /** Opening the view, until `open()` settled. */
  readonly view?: number;
  /** From `start` to the host's first answer. */
  readonly ready?: number;
}

export interface ExtensionSmokeResult {
  readonly failure: ExtensionSmokeFailure | null;
  readonly times: ExtensionSmokeTimes;
  /** When `open()` rejected: the error's number and name (`-6 ERR_FILE_NOT_FOUND`), or `unknown`. */
  readonly refusal: string | null;
}

export interface ExtensionSmokeDeps {
  /** What `start` tells the host: the built-in's manifest, granted nothing. `null`: there is no such built-in. */
  readonly start: HostStart | null;
  /** Its files, each held to the index's pin (`readBuiltInFiles`); `null` when any is not. */
  readonly files: () => Promise<ServedFiles | null>;
  /** Opens its host view on those bytes: `openExtensionHost`. */
  readonly open: (files: ServedFiles) => Promise<HostLink>;
  /** A clock in milliseconds, for the times of the steps. */
  readonly now: () => number;
  readonly timers: Timers;
  /** The start's limit. `HOST_LIMITS.startMs` unless a test names another. */
  readonly limitMs?: number;
}

/** Ends a host's view, which may be gone already. */
function endLink(link: HostLink): void {
  try {
    link.end();
  } catch {
    // Already gone.
  }
}

/**
 * Starts the host once and ends its view again. Its `failure` is `null` when the host said `ready` to `start`
 * within the limit, and otherwise the step that failed. Never rejects.
 */
export function startExtensionOnce(deps: ExtensionSmokeDeps): Promise<ExtensionSmokeResult> {
  return new Promise((resolve) => {
    let step: 'files' | 'view' | 'answer' = 'files';
    let link: HostLink | null = null;
    let settled = false;
    let refusal: string | null = null;
    const times: { files?: number; view?: number; ready?: number } = {};
    const since = (from: number): number => Math.max(0, Math.round(deps.now() - from));
    const finish = (failure: ExtensionSmokeFailure | null): void => {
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
      finish(step === 'files' ? 'files' : step === 'view' ? 'slow' : 'timeout');
    }, deps.limitMs ?? HOST_LIMITS.startMs);

    void (async () => {
      const { start } = deps;
      if (start === null) {
        finish('files');
        return;
      }
      const reading = deps.now();
      let files: ServedFiles | null;
      try {
        files = await deps.files();
      } catch {
        files = null;
      }
      if (settled) {
        return;
      }
      times.files = since(reading);
      if (files === null) {
        finish('files');
        return;
      }
      step = 'view';
      const opening = deps.now();
      let opened: HostLink;
      try {
        opened = await deps.open(files);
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
      opened.listen((data, ports) => {
        if (!settled) {
          times.ready = since(starting);
        }
        finish(ports === 0 && isFromHost(data) && data.type === 'ready' ? null : 'refused');
      });
      void opened.gone.then(() => {
        finish('gone');
      });
      try {
        opened.post({ type: 'start', extension: start });
      } catch {
        finish('start');
      }
    })();
  });
}

/** The steps' times in their order, `files 3 view 640 ready 310`, leaving out a step that did not end. */
function stepsOf(times: ExtensionSmokeTimes): string {
  return (['files', 'view', 'ready'] as const)
    .flatMap((name) => {
      const ms = times[name];
      return ms === undefined ? [] : [`${name} ${ms}`];
    })
    .join(' ');
}

/** The extension's line of the smoke start, and the notes that say why. Never rejects. */
export async function smokeExtension(deps: ExtensionSmokeDeps): Promise<TranslationSmoke> {
  const start = await startExtensionOnce(deps);
  const steps = stepsOf(start.times);
  return {
    lines: [
      start.failure === null
        ? SMOKE_EXTENSION_OK
        : [SMOKE_EXTENSION_FAILED, start.failure, ...(steps === '' ? [] : [steps])].join(' '),
    ],
    notes: [
      ...(start.refusal === null ? [] : [`${SMOKE_EXTENSION_VIEW} ${start.refusal}`]),
      steps === '' ? SMOKE_EXTENSION_TIMES : `${SMOKE_EXTENSION_TIMES} ${steps}`,
    ],
  };
}
