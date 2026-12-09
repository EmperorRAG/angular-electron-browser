/**
 * Main's side of the engine view: what the service asks the engine, and what main believes of the answer.
 *
 * Pure: the view comes in as an `EngineLink` (`engine-view.ts`), the binary and a pair's files as functions.
 *
 * - A link is opened at the first translation, within `ENGINE_START_MS`: `start` with the checked binary,
 *   then `ready` within `ENGINE_START_MS` again. A pair is loaded at its first use on that link: its files,
 *   `load`, then `loaded` within `ENGINE_LOAD_MS`.
 * - One batch at a time, in the order they were asked for, under an id that only grows. A batch that breaks a
 *   limit of `engine-protocol.ts` is refused before anything is sent.
 * - The view is hostile. Every message goes through `isFromEngine`, and at any moment exactly one message is
 *   awaited: `ready`, a pair's `loaded`, or the `translated` of the one batch out, which must carry as many
 *   texts as were sent, each within `maxAnswerLength` of its source. Anything else, a `failed`, a time limit
 *   passed or the view's process gone ends the link.
 * - A view that fails answers `engine` to one call alone: the one whose start, load or batch was out. The
 *   calls that only waited are not answered; they go to the next view, in their order, each with limits of
 *   its own. A call is given to `MAX_VIEWS_PER_CALL` views at most, and then answers `engine`, so that a view
 *   that can never start holds no call for ever.
 * - Only the bytes that were meant cross the port: a view into a larger buffer is copied (`exactBytes`).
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

/**
 * How many views a call is given to: the one it starts on, and one more after a view has failed under it
 * while it waited. After that it answers `engine`.
 */
export const MAX_VIEWS_PER_CALL = 2;

/**
 * `bytes` as a view of a buffer of exactly its own size. A typed array crosses a port with the whole buffer it
 * looks into, and a small Node `Buffer` looks into a shared pool: such a view is copied, so that nothing of
 * main's but these bytes is sent.
 */
export function exactBytes(bytes: Uint8Array): Uint8Array {
  return bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength &&
    bytes.buffer instanceof ArrayBuffer
    ? bytes
    : new Uint8Array(bytes);
}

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
  /** The call this start, load or batch was sent for. */
  readonly call: Call;
}

/** One `translate`, from the moment it is asked until it is answered. */
interface Call {
  readonly from: string;
  readonly to: string;
  readonly pair: string;
  readonly texts: readonly string[];
  readonly html: boolean;
  /** Views that failed while the call waited, under another call's work or between its own steps. */
  failedUnder: number;
  answered: boolean;
  answer(value: EngineAnswer): void;
}

export function createEngineClient(deps: EngineClientDeps): EngineClient {
  const { timers } = deps;
  let live: Live | null = null;
  let nextId = 1;
  let queue: Promise<void> = Promise.resolve();
  /** Calls asked and not yet run to their end. */
  let pending = 0;
  let idle: unknown = null;
  let closed = false;
  /** The calls not yet answered. */
  const unanswered = new Set<Call>();

  /**
   * A view failed with the work of `owner` out, or of nobody. Every other call has waited through one more
   * failed view; one that has had its share answers `engine` now.
   */
  function viewFailed(owner: Call | null): void {
    for (const call of [...unanswered]) {
      if (call === owner) {
        continue;
      }
      call.failedUnder += 1;
      if (call.failedUnder >= MAX_VIEWS_PER_CALL) {
        call.answer(ENGINE);
      }
    }
  }

  /**
   * Ends `target`. `failed`: it broke the rules or died, which is held against the call whose work was out
   * (`owner`, or else the one awaiting an answer) and against nobody else.
   */
  function end(target: Live, failed: boolean, owner: Call | null = null): void {
    if (target.ended) {
      return;
    }
    target.ended = true;
    if (live === target) {
      live = null;
    }
    const awaiting = target.awaiting;
    target.awaiting = null;
    if (failed) {
      viewFailed(owner ?? awaiting?.call ?? null);
    }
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

  /**
   * Sends `message` for `call` and waits for the one answer `wanted` takes, for `ms` at most. `null`: the link
   * ended.
   */
  function ask(
    target: Live,
    message: ToEngine,
    wanted: (answer: FromEngine) => boolean,
    ms: number,
    call: Call,
  ): Promise<FromEngine | null> {
    return new Promise((settle) => {
      if (target.ended) {
        settle(null);
        return;
      }
      const timer = timers.setTimeout(() => {
        end(target, true);
      }, ms);
      target.awaiting = { wanted, settle, timer, call };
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

  /**
   * A new link with the engine started on it, for `call`, or `null`. Every way it fails is a failed view, held
   * against `call` alone.
   */
  async function open(call: Call): Promise<Live | null> {
    let wasm: Uint8Array | null;
    try {
      wasm = await deps.wasm();
    } catch {
      viewFailed(call);
      return null;
    }
    const link = await openView();
    if (link === null) {
      viewFailed(call);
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
      { type: 'start', wasm: wasm === null ? null : exactBytes(wasm) },
      (answer) => answer.type === 'ready',
      ENGINE_START_MS,
      call,
    );
    return ready === null ? null : target;
  }

  /**
   * Takes `call` through a view: the pair's files, a view started for it if none is open, the pair loaded if
   * the view lacks it, and its batch. A call that was answered meanwhile (its signal, `close()`, or its share
   * of failed views) goes no further, and what this answers for it is dropped.
   */
  async function run(call: Call): Promise<EngineAnswer> {
    // Each round past the first follows a view that failed under the call, which counts towards its share:
    // there are never more rounds than that.
    for (let round = 0; round <= MAX_VIEWS_PER_CALL; round += 1) {
      if (call.answered) {
        return STOPPED;
      }
      let files: PairFiles | null = null;
      if (live === null || !live.loaded.has(call.pair)) {
        try {
          files = await deps.files(call.from);
        } catch {
          files = null;
        }
        if (call.answered) {
          return STOPPED;
        }
        if (files === null) {
          return FILES;
        }
      }
      const target = live ?? (await open(call));
      if (call.answered) {
        return STOPPED;
      }
      if (target === null) {
        // Its own start failed.
        return ENGINE;
      }
      if (target.ended) {
        // The view failed under it, between its steps: the next view.
        continue;
      }
      if (!target.loaded.has(call.pair)) {
        if (files === null) {
          continue;
        }
        const loaded = await ask(
          target,
          {
            type: 'load',
            pair: call.pair,
            from: call.from,
            to: call.to,
            model: exactBytes(files.model),
            lex: exactBytes(files.lex),
            vocab: exactBytes(files.vocab),
          },
          (answer) => answer.type === 'loaded' && answer.pair === call.pair,
          ENGINE_LOAD_MS,
          call,
        );
        if (loaded === null) {
          // Its own load failed.
          return ENGINE;
        }
        target.loaded.add(call.pair);
        if (call.answered) {
          return STOPPED;
        }
        if (target.ended) {
          continue;
        }
      }
      const id = nextId;
      nextId += 1;
      const answer = await ask(
        target,
        { type: 'translate', id, pair: call.pair, html: call.html, texts: call.texts },
        (message) => message.type === 'translated' && message.id === id,
        ENGINE_BATCH_MS,
        call,
      );
      if (answer === null || answer.type !== 'translated') {
        // Its own batch was out when the view failed.
        return ENGINE;
      }
      const { texts } = answer;
      const held =
        texts.length === call.texts.length &&
        texts.every((text, i) => text.length <= maxAnswerLength(call.texts[i]?.length ?? 0));
      if (!held) {
        end(target, true, call);
        return ENGINE;
      }
      return { ok: true, texts };
    }
    return ENGINE;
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
        const aborted = (): void => {
          call.answer(STOPPED);
        };
        const call: Call = {
          from,
          to,
          pair,
          texts: copy,
          html,
          failedUnder: 0,
          answered: false,
          answer(value) {
            if (call.answered) {
              return;
            }
            call.answered = true;
            unanswered.delete(call);
            signal.removeEventListener('abort', aborted);
            resolve(value);
          },
        };
        signal.addEventListener('abort', aborted, { once: true });
        unanswered.add(call);
        pending += 1;
        clearIdle();
        queue = queue
          .then(() => run(call))
          .catch(() => ENGINE)
          .then((value) => {
            call.answer(value);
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
      for (const call of [...unanswered]) {
        call.answer(STOPPED);
      }
    },
  };
}
