// Draws Oriel's application icon from tools/app-icon/oriel.svg and writes the files the app is built with:
//
//   electron/icons/oriel.icns      macOS: the package's icon
//   electron/icons/oriel.ico       Windows: the program's icon, and the windows of an unpackaged run
//   electron/icons/oriel.png       Linux: the windows' icon
//   electron/icons/oriel-mac.png   macOS: the Dock's icon for an unpackaged run
//
//   npm run app-icon
//
// The four are generated and committed, never edited by hand: change the SVG and run this again. Playwright's
// Chromium draws every size from the SVG itself, so no size is a scaled copy of another. The files hold what
// that Chromium drew: another version of it may set a pixel at an edge differently, so a run that changes
// nothing in the SVG can still change the files. No gate draws them again for that reason. The spec beside
// this file holds them to their format and their sizes, and to the SVG by its hash, which this script writes
// beside them (electron/icons/source.json): an SVG that was changed and not drawn again fails `npm test`.
//
// macOS wants the tile inside a margin, with a shadow of its own (Apple's grid: 824 of 1024 pixels). Windows
// and Linux draw an icon as it comes, so there the tile fills the picture.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const SOURCE = path.join(ROOT, 'tools', 'app-icon', 'oriel.svg');
export const OUT = path.join(ROOT, 'electron', 'icons');
/** Says which SVG the icon files were drawn from. */
export const SOURCE_RECORD = path.join(OUT, 'source.json');

/** The SVG's SHA-256, whatever line ends a checkout gave the file. */
export const sourceHash = (svg) =>
  createHash('sha256').update(svg.replaceAll('\r\n', '\n')).digest('hex');

/**
 * What an .icns file holds, as `iconutil` writes one: each size once for a screen with one pixel a point and
 * once for a screen with two. The two smallest are kept as packed ARGB, the others as PNG files.
 */
export const ICNS_IMAGES = [
  { type: 'ic04', size: 16, packed: true },
  { type: 'ic05', size: 32, packed: true },
  { type: 'ic07', size: 128 },
  { type: 'ic08', size: 256 },
  { type: 'ic09', size: 512 },
  { type: 'ic10', size: 1024 },
  { type: 'ic11', size: 32 },
  { type: 'ic12', size: 64 },
  { type: 'ic13', size: 256 },
  { type: 'ic14', size: 512 },
];
/** The sizes Windows asks an .ico file for, at its scales from 100% to 400%. */
export const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
/** The one size an .ico file keeps as a PNG file. Every smaller one is a bitmap, which every reader knows. */
export const ICO_PNG_SIZE = 256;
/** The size of the two PNG files: enough for a Dock that magnifies, and for any Linux desktop. */
export const PNG_SIZE = 512;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const isPng = (bytes) => bytes.subarray(0, 8).equals(PNG_SIGNATURE);

/**
 * The pixels of a PNG file as Chromium writes a screenshot: eight bits a channel, red, green, blue and alpha,
 * not interlaced. Any other kind is refused: this is no general reader.
 */
export function decodePng(bytes) {
  if (!isPng(bytes)) {
    throw new Error('not a PNG file');
  }
  let header = null;
  const data = [];
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      header = {
        width: body.readUInt32BE(0),
        height: body.readUInt32BE(4),
        depth: body[8],
        colour: body[9],
        interlace: body[12],
      };
    } else if (type === 'IDAT') {
      data.push(body);
    } else if (type === 'IEND') {
      break;
    }
    at += 12 + length;
  }
  if (!header || header.depth !== 8 || header.colour !== 6 || header.interlace !== 0) {
    throw new Error('a PNG file of another kind than 8-bit RGBA, not interlaced');
  }
  const { width, height } = header;
  const stride = width * 4;
  const lines = zlib.inflateSync(Buffer.concat(data));
  if (lines.length !== (stride + 1) * height) {
    throw new Error('a PNG file whose data does not fit its size');
  }
  const rgba = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = lines[y * (stride + 1)];
    const from = y * (stride + 1) + 1;
    const to = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= 4 ? rgba[to + x - 4] : 0;
      const up = y > 0 ? rgba[to + x - stride] : 0;
      const upLeft = x >= 4 && y > 0 ? rgba[to + x - stride - 4] : 0;
      rgba[to + x] = (lines[from + x] + unfiltered(filter, left, up, upLeft)) & 0xff;
    }
  }
  return { width, height, rgba };
}

/** What a PNG line's filter adds back to a byte, from the bytes before it. */
function unfiltered(filter, left, up, upLeft) {
  switch (filter) {
    case 0:
      return 0;
    case 1:
      return left;
    case 2:
      return up;
    case 3:
      return (left + up) >> 1;
    case 4: {
      const estimate = left + up - upLeft;
      const byLeft = Math.abs(estimate - left);
      const byUp = Math.abs(estimate - up);
      const byUpLeft = Math.abs(estimate - upLeft);
      return byLeft <= byUp && byLeft <= byUpLeft ? left : byUp <= byUpLeft ? up : upLeft;
    }
    default:
      throw new Error(`a PNG line with the unknown filter ${filter}`);
  }
}

/**
 * One channel of an .icns file's packed picture. A byte under 128 says how many bytes follow as they are, less
 * one; a byte from 128 says how often the next byte repeats, plus 125. So a run is 3 to 130 long.
 */
export function packChannel(channel) {
  const out = [];
  let literal = [];
  const flush = () => {
    if (literal.length) {
      out.push(literal.length - 1, ...literal);
      literal = [];
    }
  };
  for (let at = 0; at < channel.length;) {
    let run = 1;
    while (run < 130 && at + run < channel.length && channel[at + run] === channel[at]) {
      run += 1;
    }
    if (run >= 3) {
      flush();
      out.push(run + 125, channel[at]);
      at += run;
    } else {
      literal.push(channel[at]);
      at += 1;
      if (literal.length === 128) {
        flush();
      }
    }
  }
  flush();
  return Buffer.from(out);
}

/** The reverse of `packChannel`: `length` bytes from `bytes` at `at`. Returns them, and where the next begin. */
export function unpackChannel(bytes, at, length) {
  const channel = Buffer.alloc(length);
  let filled = 0;
  while (filled < length) {
    const count = bytes[at];
    if (count === undefined) {
      throw new Error('a packed channel that ends too soon');
    }
    const many = count < 128 ? count + 1 : count - 125;
    if (filled + many > length) {
      throw new Error('a packed channel that is longer than its picture');
    }
    if (count < 128) {
      if (at + 1 + many > bytes.length) {
        throw new Error('a packed channel that ends too soon');
      }
      bytes.copy(channel, filled, at + 1, at + 1 + many);
      at += many + 1;
    } else {
      if (at + 1 >= bytes.length) {
        throw new Error('a packed channel that ends too soon');
      }
      channel.fill(bytes[at + 1], filled, filled + many);
      at += 2;
    }
    filled += many;
  }
  return { channel, next: at };
}

/**
 * A picture's alpha, red, green and blue, each packed by itself, as `ic04` and `ic05` keep one. macOS reads the
 * three colours as already multiplied by the alpha: `iconutil` hands such a picture back divided by it again.
 */
function packed({ width, height, rgba }) {
  const plane = (offset) => {
    const channel = Buffer.alloc(width * height);
    for (let pixel = 0; pixel < channel.length; pixel += 1) {
      const alpha = rgba[pixel * 4 + 3];
      channel[pixel] = offset === 3 ? alpha : Math.round((rgba[pixel * 4 + offset] * alpha) / 255);
    }
    return packChannel(channel);
  };
  return Buffer.concat([Buffer.from('ARGB', 'latin1'), plane(3), plane(0), plane(1), plane(2)]);
}

/** An .icns file. `pngOf(size)` gives the PNG file of the picture that is `size` pixels wide and high. */
export function icns(pngOf) {
  const chunks = ICNS_IMAGES.map(({ type, size, packed: isPacked }) => {
    const png = pngOf(size);
    const body = isPacked ? packed(decodePng(png)) : png;
    const head = Buffer.alloc(8);
    head.write(type, 0, 'latin1');
    head.writeUInt32BE(body.length + 8, 4);
    return Buffer.concat([head, body]);
  });
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'latin1');
  head.writeUInt32BE(8 + chunks.reduce((sum, chunk) => sum + chunk.length, 0), 4);
  return Buffer.concat([head, ...chunks]);
}

/** The parts of an .icns file: each with its four-letter type and its bytes. */
export function readIcns(bytes) {
  if (bytes.toString('latin1', 0, 4) !== 'icns' || bytes.readUInt32BE(4) !== bytes.length) {
    throw new Error('not an .icns file, or not a whole one');
  }
  const parts = [];
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at + 4);
    if (length < 8 || at + length > bytes.length) {
      throw new Error('an .icns file with a part that does not fit');
    }
    parts.push({
      type: bytes.toString('latin1', at, at + 4),
      data: bytes.subarray(at + 8, at + length),
    });
    at += length;
  }
  return parts;
}

/**
 * The pixels of a packed part of an .icns file (`ic04`, `ic05`), which is `size` pixels wide and high, as the
 * part keeps them: each colour multiplied by the pixel's alpha.
 */
export function unpackIcns(data, size) {
  if (data.toString('latin1', 0, 4) !== 'ARGB') {
    throw new Error('not a packed ARGB picture');
  }
  const rgba = Buffer.alloc(size * size * 4);
  let at = 4;
  for (const offset of [3, 0, 1, 2]) {
    const { channel, next } = unpackChannel(data, at, size * size);
    for (let pixel = 0; pixel < channel.length; pixel += 1) {
      rgba[pixel * 4 + offset] = channel[pixel];
    }
    at = next;
  }
  if (at !== data.length) {
    throw new Error('a packed ARGB picture with bytes left over');
  }
  return { width: size, height: size, rgba };
}

/**
 * A picture as an .ico file keeps a bitmap: a header, the pixels from the bottom line up as blue, green, red
 * and alpha, then one bit a pixel that says where nothing is drawn, each line of those filled up to 32 bits.
 */
function bitmap({ width, height, rgba }) {
  const maskStride = Math.ceil(width / 32) * 4;
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(width, 4);
  // Twice the height: the pixels, and the bits after them.
  header.writeInt32LE(height * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(width * height * 4 + maskStride * height, 20);
  const pixels = Buffer.alloc(width * height * 4);
  const mask = Buffer.alloc(maskStride * height);
  for (let y = 0; y < height; y += 1) {
    const line = height - 1 - y;
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4;
      const to = (line * width + x) * 4;
      pixels[to] = rgba[from + 2];
      pixels[to + 1] = rgba[from + 1];
      pixels[to + 2] = rgba[from];
      pixels[to + 3] = rgba[from + 3];
      if (rgba[from + 3] === 0) {
        mask[line * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return Buffer.concat([header, pixels, mask]);
}

/** An .ico file. `pngOf(size)` gives the PNG file of the picture that is `size` pixels wide and high. */
export function ico(pngOf) {
  const images = ICO_SIZES.map((size) => {
    const png = pngOf(size);
    return { size, data: size === ICO_PNG_SIZE ? png : bitmap(decodePng(png)) };
  });
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, index) => {
    const at = 6 + 16 * index;
    // One byte each for the width and the height: 0 stands for 256.
    head[at] = size & 0xff;
    head[at + 1] = size & 0xff;
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map(({ data }) => data)]);
}

/** The pictures of an .ico file: each with its size and its bytes, a PNG file or a bitmap. */
export function readIco(bytes) {
  if (bytes.readUInt16LE(0) !== 0 || bytes.readUInt16LE(2) !== 1) {
    throw new Error('not an .ico file');
  }
  return Array.from({ length: bytes.readUInt16LE(4) }, (_, index) => {
    const at = 6 + 16 * index;
    const length = bytes.readUInt32LE(at + 8);
    const offset = bytes.readUInt32LE(at + 12);
    if (offset + length > bytes.length) {
      throw new Error('an .ico file with a picture that does not fit');
    }
    return {
      width: bytes[at] || 256,
      height: bytes[at + 1] || 256,
      bits: bytes.readUInt16LE(at + 6),
      data: bytes.subarray(offset, offset + length),
    };
  });
}

/** The pixels of a bitmap from an .ico file, top line first, and the bits that say where nothing is drawn. */
export function readBitmap(data) {
  const width = data.readInt32LE(4);
  const height = data.readInt32LE(8) / 2;
  if (data.readUInt32LE(0) !== 40 || data.readUInt16LE(14) !== 32 || data.readUInt32LE(16) !== 0) {
    throw new Error('a bitmap of another kind than 32 bits a pixel, not compressed');
  }
  const maskStride = Math.ceil(width / 32) * 4;
  if (data.length !== 40 + width * height * 4 + maskStride * height) {
    throw new Error('a bitmap whose data does not fit its size');
  }
  const rgba = Buffer.alloc(width * height * 4);
  const hidden = Buffer.alloc(width * height);
  for (let y = 0; y < height; y += 1) {
    const line = height - 1 - y;
    for (let x = 0; x < width; x += 1) {
      const from = 40 + (line * width + x) * 4;
      const to = (y * width + x) * 4;
      rgba[to] = data[from + 2];
      rgba[to + 1] = data[from + 1];
      rgba[to + 2] = data[from];
      rgba[to + 3] = data[from + 3];
      const bits = data[40 + width * height * 4 + line * maskStride + (x >> 3)];
      hidden[y * width + x] = (bits >> (7 - (x & 7))) & 1;
    }
  }
  return { width, height, rgba, hidden };
}

/** Apple's grid for an icon of 1024 pixels: the tile's margin, and the shadow under it. */
const MAC_GRID = { margin: 100, shadowDown: 10, shadowBlur: 5, shadowOpacity: 0.3 };

/**
 * The page that shows the tile as a picture `size` pixels wide and high. `mac`: inside Apple's margin, on
 * whole pixels so that its edges stay sharp at every size, with the shadow. Otherwise the tile fills the
 * picture. The SVG chooses by the page's width how much of the mark it draws.
 */
export function page(svg, size, mac) {
  const scale = size / 1024;
  const margin = mac ? Math.round(MAC_GRID.margin * scale) : 0;
  const tile = svg.replace(
    '<svg ',
    `<svg x="${margin}" y="${margin}" width="${size - 2 * margin}" height="${size - 2 * margin}" `,
  );
  const shadow = mac
    ? '<filter id="shadow" x="-25%" y="-25%" width="150%" height="150%" color-interpolation-filters="sRGB">' +
      `<feDropShadow dx="0" dy="${MAC_GRID.shadowDown * scale}" stdDeviation="${MAC_GRID.shadowBlur * scale}" ` +
      `flood-color="#000" flood-opacity="${MAC_GRID.shadowOpacity}"/></filter>`
    : '';
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<style>html,body{margin:0;background:transparent}body>svg{display:block}</style></head><body>' +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<defs>${shadow}</defs><g${mac ? ' filter="url(#shadow)"' : ''}>${tile}</g></svg></body></html>`
  );
}

/** Draws the tile at each size, each once: `pictures.get(size)` is its PNG file. */
async function draw(browser, svg, sizes, mac) {
  const pictures = new Map();
  for (const size of new Set(sizes)) {
    const context = await browser.newContext({
      viewport: { width: size, height: size },
      deviceScaleFactor: 1,
    });
    const tab = await context.newPage();
    await tab.setContent(page(svg, size, mac));
    pictures.set(size, await tab.screenshot({ type: 'png', omitBackground: true }));
    await context.close();
  }
  return pictures;
}

async function main() {
  const { chromium } = await import('playwright');
  const svg = fs.readFileSync(SOURCE, 'utf8');
  // The same colours whatever screen this computer has.
  const browser = await chromium.launch({ args: ['--force-color-profile=srgb'] });
  try {
    const mac = await draw(browser, svg, [...ICNS_IMAGES.map(({ size }) => size), PNG_SIZE], true);
    const plain = await draw(browser, svg, [...ICO_SIZES, PNG_SIZE], false);
    const files = {
      'oriel.icns': icns((size) => mac.get(size)),
      'oriel.ico': ico((size) => plain.get(size)),
      'oriel.png': plain.get(PNG_SIZE),
      'oriel-mac.png': mac.get(PNG_SIZE),
    };
    fs.mkdirSync(OUT, { recursive: true });
    for (const [name, bytes] of Object.entries(files)) {
      fs.writeFileSync(path.join(OUT, name), bytes);
      console.log(`${path.relative(ROOT, path.join(OUT, name))}  ${bytes.length} bytes`);
    }
    const record = {
      source: path.relative(ROOT, SOURCE).split(path.sep).join('/'),
      sha256: sourceHash(svg),
    };
    fs.writeFileSync(SOURCE_RECORD, `${JSON.stringify(record, null, 2)}\n`);
  } finally {
    await browser.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
