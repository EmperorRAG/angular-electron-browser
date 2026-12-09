/**
 * Translation's part of the packaging check's smoke start (`ORIEL_SMOKE=1`, which `tools/package.mjs` sets). It
 * proves that what translation reads from inside the archive can be read there, by reading it the way the app
 * does, and says so in two lines:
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
 * The start as a whole, from reading the binary to `ready`, has the protocol's limit for a start
 * (`ENGINE_START_MS`). The engine's client gives the view's opening that limit and the answer that limit again;
 * the smoke start gives both together one, so that its line comes well within the app's own limit for the whole
 * smoke start.
 *
 * Pure: the binary, the view, the page script and the timers come in as `deps`. It never imports `electron`.
 */
import { ENGINE_START_MS, isFromEngine } from '../../engines/engine-protocol';
import type { Timers } from '../ipc/throttle';
import type { EngineLink } from './types';

export const SMOKE_TRANSLATION_OK = 'oriel:smoke:translation-ok';
export const SMOKE_TRANSLATION_FAILED = 'oriel:smoke:translation-failed';
export const SMOKE_PAGE_SCRIPT = 'oriel:smoke:page-script';
export const SMOKE_PAGE_SCRIPT_FAILED = 'oriel:smoke:page-script-failed';

/**
 * Which step of the engine's start failed:
 *
 * - `binary`: the binary could not be read, is not the pinned one, or none was given;
 * - `view`: the view did not open (its page did not load), or not within the limit;
 * - `start`: `start` could not be sent over the port;
 * - `refused`: the view answered something that is not `ready`: a `failed`, or what the guard drops;
 * - `gone`: the view's process ended before it answered;
 * - `timeout`: no answer within the limit.
 */
export type EngineSmokeFailure = 'binary' | 'view' | 'start' | 'refused' | 'gone' | 'timeout';

export interface TranslationSmokeDeps {
  /** The real engine's binary, held to its pin: `readEngineBinary({ scripted: false })`. */
  readonly wasm: () => Promise<Uint8Array | null>;
  /** Opens an engine view and its port: `openEngineView`. */
  readonly open: () => Promise<EngineLink>;
  /** The page script's text, or `null`: `createPageSource()`. */
  readonly pageScript: () => Promise<string | null>;
  readonly timers: Timers;
  /** The start's limit. `ENGINE_START_MS` unless a test names another. */
  readonly limitMs?: number;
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
 * Starts the real engine once in a view of its own and ends the view again. Answers `null` when the view said
 * `ready` to `start` with the binary within the limit, and otherwise the step that failed. Never rejects.
 */
export function startEngineOnce(deps: TranslationSmokeDeps): Promise<EngineSmokeFailure | null> {
  const limit = deps.limitMs ?? ENGINE_START_MS;
  return new Promise((resolve) => {
    let step: 'binary' | 'view' | 'answer' = 'binary';
    let link: EngineLink | null = null;
    let settled = false;
    const finish = (failure: EngineSmokeFailure | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      deps.timers.clearTimeout(timer);
      if (link !== null) {
        endLink(link);
      }
      resolve(failure);
    };
    const timer = deps.timers.setTimeout(() => {
      finish(step === 'answer' ? 'timeout' : step);
    }, limit);

    void (async () => {
      let wasm: Uint8Array | null;
      try {
        wasm = await deps.wasm();
      } catch {
        wasm = null;
      }
      if (settled) {
        return;
      }
      // `null` would start the engine that answers by rule, which proves nothing of the package.
      if (wasm === null) {
        finish('binary');
        return;
      }
      step = 'view';
      let opened: EngineLink;
      try {
        opened = await deps.open();
      } catch {
        finish('view');
        return;
      }
      if (settled) {
        // Opened after the limit: ended as it comes.
        endLink(opened);
        return;
      }
      link = opened;
      step = 'answer';
      // The first message decides. What it holds is never repeated: only whether it is `ready`.
      opened.listen((data) => {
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

/** The size of a text in UTF-8, as it lies in a file. */
const utf8Bytes = (text: string): number => new TextEncoder().encode(text).byteLength;

/** The line about the page script: its size as read, or that it could not be read. Never rejects. */
export async function pageScriptLine(pageScript: () => Promise<string | null>): Promise<string> {
  let text: string | null;
  try {
    text = await pageScript();
  } catch {
    text = null;
  }
  return text === null ? SMOKE_PAGE_SCRIPT_FAILED : `${SMOKE_PAGE_SCRIPT} ${utf8Bytes(text)}`;
}

/** Both lines of translation's part of the smoke start, the engine's first. Never rejects. */
export async function smokeTranslation(deps: TranslationSmokeDeps): Promise<readonly string[]> {
  const [failure, script] = await Promise.all([
    startEngineOnce(deps),
    pageScriptLine(deps.pageScript),
  ]);
  return [
    failure === null ? SMOKE_TRANSLATION_OK : `${SMOKE_TRANSLATION_FAILED} ${failure}`,
    script,
  ];
}
