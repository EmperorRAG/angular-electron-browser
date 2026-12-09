/**
 * The reader page's rules, without the page: every message from main read through `isToReader`, one piece of
 * work at a time in the order they came, and exactly one answer for each `start`, `load` and `read`: none for
 * a `drop`, and nothing unasked, since main's client waits for one message at a time and ends the view on any
 * other. What reads (ONNX Runtime with the real models, or the reader that answers by rule) and what decodes a
 * picture are passed in, so that a spec drives this with fakes.
 *
 * A picture's header is read before anything decodes it (`pictureSize`): a picture whose header names another
 * kind than main said, or more sides or pixels than the limits, is `unreadable`, and so is one that does not
 * decode. It is decoded straight to a size inside `READER_SIDE`, and the lines that come back are held to the
 * port's limits here, so that every answer passes `isFromReader`.
 *
 * A failure is answered with what failed, the picture's id and the language, and never with a text: neither of
 * a picture nor of the reader. Nothing here logs, and nothing here keeps a reader's files once they are loaded.
 */
import type { ReaderBackend, ReaderImage } from './reader-backend';
import { pictureSize } from './picture-header';
import {
  type FromReader,
  isToReader,
  MAX_PICTURE_PIXELS,
  MAX_PICTURE_SIDE,
  MAX_READ_LINE_LENGTH,
  MAX_READ_LINES,
  type PictureMime,
  type ReadLine,
  READER_SIDE,
  type ToReader,
} from './reader-protocol';

/** What the page's document says it is, in `data-state`: the tests read it. */
export type ReaderState = 'starting' | 'ready' | 'failed';

export interface ReaderCoreDeps {
  /** Starts ONNX Runtime on this binary, and makes the backend that reads with it. Rejects when it cannot. */
  ort(wasm: Uint8Array): Promise<ReaderBackend>;
  /** The reader that answers by rule. */
  scripted(): ReaderBackend;
  /**
   * Decodes a picture to exactly `width` by `height` pixels. `null`, or a rejection: it does not decode.
   * Called only for a picture whose header said it is a `mime` within the limits.
   */
  decode(
    bytes: Uint8Array,
    mime: PictureMime,
    width: number,
    height: number,
  ): Promise<ReaderImage | null>;
  /** Sends a message to main, over the port. */
  post(message: FromReader): void;
  /** Marks the document with the reader's state. */
  mark(state: ReaderState): void;
}

export interface ReaderCore {
  /**
   * A message from main, as it arrived. One that is not a `ToReader` is never worked on: it is answered
   * `failed` for the kind it claims to be, when that can be told, and otherwise not at all.
   */
  heard(data: unknown): void;
}

type Load = Extract<ToReader, { readonly type: 'load' }>;
type Read = Extract<ToReader, { readonly type: 'read' }>;
type Failed = Extract<FromReader, { readonly type: 'failed' }>;

/** A language as the guards take it: `ja`. */
const LANGUAGE = /^[a-z]{2,3}$/;

const fieldOf = (value: object, key: string): unknown =>
  Object.hasOwn(value, key) ? (value as Readonly<Record<string, unknown>>)[key] : undefined;

/**
 * The failure that answers a message the guard refused, or `null` when it claims to be nothing that is
 * answered. Its id and language are kept only where they are ones the guard would take; nothing else of it
 * is read.
 */
export function refusalOf(data: unknown): Failed | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return null;
  }
  const what = fieldOf(data, 'type');
  if (what !== 'start' && what !== 'load' && what !== 'read') {
    return null;
  }
  const id = fieldOf(data, 'id');
  const from = fieldOf(data, 'from');
  return {
    type: 'failed',
    what,
    id:
      what === 'read' && typeof id === 'number' && Number.isSafeInteger(id) && id >= 0 ? id : null,
    from: what !== 'start' && typeof from === 'string' && LANGUAGE.test(from) ? from : null,
  };
}

/** The size a picture of `width` by `height` is read at: the same, or smaller so that no side passes `side`. */
export function readingSize(
  width: number,
  height: number,
  side = READER_SIDE,
): { readonly width: number; readonly height: number } {
  const longer = Math.max(width, height);
  if (longer <= side) {
    return { width, height };
  }
  const scale = side / longer;
  return {
    width: Math.min(side, Math.max(1, Math.round(width * scale))),
    height: Math.min(side, Math.max(1, Math.round(height * scale))),
  };
}

/** `text` cut to `max` characters at most, never between the two halves of one character. */
function cut(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  const end = /[\uD800-\uDBFF]/.test(text.charAt(max - 1)) ? max - 1 : max;
  return text.slice(0, end);
}

/**
 * The lines as the port takes them, whatever the backend gave: each box made whole numbers outward, each side at
 * least 1, then clipped into `width` by `height`; each text without white space at its ends and
 * `MAX_READ_LINE_LENGTH` characters at most. A line whose box is not four finite numbers, has a negative side,
 * or is nothing once clipped, and a line whose text is empty, is left out. `MAX_READ_LINES` at most, the first
 * in their order.
 */
export function fitLines(
  lines: readonly ReadLine[],
  width: number,
  height: number,
): readonly ReadLine[] {
  const fitted: ReadLine[] = [];
  for (const line of lines) {
    if (fitted.length === MAX_READ_LINES) {
      break;
    }
    const { x, y, w, h } = line;
    if (![x, y, w, h].every(Number.isFinite) || w < 0 || h < 0 || typeof line.text !== 'string') {
      continue;
    }
    const clip = (value: number, side: number): number => Math.min(Math.max(value, 0), side);
    const left = clip(Math.floor(x), width);
    const top = clip(Math.floor(y), height);
    const right = clip(Math.max(Math.ceil(x + w), Math.floor(x) + 1), width);
    const bottom = clip(Math.max(Math.ceil(y + h), Math.floor(y) + 1), height);
    const text = cut(line.text.trim(), MAX_READ_LINE_LENGTH).trim();
    if (right - left < 1 || bottom - top < 1 || text === '') {
      continue;
    }
    fitted.push({ x: left, y: top, w: right - left, h: bottom - top, text });
  }
  return fitted;
}

export function createReaderCore(deps: ReaderCoreDeps): ReaderCore {
  let phase: 'idle' | 'starting' | 'ready' | 'failed' = 'idle';
  let backend: ReaderBackend | null = null;
  /** The languages whose reader the backend holds. */
  const loaded = new Set<string>();
  /** The work, one piece at a time, in the order main sent it. */
  let line: Promise<void> = Promise.resolve();

  const queue = (work: () => Promise<void> | void): void => {
    // Each piece answers its own failures; this only keeps the line going whatever happens.
    line = line.then(work).catch(() => undefined);
  };

  const failed = (what: 'start' | 'load' | 'read', id: number | null, from: string | null): void =>
    deps.post({ type: 'failed', what, id, from });

  function start(wasm: Uint8Array | null): void {
    if (phase !== 'idle') {
      // A reader starts once. The one that runs goes on as it was.
      queue(() => failed('start', null, null));
      return;
    }
    phase = 'starting';
    deps.mark('starting');
    queue(async () => {
      let started = false;
      try {
        backend = wasm === null ? deps.scripted() : await deps.ort(wasm);
        started = await backend.start();
      } catch {
        started = false;
      }
      if (!started) {
        backend = null;
        phase = 'failed';
        deps.mark('failed');
        failed('start', null, null);
        return;
      }
      phase = 'ready';
      deps.mark('ready');
      deps.post({ type: 'ready' });
    });
  }

  function load(message: Load): void {
    const { from } = message;
    // Only the queue holds the message, and only until its turn: the page keeps no copy of the files.
    queue(async () => {
      if (backend === null) {
        failed('load', null, from);
        return;
      }
      let done = false;
      try {
        if (loaded.delete(from)) {
          await backend.drop(from);
        }
        const { detector, encoder, decoder, vocab } = message;
        done = await backend.load(from, { detector, encoder, decoder, vocab });
      } catch {
        done = false;
      }
      if (!done) {
        failed('load', null, from);
        return;
      }
      loaded.add(from);
      deps.post({ type: 'loaded', from });
    });
  }

  /** The picture decoded at its reading size, or `null` when it is no picture the reader reads. */
  async function decoded(message: Read): Promise<ReaderImage | null> {
    const size = pictureSize(message.bytes);
    if (
      size === null ||
      size.mime !== message.mime ||
      !Number.isSafeInteger(size.width) ||
      !Number.isSafeInteger(size.height) ||
      size.width < 1 ||
      size.height < 1 ||
      size.width > MAX_PICTURE_SIDE ||
      size.height > MAX_PICTURE_SIDE ||
      size.width * size.height > MAX_PICTURE_PIXELS
    ) {
      return null;
    }
    const { width, height } = readingSize(size.width, size.height);
    let image: ReaderImage | null;
    try {
      image = await deps.decode(message.bytes, message.mime, width, height);
    } catch {
      return null;
    }
    if (
      image === null ||
      image.width !== width ||
      image.height !== height ||
      image.data.length !== width * height * 4
    ) {
      return null;
    }
    return image;
  }

  function read(message: Read): void {
    queue(async () => {
      const { id, from } = message;
      if (backend === null || !loaded.has(from)) {
        failed('read', id, from);
        return;
      }
      const image = await decoded(message);
      if (image === null) {
        deps.post({ type: 'unreadable', id });
        return;
      }
      let lines: readonly ReadLine[] | null;
      try {
        lines = await backend.read(from, image);
      } catch {
        lines = null;
      }
      if (lines === null) {
        failed('read', id, from);
        return;
      }
      deps.post({
        type: 'read',
        id,
        width: image.width,
        height: image.height,
        lines: fitLines(lines, image.width, image.height),
      });
    });
  }

  function drop(from: string): void {
    queue(async () => {
      if (backend !== null && loaded.delete(from)) {
        try {
          await backend.drop(from);
        } catch {
          // The reader is gone from the list either way: a later `load` makes it again.
        }
      }
    });
  }

  return {
    heard(data) {
      if (!isToReader(data)) {
        const refusal = refusalOf(data);
        if (refusal === null) {
          return;
        }
        if (refusal.what === 'start' && phase === 'idle') {
          // The reader was asked to start in a way it cannot: it has not started, and will not.
          phase = 'failed';
          deps.mark('failed');
        }
        queue(() => deps.post(refusal));
        return;
      }
      switch (data.type) {
        case 'start':
          start(data.wasm);
          return;
        case 'load':
          load(data);
          return;
        case 'read':
          read(data);
          return;
        case 'drop':
          drop(data.from);
          return;
      }
    },
  };
}
