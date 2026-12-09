import { describe, expect, it } from 'vitest';
import { HEADER_SCAN_BYTES, pictureSize } from './picture-header';

const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));
const be16 = (value: number): number[] => [(value >>> 8) & 0xff, value & 0xff];
const be32 = (value: number): number[] => [
  (value >>> 24) & 0xff,
  (value >>> 16) & 0xff,
  (value >>> 8) & 0xff,
  value & 0xff,
];
const le16 = (value: number): number[] => [value & 0xff, (value >>> 8) & 0xff];
const le24 = (value: number): number[] => [
  value & 0xff,
  (value >>> 8) & 0xff,
  (value >>> 16) & 0xff,
];
const le32 = (value: number): number[] => [...le16(value & 0xffff), ...le16(value >>> 16)];
const of = (...parts: (number | readonly number[] | Uint8Array)[]): Uint8Array =>
  Uint8Array.from(parts.flatMap((part) => (typeof part === 'number' ? [part] : [...part])));

// PNG -----------------------------------------------------------------------------------------------------

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (width: number, height: number, length = 13, type = 'IHDR'): Uint8Array =>
  of(PNG_SIGNATURE, be32(length), ascii(type), be32(width), be32(height), 8, 6, 0, 0, 0, be32(0));

// JPEG ----------------------------------------------------------------------------------------------------

const segment = (code: number, body: readonly number[]): number[] => [
  0xff,
  code,
  ...be16(body.length + 2),
  ...body,
];
const APP0 = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, ...be16(72), ...be16(72), 0, 0]);
const DQT = segment(0xdb, [0, ...new Array<number>(64).fill(1)]);
const DHT = segment(0xc4, [0, ...new Array<number>(16).fill(0)]);
const sof = (code: number, width: number, height: number): number[] =>
  segment(code, [8, ...be16(height), ...be16(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const SOS = segment(0xda, [1, 1, 0, 0, 0x3f, 0]);
const jpeg = (...segments: readonly number[][]): Uint8Array =>
  of(0xff, 0xd8, ...segments, SOS, 0x12, 0x34, 0xff, 0xd9);

// WebP ----------------------------------------------------------------------------------------------------

const riff = (fourcc: string, chunk: readonly number[]): Uint8Array =>
  of(
    ascii('RIFF'),
    le32(4 + 8 + chunk.length),
    ascii('WEBP'),
    ascii(fourcc),
    le32(chunk.length),
    chunk,
  );
const vp8 = (width: number, height: number, tag = 0x10): Uint8Array =>
  riff('VP8 ', [tag, 0x02, 0x00, 0x9d, 0x01, 0x2a, ...le16(width), ...le16(height), 0, 0, 0, 0]);
const vp8l = (width: number, height: number, version = 0, signature = 0x2f): Uint8Array =>
  riff('VP8L', [
    signature,
    ...le32(((width - 1) | ((height - 1) << 14) | (version << 29)) >>> 0),
    0,
    0,
    0,
  ]);
const vp8x = (width: number, height: number): Uint8Array =>
  riff('VP8X', [0x10, 0, 0, 0, ...le24(width - 1), ...le24(height - 1)]);

// GIF -----------------------------------------------------------------------------------------------------

/** A screen, a global table of 2^(bits + 1) colours, the blocks given, an image and the trailer. */
const gif = (
  screen: readonly [number, number],
  blocks: readonly number[],
  frame: readonly [number, number, number, number] | null,
  version = 'GIF89a',
  bits = 1,
): Uint8Array =>
  of(
    ascii(version),
    le16(screen[0]),
    le16(screen[1]),
    0x80 | bits,
    0,
    0,
    new Array<number>(3 * (1 << (bits + 1))).fill(0),
    blocks,
    frame
      ? [0x2c, ...le16(frame[0]), ...le16(frame[1]), ...le16(frame[2]), ...le16(frame[3]), 0]
      : [],
    frame ? [2, 2, 0x4c, 0x01, 0] : [],
    0x3b,
  );
const GRAPHIC_CONTROL = [0x21, 0xf9, 4, 0, 0, 0, 0, 0];
const comment = (length: number): number[] => {
  const out = [0x21, 0xfe];
  for (let left = length; left > 0; left -= 255) {
    const size = Math.min(255, left);
    out.push(size, ...new Array<number>(size).fill(0x41));
  }
  out.push(0);
  return out;
};

/** Every prefix of `bytes` shorter than `whole`, as fresh arrays. */
const prefixes = (bytes: Uint8Array, whole: number): Uint8Array[] =>
  Array.from({ length: whole }, (_, length) => bytes.slice(0, length));

describe('pictureSize', () => {
  describe('PNG', () => {
    it('reads the sides from IHDR', () => {
      expect(pictureSize(png(640, 480))).toEqual({ mime: 'image/png', width: 640, height: 480 });
      expect(pictureSize(png(1, 0x7fffffff))).toEqual({
        mime: 'image/png',
        width: 1,
        height: 0x7fffffff,
      });
    });

    it('is nothing when cut short before the sides end', () => {
      for (const bytes of prefixes(png(640, 480), 24)) {
        expect(pictureSize(bytes), String(bytes.length)).toBeNull();
      }
      expect(pictureSize(png(640, 480).slice(0, 24))).toEqual({
        mime: 'image/png',
        width: 640,
        height: 480,
      });
    });

    it('is nothing when its first chunk is not a whole IHDR', () => {
      expect(pictureSize(png(640, 480, 12))).toBeNull();
      expect(pictureSize(png(640, 480, 14))).toBeNull();
      expect(pictureSize(png(640, 480, 13, 'IDAT'))).toBeNull();
      expect(pictureSize(png(640, 480, 13, 'ihdr'))).toBeNull();
    });

    it('is nothing for a side of 0 or past 2^31 - 1', () => {
      expect(pictureSize(png(0, 480))).toBeNull();
      expect(pictureSize(png(640, 0))).toBeNull();
      expect(pictureSize(png(0x80000000, 480))).toBeNull();
      expect(pictureSize(png(640, 0xffffffff))).toBeNull();
    });

    it('is nothing when one byte of the signature is wrong', () => {
      for (let index = 0; index < 8; index++) {
        const bytes = png(640, 480);
        bytes[index] = bytes[index]! ^ 0x20;
        expect(pictureSize(bytes), String(index)).toBeNull();
      }
    });
  });

  describe('JPEG', () => {
    it('reads the first start of frame after other segments', () => {
      expect(pictureSize(jpeg(APP0, DQT, sof(0xc0, 800, 600), DHT))).toEqual({
        mime: 'image/jpeg',
        width: 800,
        height: 600,
      });
    });

    it('takes every kind of frame, and no table for one', () => {
      for (const code of [
        0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
      ]) {
        expect(pictureSize(jpeg(APP0, sof(code, 12, 34))), code.toString(16)).toEqual({
          mime: 'image/jpeg',
          width: 12,
          height: 34,
        });
      }
      // DHT (C4), JPG (C8) and DAC (CC) look like frames by their number and are not: they are passed over.
      for (const code of [0xc4, 0xc8, 0xcc]) {
        const notFrame = segment(code, [8, ...be16(1), ...be16(1), 1, 1, 0x11, 0]);
        expect(pictureSize(jpeg(notFrame, sof(0xc0, 20, 10))), code.toString(16)).toEqual({
          mime: 'image/jpeg',
          width: 20,
          height: 10,
        });
      }
    });

    it('passes over fill bytes and markers that stand alone', () => {
      const bytes = of(0xff, 0xd8, APP0, 0xff, 0xff, 0xff, sof(0xc2, 300, 200), SOS);
      expect(pictureSize(bytes)).toEqual({ mime: 'image/jpeg', width: 300, height: 200 });
      expect(pictureSize(of(0xff, 0xd8, 0xff, 0xd0, 0xff, 0x01, sof(0xc0, 5, 6)))).toEqual({
        mime: 'image/jpeg',
        width: 5,
        height: 6,
      });
    });

    it('is nothing when a scan, the end or a second start comes before any frame', () => {
      expect(pictureSize(of(0xff, 0xd8, APP0, SOS, sof(0xc0, 8, 8)))).toBeNull();
      expect(pictureSize(of(0xff, 0xd8, APP0, 0xff, 0xd9, sof(0xc0, 8, 8)))).toBeNull();
      expect(pictureSize(of(0xff, 0xd8, APP0, 0xff, 0xd8, sof(0xc0, 8, 8)))).toBeNull();
      expect(pictureSize(of(0xff, 0xd8, APP0, 0xff, 0x00, sof(0xc0, 8, 8)))).toBeNull();
    });

    it('is nothing when a byte stands where a marker should', () => {
      expect(pictureSize(of(0xff, 0xd8, APP0, 0x00, sof(0xc0, 8, 8)))).toBeNull();
      expect(pictureSize(of(0xff, 0xd8, 0x12, 0x34))).toBeNull();
    });

    it('is nothing when a length lies', () => {
      // Shorter than its own two bytes.
      expect(pictureSize(of(0xff, 0xd8, 0xff, 0xe0, 0, 1, sof(0xc0, 8, 8)))).toBeNull();
      expect(pictureSize(of(0xff, 0xd8, 0xff, 0xe0, 0, 0, sof(0xc0, 8, 8)))).toBeNull();
      // Longer than the file: what it points at is past the end.
      expect(pictureSize(of(0xff, 0xd8, 0xff, 0xe0, 0x7f, 0xff, sof(0xc0, 8, 8)))).toBeNull();
      // A frame too short to hold its sides.
      expect(pictureSize(of(0xff, 0xd8, segment(0xc0, [8, 0, 1, 0, 1])))).toBeNull();
      // A length that skips into the frame's middle.
      const into = of(0xff, 0xd8, 0xff, 0xe0, 0, 6, 0, 0, 0, 0, sof(0xc0, 8, 8));
      expect(pictureSize(into)).toEqual({ mime: 'image/jpeg', width: 8, height: 8 });
      into[5] = 7;
      expect(pictureSize(into)).toBeNull();
    });

    it('is nothing for a side of 0, which the file gives later', () => {
      expect(pictureSize(jpeg(APP0, sof(0xc0, 640, 0)))).toBeNull();
      expect(pictureSize(jpeg(APP0, sof(0xc0, 0, 480)))).toBeNull();
    });

    it('is nothing when cut short before the frame ends', () => {
      const bytes = jpeg(APP0, DQT, sof(0xc0, 800, 600));
      const whole = 2 + APP0.length + DQT.length + 9;
      for (const prefix of prefixes(bytes, whole)) {
        expect(pictureSize(prefix), String(prefix.length)).toBeNull();
      }
      expect(pictureSize(bytes.slice(0, whole))).toEqual({
        mime: 'image/jpeg',
        width: 800,
        height: 600,
      });
    });

    it('looks for the frame in the first 256 KiB only', () => {
      // APP1 segments of exactly `total` bytes: the frame's sides end exactly at the limit, then one past it.
      const filler = (total: number): number[] => {
        const out: number[] = [];
        let left = total;
        while (left > 0) {
          let take = Math.min(left, 0xffff + 2);
          if (left - take > 0 && left - take < 4) take -= 4;
          out.push(0xff, 0xe1, ...be16(take - 2));
          for (let index = 4; index < take; index++) out.push(0);
          left -= take;
        }
        return out;
      };
      const frame = sof(0xc0, 4000, 3000).slice(0, 9);
      const room = HEADER_SCAN_BYTES - 2 - frame.length;
      const inside = of(0xff, 0xd8, filler(room), frame, 0, 0, 0, 0);
      expect(inside.indexOf(0xc0, HEADER_SCAN_BYTES - 9)).toBe(HEADER_SCAN_BYTES - 8);
      expect(pictureSize(inside)).toEqual({ mime: 'image/jpeg', width: 4000, height: 3000 });
      const outside = of(0xff, 0xd8, filler(room + 1), frame, 0, 0, 0, 0);
      expect(pictureSize(outside)).toBeNull();
    });
  });

  describe('WebP', () => {
    it('reads a lossy key frame', () => {
      expect(pictureSize(vp8(320, 240))).toEqual({ mime: 'image/webp', width: 320, height: 240 });
      // The two bits above the 14 scale the picture when shown: they are not its pixels.
      expect(pictureSize(vp8(0xc000 | 320, 0x4000 | 240))).toEqual({
        mime: 'image/webp',
        width: 320,
        height: 240,
      });
    });

    it('is nothing for a lossy frame that is not a key frame or lacks its start code', () => {
      expect(pictureSize(vp8(320, 240, 0x11))).toBeNull();
      for (const at of [23, 24, 25]) {
        const bytes = vp8(320, 240);
        bytes[at] = 0;
        expect(pictureSize(bytes), String(at)).toBeNull();
      }
      expect(pictureSize(vp8(0, 240))).toBeNull();
      expect(pictureSize(vp8(0x4000, 240))).toBeNull();
    });

    it('reads a lossless picture', () => {
      expect(pictureSize(vp8l(1, 1))).toEqual({ mime: 'image/webp', width: 1, height: 1 });
      expect(pictureSize(vp8l(16384, 16384))).toEqual({
        mime: 'image/webp',
        width: 16384,
        height: 16384,
      });
      expect(pictureSize(vp8l(1000, 77))).toEqual({ mime: 'image/webp', width: 1000, height: 77 });
    });

    it('is nothing for a lossless picture with another signature or version', () => {
      expect(pictureSize(vp8l(10, 10, 0, 0x2e))).toBeNull();
      expect(pictureSize(vp8l(10, 10, 1))).toBeNull();
      expect(pictureSize(vp8l(10, 10, 4))).toBeNull();
    });

    it('reads the canvas of an extended picture, 24 bits a side', () => {
      expect(pictureSize(vp8x(1, 1))).toEqual({ mime: 'image/webp', width: 1, height: 1 });
      expect(pictureSize(vp8x(0x1000000, 70000))).toEqual({
        mime: 'image/webp',
        width: 0x1000000,
        height: 70000,
      });
    });

    it('is nothing for another chunk, another form or a chunk that says it is too short', () => {
      const other = vp8(320, 240);
      other.set(ascii('VP8Y'), 12);
      expect(pictureSize(other)).toBeNull();
      const wave = vp8(320, 240);
      wave.set(ascii('WAVE'), 8);
      expect(pictureSize(wave)).toBeNull();
      const short = vp8x(10, 10);
      short.set(le32(9), 16);
      expect(pictureSize(short)).toBeNull();
      const shortLossless = vp8l(10, 10);
      shortLossless.set(le32(4), 16);
      expect(pictureSize(shortLossless)).toBeNull();
    });

    it('is nothing when cut short before the sides end', () => {
      const cases: [Uint8Array, number][] = [
        [vp8(320, 240), 30],
        [vp8l(320, 240), 25],
        [vp8x(320, 240), 30],
      ];
      for (const [bytes, whole] of cases) {
        for (const prefix of prefixes(bytes, whole)) {
          expect(pictureSize(prefix), String(prefix.length)).toBeNull();
        }
        expect(pictureSize(bytes.slice(0, whole))).toEqual({
          mime: 'image/webp',
          width: 320,
          height: 240,
        });
      }
    });
  });

  describe('GIF', () => {
    it('reads the screen when the first frame lies inside it', () => {
      expect(pictureSize(gif([500, 400], GRAPHIC_CONTROL, [10, 20, 100, 100]))).toEqual({
        mime: 'image/gif',
        width: 500,
        height: 400,
      });
      expect(pictureSize(gif([500, 400], [], [0, 0, 500, 400], 'GIF87a', 7))).toEqual({
        mime: 'image/gif',
        width: 500,
        height: 400,
      });
    });

    it('takes the first frame where it reaches past the screen', () => {
      expect(pictureSize(gif([0, 0], [], [0, 0, 300, 200]))).toEqual({
        mime: 'image/gif',
        width: 300,
        height: 200,
      });
      expect(pictureSize(gif([100, 100], GRAPHIC_CONTROL, [65535, 50, 65535, 60]))).toEqual({
        mime: 'image/gif',
        width: 131070,
        height: 110,
      });
    });

    it('reads without a global table, and past extensions of many sub-blocks', () => {
      const bytes = of(
        ascii('GIF89a'),
        le16(40),
        le16(30),
        0,
        0,
        0,
        comment(1000),
        GRAPHIC_CONTROL,
        0x2c,
        le16(0),
        le16(0),
        le16(40),
        le16(30),
        0,
      );
      expect(pictureSize(bytes)).toEqual({ mime: 'image/gif', width: 40, height: 30 });
    });

    it('is nothing without a frame, or with a frame of no pixels', () => {
      expect(pictureSize(gif([500, 400], GRAPHIC_CONTROL, null))).toBeNull();
      expect(pictureSize(gif([500, 400], [], [0, 0, 0, 100]))).toBeNull();
      expect(pictureSize(gif([500, 400], [], [0, 0, 100, 0]))).toBeNull();
      expect(pictureSize(gif([500, 400], [0x99], [0, 0, 100, 100]))).toBeNull();
    });

    it('is nothing for another version', () => {
      expect(pictureSize(gif([5, 5], [], [0, 0, 5, 5], 'GIF90a'))).toBeNull();
    });

    it('is nothing when cut short before the first frame is described', () => {
      const blocks = [...GRAPHIC_CONTROL, ...comment(300)];
      const bytes = gif([500, 400], blocks, [0, 0, 500, 400]);
      const whole = 13 + 12 + blocks.length + 9;
      expect(bytes[whole - 9]).toBe(0x2c);
      for (const prefix of prefixes(bytes, whole)) {
        expect(pictureSize(prefix), String(prefix.length)).toBeNull();
      }
      expect(pictureSize(bytes.slice(0, whole))).toEqual({
        mime: 'image/gif',
        width: 500,
        height: 400,
      });
    });

    it('looks for the first frame in the first 256 KiB only', () => {
      const head = 13 + 12;
      const at = (extension: number): Uint8Array =>
        gif([64, 64], comment(extension), [0, 0, 64, 64]);
      // A comment of n bytes in sub-blocks of 255 takes n + ceil(n / 255) + 3 bytes.
      const room = (n: number): number => head + n + Math.ceil(n / 255) + 3 + 9;
      let n = 0;
      while (room(n + 1) <= HEADER_SCAN_BYTES) n++;
      expect(room(n)).toBeLessThanOrEqual(HEADER_SCAN_BYTES);
      expect(pictureSize(at(n))).toEqual({ mime: 'image/gif', width: 64, height: 64 });
      expect(pictureSize(at(n + 255 * 2))).toBeNull();
    });
  });

  describe('everything else', () => {
    it('is nothing', () => {
      const svg = new TextEncoder().encode(
        '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>',
      );
      const avif = of(
        be32(28),
        ascii('ftypavif'),
        be32(0),
        ascii('avifmif1miaf'),
        new Array<number>(40).fill(0),
      );
      const bmp = of(
        ascii('BM'),
        le32(70),
        0,
        0,
        0,
        0,
        le32(54),
        le32(40),
        le32(4),
        le32(4),
        new Array<number>(40).fill(0),
      );
      for (const bytes of [new Uint8Array(0), svg, avif, bmp, new Uint8Array(64).fill(0xff)]) {
        expect(pictureSize(bytes)).toBeNull();
      }
    });

    it('never throws, and any size it gives is a whole positive one', () => {
      let seed = 1;
      const random = (): number => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed;
      };
      const starts = [
        png(10, 10),
        jpeg(APP0, sof(0xc0, 10, 10)),
        vp8x(10, 10),
        gif([10, 10], [], [0, 0, 10, 10]),
      ];
      for (let round = 0; round < 4000; round++) {
        const start = starts[round % starts.length]!;
        const bytes = start.slice(0, random() % (start.length + 1));
        // Flip a few bytes of a real header.
        for (let flips = random() % 4; flips > 0 && bytes.length > 0; flips--) {
          bytes[random() % bytes.length] = random() & 0xff;
        }
        const size = pictureSize(bytes);
        if (size) {
          expect(Number.isInteger(size.width) && size.width > 0).toBe(true);
          expect(Number.isInteger(size.height) && size.height > 0).toBe(true);
        }
      }
    });
  });
});
