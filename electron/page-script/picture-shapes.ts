/**
 * The page script's shapes for pictures, which the script and main share (`PICTURE_LIMITS` too). It imports
 * nothing. The functions: `pictures(token)`, `pixels(token, id)`, `overlay(token, shown)`, `clear(token)`.
 */
export const PICTURE_LIMITS = {
  /** Pictures one `pictures` call lists, in document order. */
  aCall: 24,
  /** A picture is listed when it is shown at least this large each way, in CSS pixels. */
  shownSide: 120,
  /** And when its own pixels are at least this many each way. */
  ownSide: 160,
  /** The longer side may be this many times the shorter, at most. */
  ratio: 3,
  /** The longer side of what `pixels` hands over: a larger picture is drawn smaller. */
  side: 2_048,
  /** A `pixels` answer's data URL, in characters, at most. */
  dataLength: 24 * 1024 * 1024,
  /** A `pixels` call may take this long, in main's eyes. */
  pixelsMs: 20_000,
  /** A picture's address, in characters, at most: a longer one is not given. */
  urlLength: 4_096,
  /** Lines one overlay holds, and the characters of one line. */
  lines: 32,
  lineLength: 600,
  /** Overlays one document holds. */
  overlays: 200,
} as const;

/** One picture of the page that Oriel may try to read: an `<img>` that has loaded, or a `<canvas>`. */
export interface Picture {
  readonly id: number;
  readonly kind: 'img' | 'canvas';
  /** Where an `<img>` was loaded from (`currentSrc`), when that is an `http:` or `https:` address. */
  readonly url: string | null;
  /** The picture's own pixels. */
  readonly width: number;
  readonly height: number;
}

export interface PictureList {
  readonly pictures: readonly Picture[];
  /** The page holds more pictures than this call lists. */
  readonly more: boolean;
}

/**
 * A picture's pixels as a PNG data URL, where the page itself may read them. `tainted`: the picture is
 * another site's, and the page may not read it. `gone`: it is no longer in the page, or not the picture that
 * was listed. `empty`: it has no pixels.
 */
export type Pixels =
  | { readonly ok: true; readonly width: number; readonly height: number; readonly data: string }
  | { readonly ok: false; readonly why: 'tainted' | 'gone' | 'empty' };

/** One line of translated text: a box in the pixels of `Shown.width` by `Shown.height`. */
export interface ShownLine {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly text: string;
}

export interface Shown {
  readonly id: number;
  /** The size of the picture as the reader saw it: the boxes are in these pixels. */
  readonly width: number;
  readonly height: number;
  /** The language of the texts. */
  readonly lang: string;
  readonly lines: readonly ShownLine[];
}
