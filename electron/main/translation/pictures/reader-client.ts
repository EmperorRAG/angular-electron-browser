/**
 * Main's side of the picture reader's view: what the pictures service asks the reader, and what main believes
 * of the answer. Made as the engine's client is (`engine-client.ts`).
 *
 * Pure: the view comes in as a `ReaderLink` (`engine-view.ts`, `openReaderView`), the binary and a language's
 * files as functions.
 *
 * - A link is opened at the first picture, within `READER_START_MS`: `start` with the checked binary, then
 *   `ready` within `READER_START_MS` again (the real reader runs its self-test first). A language's files are
 *   loaded at its first use on that link: its files, `load`, then `loaded` within `READER_LOAD_MS`.
 * - One picture at a time, first in first out, under an id that only grows. Every message goes through
 *   `isToReader` before it is sent: a picture past its limits is `picture` before anything is sent, files past
 *   theirs are `files`.
 * - The view is hostile. Every message goes through `isFromReader`, and at any moment exactly one message is
 *   awaited: `ready`, the language's `loaded`, or the `read` or `unreadable` of the one picture out, under its
 *   id. Anything else, a `failed`, a time limit passed or the view's process gone ends the link.
 * - A view that fails answers `reader` to one call alone: the one whose start, load or picture was out. The
 *   calls that only waited go to the next view, in their order, each with limits of its own. A call is given
 *   to `MAX_VIEWS_PER_READ` views at most, and then answers `reader`, so that a view that can never start
 *   holds no call for ever.
 * - `unreadable` is `picture`, and the view goes on. A `read` is held to its request: its sides must be the ones
 *   the header of the picture sent gives, made smaller by the rule the reader keeps (`readingSize`), and when
 *   main cannot read that header, or it names another kind or is past the limits, only `unreadable` is taken.
 *   The guard has held its boxes inside its sides, its lines to `MAX_READ_LINES` and each text to
 *   `MAX_READ_LINE_LENGTH`; here each text is cut of white space at its ends, and an empty one is dropped.
 * - Files that are not there are `files`, and no view is opened for them.
 * - Only the bytes that were meant cross the port: a view into a larger buffer is copied (`exactBytes`).
 * - An aborted signal answers `stopped` at once. A picture already out is still waited for, so that one
 *   picture at a time holds, and its answer is dropped.
 * - A link with nothing to do for `READER_IDLE_MS` is ended, which gives its memory back. `close()` ends
 *   everything and answers what waits `stopped`.
 */
import { pictureSize } from '../../../engines/picture-header';
import {
  type FromReader,
  isFromReader,
  isToReader,
  MAX_PICTURE_PIXELS,
  MAX_PICTURE_SIDE,
  type ReadLine,
  READER_IDLE_MS,
  READER_LOAD_MS,
  READER_READ_MS,
  READER_START_MS,
  readingSize,
  type ToReader,
} from '../../../engines/reader-protocol';
import { exactBytes } from '../engine-client';
import type {
  PictureBytes,
  ReadAnswer,
  ReaderClient,
  ReaderClientDeps,
  ReaderFiles,
  ReaderLink,
} from './types';

/**
 * How many views a call is given to: the one it starts on, and one more after a view has failed under it
 * while it waited. After that it answers `reader`.
 */
export const MAX_VIEWS_PER_READ = 2;

const READER: ReadAnswer = { ok: false, why: 'reader' };
const FILES: ReadAnswer = { ok: false, why: 'files' };
const PICTURE: ReadAnswer = { ok: false, why: 'picture' };
const STOPPED: ReadAnswer = { ok: false, why: 'stopped' };

/** One open link and what the client knows of it. */
interface Live {
  readonly link: ReaderLink;
  /** The languages this view has loaded. */
  readonly loaded: Set<string>;
  ended: boolean;
  /** The one message awaited now. Any other ends the link. */
  awaiting: Awaiting | null;
}

interface Awaiting {
  readonly wanted: (message: FromReader) => boolean;
  readonly settle: (message: FromReader | null) => void;
  readonly timer: unknown;
  /** The call this start, load or picture was sent for. */
  readonly call: Call;
}

/** One `read`, from the moment it is asked until it is answered. */
interface Call {
  readonly from: string;
  readonly picture: PictureBytes;
  /** Views that failed while the call waited, under another call's work or between its own steps. */
  failedUnder: number;
  answered: boolean;
  answer(value: ReadAnswer): void;
}

/**
 * The lines of an answer the guard took, as main keeps them: each a fresh object, its text cut of white space
 * at its ends, an empty one dropped.
 */
function heldLines(lines: readonly ReadLine[]): readonly ReadLine[] {
  const held: ReadLine[] = [];
  for (const { x, y, w, h, text } of lines) {
    const cut = text.trim();
    if (cut !== '') {
      held.push({ x, y, w, h, text: cut });
    }
  }
  return held;
}

/**
 * The sides a `read` of `picture` must have: the ones its header gives, made smaller as the reader makes them
 * (`readingSize`). `null` when no `read` is right for it, since the reader must answer `unreadable`: a header
 * main cannot read, one of another kind than `mime`, or sides or pixels past the limits.
 */
function readSides(
  picture: PictureBytes,
): { readonly width: number; readonly height: number } | null {
  const size = pictureSize(picture.bytes);
  if (
    size === null ||
    size.mime !== picture.mime ||
    size.width > MAX_PICTURE_SIDE ||
    size.height > MAX_PICTURE_SIDE ||
    size.width * size.height > MAX_PICTURE_PIXELS
  ) {
    return null;
  }
  return readingSize(size.width, size.height);
}

export function createReaderClient(deps: ReaderClientDeps): ReaderClient {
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
   * failed view; one that has had its share answers `reader` now.
   */
  function viewFailed(owner: Call | null): void {
    for (const call of [...unanswered]) {
      if (call === owner) {
        continue;
      }
      call.failedUnder += 1;
      if (call.failedUnder >= MAX_VIEWS_PER_READ) {
        call.answer(READER);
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
    if (!isFromReader(data) || awaiting === null || !awaiting.wanted(data)) {
      end(target, true);
      return;
    }
    target.awaiting = null;
    timers.clearTimeout(awaiting.timer);
    awaiting.settle(data);
  }

  /**
   * Sends `message` for `call` and waits for the one answer `wanted` takes, for `ms` at most. `null`: the link
   * ended. The message has passed `isToReader` already.
   */
  function ask(
    target: Live,
    message: ToReader,
    wanted: (answer: FromReader) => boolean,
    ms: number,
    call: Call,
  ): Promise<FromReader | null> {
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
  function openView(): Promise<ReaderLink | null> {
    return new Promise((resolve) => {
      let late = false;
      const timer = timers.setTimeout(() => {
        late = true;
        resolve(null);
      }, READER_START_MS);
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
   * A new link with the reader started on it, for `call`, or `null`. Every way it fails is a failed view, held
   * against `call` alone; a binary past its limit is one too.
   */
  async function open(call: Call): Promise<Live | null> {
    let start: ToReader;
    try {
      const wasm = await deps.wasm();
      start = { type: 'start', wasm: wasm === null ? null : exactBytes(wasm) };
    } catch {
      viewFailed(call);
      return null;
    }
    if (!isToReader(start)) {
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
      start,
      (answer) => answer.type === 'ready',
      READER_START_MS,
      call,
    );
    return ready === null ? null : target;
  }

  /** The `load` of `from`'s files, or `null` when they are not there or break a limit. */
  async function loadFor(call: Call): Promise<ToReader | null> {
    let files: ReaderFiles | null;
    try {
      files = await deps.files(call.from);
    } catch {
      files = null;
    }
    if (files === null) {
      return null;
    }
    const load: ToReader = {
      type: 'load',
      from: call.from,
      detector: exactBytes(files.detector),
      encoder: exactBytes(files.encoder),
      decoder: exactBytes(files.decoder),
      vocab: exactBytes(files.vocab),
    };
    return isToReader(load) ? load : null;
  }

  /**
   * Takes `call` through a view: the language's files, a view started for it if none is open, the language
   * loaded if the view lacks it, and its picture. A call that was answered meanwhile (its signal, `close()`, or
   * its share of failed views) goes no further, and what this answers for it is dropped.
   */
  async function run(call: Call): Promise<ReadAnswer> {
    // Each round past the first follows a view that failed under the call, which counts towards its share:
    // there are never more rounds than that.
    for (let round = 0; round <= MAX_VIEWS_PER_READ; round += 1) {
      if (call.answered) {
        return STOPPED;
      }
      let load: ToReader | null = null;
      if (live === null || !live.loaded.has(call.from)) {
        load = await loadFor(call);
        if (call.answered) {
          return STOPPED;
        }
        if (load === null) {
          return FILES;
        }
      }
      const target = live ?? (await open(call));
      if (call.answered) {
        return STOPPED;
      }
      if (target === null) {
        // Its own start failed.
        return READER;
      }
      if (target.ended) {
        // The view failed under it, between its steps: the next view.
        continue;
      }
      if (!target.loaded.has(call.from)) {
        if (load === null) {
          continue;
        }
        const loaded = await ask(
          target,
          load,
          (answer) => answer.type === 'loaded' && answer.from === call.from,
          READER_LOAD_MS,
          call,
        );
        // The files' bytes are not kept past their message.
        load = null;
        if (loaded === null) {
          // Its own load failed.
          return READER;
        }
        target.loaded.add(call.from);
        if (call.answered) {
          return STOPPED;
        }
        if (target.ended) {
          continue;
        }
      }
      const id = nextId;
      nextId += 1;
      const sides = readSides(call.picture);
      const answer = await ask(
        target,
        {
          type: 'read',
          id,
          from: call.from,
          mime: call.picture.mime,
          bytes: call.picture.bytes,
        },
        (message) =>
          (message.type === 'unreadable' && message.id === id) ||
          (message.type === 'read' &&
            message.id === id &&
            sides !== null &&
            message.width === sides.width &&
            message.height === sides.height),
        READER_READ_MS,
        call,
      );
      if (answer === null) {
        // Its own picture was out when the view failed.
        return READER;
      }
      if (answer.type === 'unreadable') {
        return PICTURE;
      }
      if (answer.type !== 'read') {
        return READER;
      }
      return {
        ok: true,
        width: answer.width,
        height: answer.height,
        lines: heldLines(answer.lines),
      };
    }
    return READER;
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
    }, READER_IDLE_MS);
  }

  return {
    read(from, picture, signal) {
      if (closed || signal.aborted) {
        return Promise.resolve(STOPPED);
      }
      if (!isToReader({ type: 'drop', from })) {
        // No language of the reader's: there are no files for it.
        return Promise.resolve(FILES);
      }
      if (!isToReader({ type: 'read', id: 0, from, mime: picture.mime, bytes: picture.bytes })) {
        return Promise.resolve(PICTURE);
      }
      const bytes = exactBytes(picture.bytes);
      return new Promise<ReadAnswer>((resolve) => {
        const aborted = (): void => {
          call.answer(STOPPED);
        };
        const call: Call = {
          from,
          picture: { mime: picture.mime, bytes },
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
          .catch(() => READER)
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
