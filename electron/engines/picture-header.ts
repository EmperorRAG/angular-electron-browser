/**
 * What kind of picture some bytes are, and how large it says it is, read from its first bytes alone: PNG (its
 * `IHDR`), JPEG (its first start-of-frame), WebP (`VP8 `, `VP8L` or `VP8X`) and GIF (the larger of its screen
 * and its first frame). Everything else, SVG and AVIF included, is no picture here. The bytes are a stranger's:
 * nothing is decoded, every read is held inside them, and a header that is cut short or contradicts itself is
 * none. Main reads it of a fetched picture and the reader's page of each picture before it decodes one; each
 * holds the sides to its own limits. It imports nothing but the port's shapes.
 */
import type { PictureMime } from './reader-protocol';

export interface PictureSize {
  readonly mime: PictureMime;
  readonly width: number;
  readonly height: number;
}

/** A JPEG's frame and a GIF's first frame are looked for in this many first bytes, and no further. */
export const HEADER_SCAN_BYTES = 256 * 1024;

export function pictureSize(bytes: Uint8Array): PictureSize | null {
  const found = png(bytes) ?? jpeg(bytes) ?? webp(bytes) ?? gif(bytes);
  return found && found.width > 0 && found.height > 0 ? found : null;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function png(b: Uint8Array): PictureSize | null {
  if (!startsWith(b, 0, PNG_SIGNATURE)) return null;
  // The first chunk must be the 13 bytes of `IHDR`: width and height are its first eight.
  if (b.length < 24 || u32be(b, 8) !== 13 || !isAscii(b, 12, 'IHDR')) return null;
  const width = u32be(b, 16);
  const height = u32be(b, 20);
  // PNG's sides are at most 2^31 - 1.
  if (width > 0x7fffffff || height > 0x7fffffff) return null;
  return { mime: 'image/png', width, height };
}

/** The start-of-frame markers: every `C0` to `CF` but `C4` (tables), `C8` (reserved) and `CC` (arithmetic). */
function isStartOfFrame(code: number): boolean {
  return code >= 0xc0 && code <= 0xcf && code !== 0xc4 && code !== 0xc8 && code !== 0xcc;
}

function jpeg(b: Uint8Array): PictureSize | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const end = Math.min(b.length, HEADER_SCAN_BYTES);
  let at = 2;
  for (;;) {
    if (at >= end || b[at] !== 0xff) return null;
    // A marker may be preceded by any number of fill bytes.
    while (at < end && b[at] === 0xff) at++;
    if (at >= end) return null;
    const code = b[at];
    at++;
    // `TEM` and the restart markers stand alone.
    if (code === 0x01 || (code >= 0xd0 && code <= 0xd7)) continue;
    // A stuffed zero, a second start of image, the end of the image or a scan before any frame: no frame.
    if (code === 0x00 || code === 0xd8 || code === 0xd9 || code === 0xda) return null;
    if (at + 2 > end) return null;
    const length = u16be(b, at);
    if (length < 2) return null;
    if (isStartOfFrame(code)) {
      // Its length, the sample precision, then the height and the width. A height of 0 is given later in
      // the file (`DNL`), so the frame's size is not known from its header.
      if (length < 8 || at + 7 > end) return null;
      return { mime: 'image/jpeg', width: u16be(b, at + 5), height: u16be(b, at + 3) };
    }
    at += length;
  }
}

function webp(b: Uint8Array): PictureSize | null {
  // The RIFF header, then the first chunk's name and length: its data begins at 20.
  if (b.length < 20 || !isAscii(b, 0, 'RIFF') || !isAscii(b, 8, 'WEBP')) return null;
  const chunk = u32le(b, 16);
  if (isAscii(b, 12, 'VP8 ')) {
    // Lossy: a frame tag of three bytes whose lowest bit is 0 for a key frame, the start code, then each
    // side in 14 bits (the two bits above them scale the picture when it is shown, not its pixels).
    if (b.length < 30 || chunk < 10) return null;
    if ((b[20] & 1) !== 0 || b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { mime: 'image/webp', width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
  }
  if (isAscii(b, 12, 'VP8L')) {
    // Lossless: a signature byte, then each side less one in 14 bits, and a version of 0 in the top three.
    if (b.length < 25 || chunk < 5 || b[20] !== 0x2f) return null;
    const bits = u32le(b, 21);
    if (bits >>> 29 !== 0) return null;
    return { mime: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (isAscii(b, 12, 'VP8X')) {
    // Extended: flags and three reserved bytes, then the canvas's sides less one in 24 bits each.
    if (b.length < 30 || chunk < 10) return null;
    return { mime: 'image/webp', width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  }
  return null;
}

function gif(b: Uint8Array): PictureSize | null {
  if (b.length < 13 || !(isAscii(b, 0, 'GIF87a') || isAscii(b, 0, 'GIF89a'))) return null;
  const screenWidth = u16le(b, 6);
  const screenHeight = u16le(b, 8);
  const flags = b[10];
  const end = Math.min(b.length, HEADER_SCAN_BYTES);
  let at = 13 + ((flags & 0x80) !== 0 ? 3 * (1 << ((flags & 0x07) + 1)) : 0);
  for (;;) {
    if (at >= end) return null;
    const block = b[at];
    if (block === 0x2c) {
      // The first image's descriptor: its left, top, width and height. A decoder enlarges the screen to
      // hold a first frame that does not fit in it, so the larger of the two is the picture's size.
      if (at + 9 > end) return null;
      const left = u16le(b, at + 1);
      const top = u16le(b, at + 3);
      const width = u16le(b, at + 5);
      const height = u16le(b, at + 7);
      if (width === 0 || height === 0) return null;
      return {
        mime: 'image/gif',
        width: Math.max(screenWidth, left + width),
        height: Math.max(screenHeight, top + height),
      };
    }
    if (block !== 0x21) return null;
    // An extension: its label, then sub-blocks, each a length and that many bytes, until a length of 0.
    at += 2;
    for (;;) {
      if (at >= end) return null;
      const size = b[at];
      at += 1 + size;
      if (size === 0) break;
    }
  }
}

function startsWith(b: Uint8Array, at: number, expected: readonly number[]): boolean {
  if (b.length < at + expected.length) return false;
  return expected.every((value, index) => b[at + index] === value);
}

function isAscii(b: Uint8Array, at: number, text: string): boolean {
  if (b.length < at + text.length) return false;
  for (let index = 0; index < text.length; index++) {
    if (b[at + index] !== text.charCodeAt(index)) return false;
  }
  return true;
}

function u16be(b: Uint8Array, at: number): number {
  return (b[at] << 8) | b[at + 1];
}

function u32be(b: Uint8Array, at: number): number {
  return ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
}

function u16le(b: Uint8Array, at: number): number {
  return b[at] | (b[at + 1] << 8);
}

function u24le(b: Uint8Array, at: number): number {
  return b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
}

function u32le(b: Uint8Array, at: number): number {
  return (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
}
