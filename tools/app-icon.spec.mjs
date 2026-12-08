// The icon tool's own test: the three formats it reads and writes, on pictures made here, and the icon files
// in the repository, which must be whole, of the right sizes and drawn from the SVG as it is now.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  decodePng,
  ICNS_IMAGES,
  ICO_PNG_SIZE,
  ICO_SIZES,
  ico,
  icns,
  isPng,
  OUT,
  packChannel,
  page,
  PNG_SIZE,
  readBitmap,
  readIcns,
  readIco,
  SOURCE,
  SOURCE_RECORD,
  sourceHash,
  unpackChannel,
  unpackIcns,
} from './app-icon.mjs';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = Array.from({ length: 256 }, (_, start) => {
  let value = start;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

function crc(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function chunk(type, body) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'latin1');
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, sum]);
}

/** The predictor of a PNG line's fourth filter. */
function paeth(left, up, upLeft) {
  const estimate = left + up - upLeft;
  const byLeft = Math.abs(estimate - left);
  const byUp = Math.abs(estimate - up);
  const byUpLeft = Math.abs(estimate - upLeft);
  return byLeft <= byUp && byLeft <= byUpLeft ? left : byUp <= byUpLeft ? up : upLeft;
}

/**
 * A PNG file of these pixels. Line `y` is written with the filter `filters[y % filters.length]`: a writer may
 * choose any of the five for each line, and Chromium does.
 */
function png({ width, height, rgba }, filters = [0], header = {}) {
  const stride = width * 4;
  const lines = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const filter = filters[y % filters.length];
    lines[y * (stride + 1)] = filter;
    for (let x = 0; x < stride; x += 1) {
      const at = y * stride + x;
      const left = x >= 4 ? rgba[at - 4] : 0;
      const up = y > 0 ? rgba[at - stride] : 0;
      const upLeft = x >= 4 && y > 0 ? rgba[at - stride - 4] : 0;
      const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter];
      lines[y * (stride + 1) + 1 + x] = (rgba[at] - predicted) & 0xff;
    }
  }
  return wrap(width, height, lines, header);
}

/** A PNG file round lines that are filtered already: each a filter's number, then the bytes it left. */
function wrap(width, height, lines, header = {}) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = header.depth ?? 8;
  head[9] = header.colour ?? 6;
  head[12] = header.interlace ?? 0;
  const packed = zlib.deflateSync(Buffer.from(lines));
  // In two parts, as a writer may cut the data anywhere.
  const cut = Math.floor(packed.length / 2);
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', head),
    chunk('tEXt', Buffer.from('Comment\0not a picture', 'latin1')),
    chunk('IDAT', packed.subarray(0, cut)),
    chunk('IDAT', packed.subarray(cut)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A picture with no two lines alike: a slope of colour, an edge of half-shown pixels, and clear corners. */
function picture(size) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const at = (y * size + x) * 4;
      const corner = (x < 2 || x >= size - 2) && (y < 2 || y >= size - 2);
      const edge = x === 0 || y === 0 || x === size - 1 || y === size - 1;
      const alpha = corner ? 0 : edge ? 96 : 255;
      rgba[at] = alpha ? (x * 255) / (size - 1) : 0;
      rgba[at + 1] = alpha ? (y * 255) / (size - 1) : 0;
      rgba[at + 2] = alpha ? (x * 7 + y * 13) % 256 : 0;
      rgba[at + 3] = alpha;
    }
  }
  return { width: size, height: size, rgba };
}

const pngOf = (size) => png(picture(size), [0, 1, 2, 3, 4]);

describe('decodePng', () => {
  it.each([0, 1, 2, 3, 4])('reads the pixels of a file whose lines use filter %i', (filter) => {
    const made = picture(13);
    expect(decodePng(png(made, [filter]))).toEqual(made);
  });

  it('reads a file whose lines each use another filter, with its data in parts', () => {
    const made = picture(40);
    expect(decodePng(png(made, [4, 3, 2, 1, 0]))).toEqual(made);
  });

  // Worked out by hand from the PNG standard, not by the writer above. The fourth filter guesses a byte from
  // the one to its left, the one above and the one above left, whichever is nearest to left + above - above
  // left, and on a tie in that order. The second pixel of the second line has both ties that matter: its
  // red is as near to the byte above (80) as to the corner (100), and its green as near to the left (80) as
  // to the corner.
  it('settles a tie of the fourth filter as the standard has it: left, then above, then the corner', () => {
    const lines = [
      [0, 100, 100, 50, 255, 80, 110, 50, 255],
      [4, 10, 236, 10, 0, 1, 3, 0, 0],
    ].flat();
    expect([...decodePng(wrap(2, 2, lines)).rgba]).toEqual(
      [
        [100, 100, 50, 255, 80, 110, 50, 255],
        [110, 80, 60, 255, 81, 83, 60, 255],
      ].flat(),
    );
  });

  it('refuses what is not a PNG file', () => {
    expect(() => decodePng(Buffer.from('GIF89a, and then some more bytes'))).toThrow('not a PNG');
    expect(isPng(png(picture(4)))).toBe(true);
    expect(isPng(Buffer.from('GIF89a, and then some more bytes'))).toBe(false);
  });

  it.each([
    ['sixteen bits a channel', { depth: 16 }],
    ['no alpha', { colour: 2 }],
    ['a palette', { colour: 3 }],
    ['interlaced lines', { interlace: 1 }],
  ])('refuses a PNG file with %s', (_, header) => {
    expect(() => decodePng(png(picture(4), [0], header))).toThrow('another kind');
  });

  it('refuses a file whose data does not fit its size', () => {
    const whole = png(picture(8));
    const short = png({ ...picture(8), height: 7 });
    // The header of the one, the data of the other.
    const mixed = Buffer.concat([whole.subarray(0, 33), short.subarray(33)]);
    expect(() => decodePng(mixed)).toThrow('does not fit');
  });

  it('refuses a line with a filter that PNG does not have', () => {
    expect(() => decodePng(wrap(1, 1, [5, 0, 0, 0, 0]))).toThrow('unknown filter 5');
  });
});

describe('packChannel', () => {
  it('writes a run of three or more as its length and its byte', () => {
    expect([...packChannel(Buffer.from([7, 7, 7]))]).toEqual([128, 7]);
    expect([...packChannel(Buffer.alloc(130, 9))]).toEqual([255, 9]);
  });

  it('writes bytes that do not repeat as they are, after their count', () => {
    expect([...packChannel(Buffer.from([1, 2, 3]))]).toEqual([2, 1, 2, 3]);
    // Two alike are no run.
    expect([...packChannel(Buffer.from([4, 4, 5]))]).toEqual([2, 4, 4, 5]);
  });

  it('cuts a run after 130 bytes and a stretch of other bytes after 128', () => {
    expect([...packChannel(Buffer.alloc(131, 9))]).toEqual([255, 9, 0, 9]);
    const counting = Buffer.from(Array.from({ length: 129 }, (_, at) => at));
    const packed = [...packChannel(counting)];
    expect(packed.slice(0, 2)).toEqual([127, 0]);
    expect(packed.slice(129)).toEqual([0, 128]);
  });

  it('writes nothing for no bytes', () => {
    expect(packChannel(Buffer.alloc(0))).toHaveLength(0);
  });

  it('is read back as it was, whatever the bytes', () => {
    let seed = 12345;
    const next = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed;
    };
    for (let round = 0; round < 50; round += 1) {
      const bytes = [];
      while (bytes.length < 1500) {
        // Runs of every length up to 400, of a few values, so that alike bytes meet across runs too.
        bytes.push(...Array.from({ length: (next() % 400) + 1 }, () => next() % 3));
        bytes.push(...Array.from({ length: next() % 200 }, () => next() % 256));
      }
      const channel = Buffer.from(bytes);
      const packed = packChannel(channel);
      const { channel: back, next: end } = unpackChannel(packed, 0, channel.length);
      expect(back.equals(channel)).toBe(true);
      expect(end).toBe(packed.length);
    }
  });
});

describe('unpackChannel', () => {
  it('refuses a channel that ends before its picture is full', () => {
    expect(() => unpackChannel(Buffer.from([128, 7]), 0, 4)).toThrow('ends too soon');
    // A count without its byte, and a count of bytes that are not all there.
    expect(() => unpackChannel(Buffer.from([128]), 0, 4)).toThrow('ends too soon');
    expect(() => unpackChannel(Buffer.from([3, 1, 2]), 0, 4)).toThrow('ends too soon');
  });

  it('refuses a channel whose last part runs past its picture', () => {
    expect(() => unpackChannel(Buffer.from([130, 7]), 0, 4)).toThrow('longer than its picture');
    expect(() => unpackChannel(Buffer.from([4, 1, 2, 3, 4, 5]), 0, 4)).toThrow(
      'longer than its picture',
    );
  });
});

describe('icns', () => {
  const file = icns(pngOf);
  const parts = readIcns(file);

  it('holds each size once for a screen of one pixel a point and once for one of two', () => {
    expect(file.toString('latin1', 0, 4)).toBe('icns');
    expect(file.readUInt32BE(4)).toBe(file.length);
    expect(parts.map(({ type }) => type)).toEqual([
      'ic04',
      'ic05',
      'ic07',
      'ic08',
      'ic09',
      'ic10',
      'ic11',
      'ic12',
      'ic13',
      'ic14',
    ]);
  });

  it('keeps the larger pictures as the PNG files it was given', () => {
    for (const { type, size, packed } of ICNS_IMAGES) {
      if (!packed) {
        expect(parts.find((part) => part.type === type)?.data.equals(pngOf(size)), type).toBe(true);
      }
    }
  });

  it('keeps the two smallest packed, each colour multiplied by the alpha of its pixel', () => {
    for (const [type, size] of [
      ['ic04', 16],
      ['ic05', 32],
    ]) {
      const kept = unpackIcns(parts.find((part) => part.type === type).data, size);
      const { rgba } = picture(size);
      const expected = Buffer.alloc(rgba.length);
      for (let at = 0; at < rgba.length; at += 4) {
        for (let colour = 0; colour < 3; colour += 1) {
          expected[at + colour] = Math.round((rgba[at + colour] * rgba[at + 3]) / 255);
        }
        expected[at + 3] = rgba[at + 3];
      }
      expect(kept.rgba.equals(expected), type).toBe(true);
      // A half-shown pixel, the sixth of the first line, is darker in the file than in the picture: that is
      // the multiplication.
      expect(kept.rgba[5 * 4 + 3]).toBe(96);
      expect(rgba[5 * 4]).toBeGreaterThan(0);
      expect(kept.rgba[5 * 4]).toBeLessThan(rgba[5 * 4]);
    }
  });

  it('refuses a file that is cut short, and a part that does not fit', () => {
    expect(() => readIcns(file.subarray(0, file.length - 1))).toThrow('not a whole one');
    const broken = Buffer.from(file);
    broken.writeUInt32BE(file.length, 12);
    expect(() => readIcns(broken)).toThrow('does not fit');
    expect(() => readIcns(Buffer.from('not an icon file'))).toThrow('not an .icns file');
  });

  it('refuses a packed picture with bytes left over, and one that is not packed', () => {
    const packed = parts.find((part) => part.type === 'ic04').data;
    expect(() => unpackIcns(Buffer.concat([packed, Buffer.from([0])]), 16)).toThrow('left over');
    expect(() => unpackIcns(pngOf(16), 16)).toThrow('not a packed ARGB picture');
  });
});

describe('ico', () => {
  const file = ico(pngOf);
  const pictures = readIco(file);

  it('holds every size Windows asks for, the largest as a PNG file and the others as bitmaps', () => {
    expect(pictures.map(({ width }) => width)).toEqual(ICO_SIZES);
    expect(pictures.map(({ height }) => height)).toEqual(ICO_SIZES);
    expect(pictures.every(({ bits }) => bits === 32)).toBe(true);
    for (const { width, data } of pictures) {
      expect(isPng(data), String(width)).toBe(width === ICO_PNG_SIZE);
    }
    expect(pictures.at(-1).data.equals(pngOf(ICO_PNG_SIZE))).toBe(true);
    // 256 does not fit the one byte a size has: it is written as 0.
    const last = 6 + 16 * (ICO_SIZES.length - 1);
    expect([file[last], file[last + 1]]).toEqual([0, 0]);
  });

  it('writes the pictures one after the other, right behind the list of them', () => {
    let offset = 6 + 16 * ICO_SIZES.length;
    ICO_SIZES.forEach((_, index) => {
      const at = 6 + 16 * index;
      expect(file.readUInt32LE(at + 12)).toBe(offset);
      offset += file.readUInt32LE(at + 8);
    });
    expect(offset).toBe(file.length);
  });

  it('keeps the pixels of each bitmap, and marks the ones that show nothing', () => {
    for (const { width, data } of pictures.slice(0, -1)) {
      const made = picture(width);
      const kept = readBitmap(data);
      expect(kept.width).toBe(width);
      expect(kept.height).toBe(width);
      expect(kept.rgba.equals(made.rgba), String(width)).toBe(true);
      for (let pixel = 0; pixel < width * width; pixel += 1) {
        expect(kept.hidden[pixel]).toBe(made.rgba[pixel * 4 + 3] === 0 ? 1 : 0);
      }
    }
  });

  it('writes a bitmap from its bottom line up, as blue, green, red and alpha', () => {
    const { data } = pictures[0];
    const { rgba } = picture(16);
    // The file begins with the picture's last line. The third pixel of it is the first that shows something.
    const from = (15 * 16 + 2) * 4;
    expect([...data.subarray(40 + 8, 40 + 12)]).toEqual([
      rgba[from + 2],
      rgba[from + 1],
      rgba[from],
      rgba[from + 3],
    ]);
    // Twice the height: the pixels, then the bits.
    expect(data.readInt32LE(8)).toBe(32);
  });

  it('refuses what is not an .ico file, and a picture that does not fit', () => {
    expect(() => readIco(Buffer.from('not an icon file'))).toThrow('not an .ico file');
    const broken = Buffer.from(file);
    broken.writeUInt32LE(file.length, 6 + 8);
    expect(() => readIco(broken)).toThrow('does not fit');
  });

  it('refuses a bitmap of another kind', () => {
    const other = Buffer.from(pictures[0].data);
    other.writeUInt16LE(24, 14);
    expect(() => readBitmap(other)).toThrow('another kind');
    expect(() => readBitmap(pictures[0].data.subarray(0, 200))).toThrow('does not fit');
  });
});

describe('page', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect/></svg>';

  it.each([
    [16, 2, 12],
    [32, 3, 26],
    [64, 6, 52],
    [128, 13, 102],
    [256, 25, 206],
    [512, 50, 412],
    [1024, 100, 824],
  ])('puts the tile of a %i-pixel Mac icon %i whole pixels in', (size, margin, tile) => {
    const html = page(svg, size, true);
    expect(html).toContain(
      `<svg x="${margin}" y="${margin}" width="${tile}" height="${tile}" xmlns=`,
    );
    expect(html).toContain(`width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"`);
    expect(html).toContain('<g filter="url(#shadow)">');
  });

  it('lets the tile fill the picture elsewhere, without a shadow', () => {
    const html = page(svg, 48, false);
    expect(html).toContain('<svg x="0" y="0" width="48" height="48" xmlns=');
    expect(html).not.toContain('shadow');
  });

  it('scales the shadow with the picture', () => {
    expect(page(svg, 1024, true)).toContain('dy="10" stdDeviation="5"');
    expect(page(svg, 512, true)).toContain('dy="5" stdDeviation="2.5"');
  });
});

describe("the repository's icon files", () => {
  const read = (name) => fs.readFileSync(path.join(OUT, name));
  const alpha = ({ width, rgba }, x, y) => rgba[(y * width + x) * 4 + 3];

  it('were drawn from the SVG as it is now', () => {
    const record = JSON.parse(fs.readFileSync(SOURCE_RECORD, 'utf8'));
    expect(record, 'run `npm run app-icon` after changing the SVG').toEqual({
      source: 'tools/app-icon/oriel.svg',
      sha256: sourceHash(fs.readFileSync(SOURCE, 'utf8')),
    });
  });

  it('hash the SVG alike whatever line ends a checkout gave it', () => {
    expect(sourceHash('<svg>\r\n</svg>\r\n')).toBe(sourceHash('<svg>\n</svg>\n'));
    expect(sourceHash('<svg>\n</svg>\n')).not.toBe(sourceHash('<svg>\n</svg>'));
  });

  it('are the four files, the record and nothing else', () => {
    const names = fs.readdirSync(OUT).filter((name) => name !== '.DS_Store');
    expect(names.sort()).toEqual([
      'oriel-mac.png',
      'oriel.icns',
      'oriel.ico',
      'oriel.png',
      'source.json',
    ]);
  });

  it('have an .icns file with a picture of every size, each inside the margin macOS wants', () => {
    const parts = readIcns(read('oriel.icns'));
    expect(parts.map(({ type }) => type)).toEqual(ICNS_IMAGES.map(({ type }) => type));
    for (const { type, size, packed } of ICNS_IMAGES) {
      const { data } = parts.find((part) => part.type === type);
      const drawn = packed ? unpackIcns(data, size) : decodePng(data);
      expect([drawn.width, drawn.height], type).toEqual([size, size]);
      const margin = Math.round((size * 100) / 1024);
      // Clear at the picture's edge, in the middle of each side; the tile begins at the margin.
      expect(alpha(drawn, size / 2, 0), type).toBe(0);
      expect(alpha(drawn, 0, size / 2), type).toBe(0);
      expect(alpha(drawn, size - 1, size / 2), type).toBe(0);
      expect(alpha(drawn, size / 2, margin), type).toBe(255);
      expect(alpha(drawn, margin, size / 2), type).toBe(255);
      expect(alpha(drawn, size / 2, size / 2), type).toBe(255);
    }
  });

  it('have an .ico file with a picture of every size, each filled by the tile', () => {
    const pictures = readIco(read('oriel.ico'));
    expect(pictures.map(({ width }) => width)).toEqual(ICO_SIZES);
    for (const { width, height, data } of pictures) {
      const drawn = isPng(data) ? decodePng(data) : readBitmap(data);
      expect([drawn.width, drawn.height, height]).toEqual([width, width, width]);
      expect(isPng(data), String(width)).toBe(width === ICO_PNG_SIZE);
      // The tile reaches every side, and its corners are round: next to nothing of a corner pixel shows.
      expect(alpha(drawn, width / 2, 0), String(width)).toBe(255);
      expect(alpha(drawn, 0, width / 2), String(width)).toBe(255);
      expect(alpha(drawn, width - 1, width / 2), String(width)).toBe(255);
      expect(alpha(drawn, width / 2, width - 1), String(width)).toBe(255);
      for (const [x, y] of [
        [0, 0],
        [width - 1, 0],
        [0, width - 1],
        [width - 1, width - 1],
      ]) {
        expect(alpha(drawn, x, y), `${width}: ${x}, ${y}`).toBeLessThan(32);
      }
    }
  });

  it('have the two pictures at their size: one filled by the tile, one inside the margin', () => {
    const plain = decodePng(read('oriel.png'));
    const mac = decodePng(read('oriel-mac.png'));
    expect([plain.width, plain.height]).toEqual([PNG_SIZE, PNG_SIZE]);
    expect([mac.width, mac.height]).toEqual([PNG_SIZE, PNG_SIZE]);
    expect(alpha(plain, PNG_SIZE / 2, 0)).toBe(255);
    expect(alpha(plain, 0, 0)).toBe(0);
    expect(alpha(plain, PNG_SIZE - 1, PNG_SIZE - 1)).toBe(0);
    expect(alpha(mac, PNG_SIZE / 2, 0)).toBe(0);
    expect(alpha(mac, PNG_SIZE / 2, 50)).toBe(255);
  });

  it('show the same picture at 512 pixels in the .icns file as the Dock is given unpackaged', () => {
    const parts = readIcns(read('oriel.icns'));
    expect(parts.find(({ type }) => type === 'ic09').data.equals(read('oriel-mac.png'))).toBe(true);
  });
});
