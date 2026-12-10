/**
 * What main and the reader's page say to each other over their port: the messages, and the limits both ends
 * hold them to. It imports nothing. The port reaches the page as the engine's does (`ENGINE_PORT_CHANNEL`).
 */

/** A picture's bytes, at most, and its sides and pixels as its header gives them. */
export const MAX_PICTURE_BYTES = 16 * 1024 * 1024;
export const MAX_PICTURE_SIDE = 8_192;
export const MAX_PICTURE_PIXELS = 16_000_000;
/** The longer side the reader works on: a larger picture is made smaller first. */
export const READER_SIDE = 2_048;
/** Lines of one picture, and the characters of one line. */
export const MAX_READ_LINES = 32;
export const MAX_READ_LINE_LENGTH = 200;
/** One file of a reader, and the reader's binary. */
export const MAX_READER_FILE_BYTES = 256 * 1024 * 1024;
export const MAX_READER_BINARY_BYTES = 64 * 1024 * 1024;

/** How long main waits: for a start, a load, one picture; and when an idle view is ended. */
export const READER_START_MS = 60_000;
export const READER_LOAD_MS = 180_000;
export const READER_READ_MS = 240_000;
export const READER_IDLE_MS = 5 * 60_000;

/** The kinds of picture the reader is given. */
export type PictureMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

/**
 * The size a picture of `width` by `height` is read at: the same, or smaller so that no side passes `side`. Both
 * ends keep to it: the reader decodes a picture to this size and answers in it, and main takes a `read` only in
 * the size that the header of the picture it sent gives through this.
 */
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

/** One region of text: a box in the pixels of the answer's width and height, whole numbers, and its text. */
export interface ReadLine {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly text: string;
}

export type ToReader =
  /** `null`: the reader that answers by rule. */
  | { readonly type: 'start'; readonly wasm: Uint8Array | null }
  | {
      readonly type: 'load';
      readonly from: string;
      readonly detector: Uint8Array;
      readonly encoder: Uint8Array;
      readonly decoder: Uint8Array;
      readonly vocab: Uint8Array;
    }
  | {
      readonly type: 'read';
      readonly id: number;
      readonly from: string;
      readonly mime: PictureMime;
      readonly bytes: Uint8Array;
    }
  | { readonly type: 'drop'; readonly from: string };

export type FromReader =
  | { readonly type: 'ready' }
  | { readonly type: 'loaded'; readonly from: string }
  /** The lines in reading order. `width` and `height`: the picture as the reader saw it. */
  | {
      readonly type: 'read';
      readonly id: number;
      readonly width: number;
      readonly height: number;
      readonly lines: readonly ReadLine[];
    }
  /** This picture cannot be read (no picture, or too large): the reader goes on. */
  | { readonly type: 'unreadable'; readonly id: number }
  | {
      readonly type: 'failed';
      readonly what: 'start' | 'load' | 'read';
      readonly id: number | null;
      readonly from: string | null;
    };

// ---------------------------------------------------------------------------------------------------------
// The guards. Each end reads a message through one of these before it reads a field: a message is exactly one
// of the shapes above, every key present and no other, every size within its limit, or it is dropped. They
// are made as the engine's are (`engine-protocol.ts`); this file imports nothing, so it holds its own.

/** A language: a primary subtag in lower case. */
const LANGUAGE = /^[a-z]{2,3}$/;

const MIMES: ReadonlySet<unknown> = new Set<PictureMime>([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const FAILED_WHAT: ReadonlySet<unknown> = new Set(['start', 'load', 'read']);

/**
 * An object to read keys of. Refusing an array here decides nothing on its own: `hasOnly` refuses every array
 * as well, by the own `length` no array can be without. It stays so that no key of an array is ever read as a
 * message's.
 */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Exactly these keys, each present: a message carries nothing that is not named here. */
function hasOnly(value: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean {
  const own = Reflect.ownKeys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

/** A whole number of at least `min` and at most `max` that a double holds exactly. */
function isWhole(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

/** An id: a whole number that is not negative. */
function isId(value: unknown): value is number {
  return isWhole(value, 0, Number.MAX_SAFE_INTEGER);
}

function isLanguage(value: unknown): value is string {
  return typeof value === 'string' && LANGUAGE.test(value);
}

/**
 * Bytes: a `Uint8Array` (a Node `Buffer` is one), not a look-alike, an array of numbers or another view, of at
 * most `max` bytes.
 */
function isBytes(value: unknown, max: number): value is Uint8Array {
  return value instanceof Uint8Array && value.byteLength <= max;
}

/**
 * One line of an answer: a box of four whole numbers inside `width` by `height`, each side at least 1, and a
 * string of at most `MAX_READ_LINE_LENGTH` characters. The page cuts a longer text before it sends it.
 */
function isLine(value: unknown, width: number, height: number): value is ReadLine {
  if (!isRecord(value) || !hasOnly(value, ['x', 'y', 'w', 'h', 'text'])) {
    return false;
  }
  const { x, y, w, h, text } = value;
  return (
    isWhole(x, 0, width - 1) &&
    isWhole(y, 0, height - 1) &&
    isWhole(w, 1, width - x) &&
    isWhole(h, 1, height - y) &&
    typeof text === 'string' &&
    text.length <= MAX_READ_LINE_LENGTH
  );
}

/**
 * A plain array of at most `MAX_READ_LINES` lines inside `width` by `height`: no hole, and nothing on it but
 * its elements.
 */
function isLines(value: unknown, width: number, height: number): value is readonly ReadLine[] {
  if (!Array.isArray(value) || value.length > MAX_READ_LINES) {
    return false;
  }
  if (Reflect.ownKeys(value).length !== value.length + 1) {
    // An array's own keys are its indices and `length`: anything else rides on it.
    return false;
  }
  for (let i = 0; i < value.length; i++) {
    if (!Object.hasOwn(value, i) || !isLine(value[i], width, height)) {
      return false;
    }
  }
  return true;
}

/** Whether `value` is a message main may send to the reader. The reader reads nothing of one that is not. */
export function isToReader(value: unknown): value is ToReader {
  if (!isRecord(value)) {
    return false;
  }
  switch (value['type']) {
    case 'start':
      return (
        hasOnly(value, ['type', 'wasm']) &&
        (value['wasm'] === null || isBytes(value['wasm'], MAX_READER_BINARY_BYTES))
      );
    case 'load':
      return (
        hasOnly(value, ['type', 'from', 'detector', 'encoder', 'decoder', 'vocab']) &&
        isLanguage(value['from']) &&
        isBytes(value['detector'], MAX_READER_FILE_BYTES) &&
        isBytes(value['encoder'], MAX_READER_FILE_BYTES) &&
        isBytes(value['decoder'], MAX_READER_FILE_BYTES) &&
        isBytes(value['vocab'], MAX_READER_FILE_BYTES)
      );
    case 'read':
      return (
        hasOnly(value, ['type', 'id', 'from', 'mime', 'bytes']) &&
        isId(value['id']) &&
        isLanguage(value['from']) &&
        MIMES.has(value['mime']) &&
        isBytes(value['bytes'], MAX_PICTURE_BYTES)
      );
    case 'drop':
      return hasOnly(value, ['type', 'from']) && isLanguage(value['from']);
    default:
      return false;
  }
}

/**
 * Whether `value` is a message the reader may send to main. Main reads nothing of one that is not. A `read`
 * is held here to the limits every answer keeps: its sides `READER_SIDE` at most, its boxes inside them; the
 * client holds it to its own request.
 */
export function isFromReader(value: unknown): value is FromReader {
  if (!isRecord(value)) {
    return false;
  }
  switch (value['type']) {
    case 'ready':
      return hasOnly(value, ['type']);
    case 'loaded':
      return hasOnly(value, ['type', 'from']) && isLanguage(value['from']);
    case 'read': {
      if (!hasOnly(value, ['type', 'id', 'width', 'height', 'lines'])) {
        return false;
      }
      const { id, width, height, lines } = value;
      return (
        isId(id) &&
        isWhole(width, 1, READER_SIDE) &&
        isWhole(height, 1, READER_SIDE) &&
        isLines(lines, width, height)
      );
    }
    case 'unreadable':
      return hasOnly(value, ['type', 'id']) && isId(value['id']);
    case 'failed':
      return (
        hasOnly(value, ['type', 'what', 'id', 'from']) &&
        FAILED_WHAT.has(value['what']) &&
        (value['id'] === null || isId(value['id'])) &&
        (value['from'] === null || isLanguage(value['from']))
      );
    default:
      return false;
  }
}
