/**
 * Main's side of the engine view: what the service asks the engine, and what main believes of the answer.
 *
 * Pure: the view comes in as an `EngineLink` (`engine-view.ts`), the binary and a pair's files as functions.
 *
 * - A link is opened at the first translation, within `ENGINE_START_MS`: `start` with the checked binary,
 *   then `ready` within `ENGINE_START_MS` again. A pair is loaded at its first use on that link: its files, `load`, then `loaded` within
 *   `ENGINE_LOAD_MS`.
 * - One batch at a time, in the order they were asked for, under an id that only grows. A batch that breaks a
 *   limit of `engine-protocol.ts` is refused before anything is sent.
 * - The view is hostile. Every message goes through `isFromEngine`, and at any moment exactly one message is
 *   awaited: `ready`, a pair's `loaded`, or the `translated` of the one batch out, which must carry as many
 *   texts as were sent, each within `maxAnswerLength` of its source. Anything else, a `failed`, a time limit
 *   passed or the view's process gone ends the link: every call waiting then answers `engine`, and the next
 *   call opens a new link.
 * - An aborted signal answers `stopped` at once. A batch already out is still waited for, so that one batch at
 *   a time holds, and its answer is dropped.
 * - A link with nothing to do for `ENGINE_IDLE_MS` is ended. `close()` ends everything.
 */
import {
  ENGINE_BATCH_MS,
  ENGINE_IDLE_MS,
  ENGINE_LOAD_MS,
  ENGINE_START_MS,
  type FromEngine,
  isFromEngine,
  isToEngine,
  maxAnswerLength,
  pairOf,
  type ToEngine,
} from '../../engines/engine-protocol';
import type { EngineAnswer, EngineClient, EngineClientDeps, EngineLink, PairFiles } from './types';

const ENGINE: EngineAnswer = { ok: false, why: 'engine' };
const FILES: EngineAnswer = { ok: false, why: 'files' };
const STOPPED: EngineAnswer = { ok: false, why: 'stopped' };

/** One open link and what the client knows of it. */
interface Live {
  readonly link: EngineLink;
  /** The pairs this view has loaded. */
  readonly loaded: Set<string>;
  ended: boolean;
  /** The one message awaited now. Any other ends the link. */
  awaiting: Awaiting | null;
}

interface Awaiting {
  readonly wanted: (message: FromEngine) => boolean;
  readonly settle: (message: FromEngine | null) => void;
  readonly timer: unknown;
}

interface Job {
  readonly from: string;
  readonly to: string;
  readonly pair: string;
  readonly texts: readonly string[];
  readonly html: boolean;
  readonly signal: AbortSignal;
  /** How many links had failed when the call was made. */
  readonly failures: number;
}

export function createEngineClient(deps: EngineClientDeps): EngineClient {
  const { timers } = deps;
  let live: Live | null = null;
  /** Grows each time a link fails: a call made before then answers `engine`. */
  let failures = 0;
  let nextId = 1;
  let queue: Promise<void> = Promise.resolve();
  /** Calls asked and not yet run to their end. */
  let pending = 0;
  let idle: unknown = null;
  let closed = false;
  /** The answer functions of the calls not yet answered, for `close()`. */
  const unanswered = new Set<(answer: EngineAnswer) => void>();

  /** Ends `target`. `failed`: it broke the rules or died, and the calls waiting on it answer `engine`. */
  function end(target: Live, failed: boolean): void {
    if (target.ended) {
      return;
    }
    target.ended = true;
    if (live === target) {
      live = null;
    }
    if (failed) {
      failures += 1;
    }
    const awaiting = target.awaiting;
    target.awaiting = null;
    if (awaiting !== null) {
      timers.clearTimeout(awaiting.timer);
      awaiting.settle(null);
    }
    try {
      target.link.end();
    } catch {
      // Already gone.
    }
  }

  function heard(target: Live, data: unknown): void {
    if (target.ended) {
      return;
    }
    const awaiting = target.awaiting;
    if (!isFromEngine(data) || awaiting === null || !awaiting.wanted(data)) {
      end(target, true);
      return;
    }
    target.awaiting = null;
    timers.clearTimeout(awaiting.timer);
    awaiting.settle(data);
  }

  /** Sends `message` and waits for the one answer `wanted` takes, for `ms` at most. `null`: the link ended. */
  function ask(
    target: Live,
    message: ToEngine,
    wanted: (answer: FromEngine) => boolean,
    ms: number,
  ): Promise<FromEngine | null> {
    return new Promise((settle) => {
      if (target.ended) {
        settle(null);
        return;
      }
      const timer = timers.setTimeout(() => {
        end(target, true);
      }, ms);
      target.awaiting = { wanted, settle, timer };
      try {
        target.link.post(message);
      } catch {
        end(target, true);
      }
    });
  }

  /**
   * A view, opened within the start limit, or `null`. One that opens later than that is ended as it comes: a
   * view that never finishes loading must not hold every call behind it.
   */
  function openView(): Promise<EngineLink | null> {
    return new Promise((resolve) => {
      let late = false;
      const timer = timers.setTimeout(() => {
        late = true;
        resolve(null);
      }, ENGINE_START_MS);
      Promise.resolve()
        .then(() => deps.open())
        .then(
          (link) => {
            if (late) {
              try {
                link.end();
              } catch {
                // Already gone.
              }
              return;
            }
            timers.clearTimeout(timer);
            resolve(link);
          },
          () => {
            timers.clearTimeout(timer);
            resolve(null);
          },
        );
    });
  }

  /** A new link with the engine started on it, or `null`. Every way it fails counts as a failed link. */
  async function open(): Promise<Live | null> {
    let wasm: Uint8Array | null;
    try {
      wasm = await deps.wasm();
    } catch {
      failures += 1;
      return null;
    }
    const link = await openView();
    if (link === null) {
      failures += 1;
      return null;
    }
    const target: Live = { link, loaded: new Set(), ended: false, awaiting: null };
    if (closed) {
      end(target, false);
      return null;
    }
    live = target;
    link.listen((data) => {
      heard(target, data);
    });
    void link.gone.then(() => {
      end(target, true);
    });
    const ready = await ask(
      target,
      { type: 'start', wasm },
      (answer) => answer.type === 'ready',
      ENGINE_START_MS,
    );
    return ready === null ? null : target;
  }

  async function run(job: Job): Promise<EngineAnswer> {
    /** What the call answers when it may not go on: closed, its link failed, or its signal aborted. */
    const halted = (): EngineAnswer | null =>
      closed ? STOPPED : job.failures !== failures ? ENGINE : job.signal.aborted ? STOPPED : null;

    let halt = halted();
    if (halt !== null) {
      return halt;
    }
    let files: PairFiles | null = null;
    if (live === null || !live.loaded.has(job.pair)) {
      try {
        files = await deps.files(job.from);
      } catch {
        files = null;
      }
      halt = halted();
      if (halt !== null) {
        return halt;
      }
      if (files === null) {
        return FILES;
      }
    }
    const target = live ?? (await open());
    halt = halted();
    if (halt !== null) {
      return halt;
    }
    if (target === null || target.ended) {
      return ENGINE;
    }
    if (!target.loaded.has(job.pair)) {
      if (files === null) {
        return ENGINE;
      }
      const loaded = await ask(
        target,
        {
          type: 'load',
          pair: job.pair,
          from: job.from,
          to: job.to,
          model: files.model,
          lex: files.lex,
          vocab: files.vocab,
        },
        (answer) => answer.type === 'loaded' && answer.pair === job.pair,
        ENGINE_LOAD_MS,
      );
      if (loaded === null) {
        return ENGINE;
      }
      target.loaded.add(job.pair);
      halt = halted();
      if (halt !== null) {
        return halt;
      }
    }
    const id = nextId;
    nextId += 1;
    const answer = await ask(
      target,
      { type: 'translate', id, pair: job.pair, html: job.html, texts: job.texts },
      (message) => message.type === 'translated' && message.id === id,
      ENGINE_BATCH_MS,
    );
    if (answer === null || answer.type !== 'translated') {
      return ENGINE;
    }
    const { texts } = answer;
    const held =
      texts.length === job.texts.length &&
      texts.every((text, i) => text.length <= maxAnswerLength(job.texts[i]?.length ?? 0));
    if (!held) {
      end(target, true);
      return ENGINE;
    }
    return { ok: true, texts };
  }

  function clearIdle(): void {
    if (idle !== null) {
      timers.clearTimeout(idle);
      idle = null;
    }
  }

  function armIdle(): void {
    clearIdle();
    if (live === null || closed) {
      return;
    }
    idle = timers.setTimeout(() => {
      idle = null;
      // `pending` is always 0 here: a new call clears this timer in the same turn as it counts itself. The
      // check stays so that a link is never ended under a call, whatever order those two lines come to have.
      if (live !== null && pending === 0) {
        end(live, false);
      }
    }, ENGINE_IDLE_MS);
  }

  return {
    translate(from, to, texts, html, signal) {
      if (closed || signal.aborted) {
        return Promise.resolve(STOPPED);
      }
      const pair = pairOf(from, to);
      const copy = [...texts];
      if (!isToEngine({ type: 'translate', id: 0, pair, html, texts: copy })) {
        return Promise.resolve(ENGINE);
      }
      if (copy.length === 0) {
        return Promise.resolve({ ok: true, texts: [] });
      }
      return new Promise<EngineAnswer>((resolve) => {
        let answered = false;
        const answer = (value: EngineAnswer): void => {
          if (answered) {
            return;
          }
          answered = true;
          unanswered.delete(answer);
          signal.removeEventListener('abort', aborted);
          resolve(value);
        };
        const aborted = (): void => {
          answer(STOPPED);
        };
        signal.addEventListener('abort', aborted, { once: true });
        unanswered.add(answer);
        const job: Job = { from, to, pair, texts: copy, html, signal, failures };
        pending += 1;
        clearIdle();
        queue = queue
          .then(() => run(job))
          .catch(() => ENGINE)
          .then((value) => {
            answer(value);
            pending -= 1;
            if (pending === 0) {
              armIdle();
            }
          });
      });
    },

    close() {
      if (closed) {
        return;
      }
      closed = true;
      clearIdle();
      if (live !== null) {
        end(live, false);
      }
      for (const answer of [...unanswered]) {
        answer(STOPPED);
      }
    },
  };
}
