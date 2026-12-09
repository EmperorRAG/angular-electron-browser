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
