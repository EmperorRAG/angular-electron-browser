/**
 * Main's guards on what the page script answers. The script runs in a world of its own, but in a page's
 * document: the page can change every node the script reads, and what comes back to main is a structured clone,
 * which can hold any type, any size and any number of keys (spike 3). So nothing in an answer is trusted, and
 * nothing in it is ever read as markup: each guard takes `unknown` and answers the shape, rebuilt from its own
 * reads, or `null`.
 *
 * Pictures (Appendix A2): every count, id, side and length is held to `PICTURE_LIMITS`; a picture's address must
 * parse and be `http:` or `https:`; a `pixels` answer must be a PNG data URL whose bytes begin as a PNG and whose
 * header says the answer's width and height. Its bytes are decoded here, strictly, and handed on as bytes: the
 * picture is never decoded in main.
 *
 * Pure: it imports no Electron and no Node.
 */
import {
  type Applied,
  type Collected,
  PAGE_LIMITS,
  type Part,
  type Probe,
  type Unit,
} from '../../page-script/page-shapes';
import { type Picture, PICTURE_LIMITS, type PictureList } from '../../page-script/picture-shapes';
import type { PixelsRead } from './pictures/types';

/** The most parts a unit can have: each of its texts, and each inline element opened and closed. */
const PARTS_A_UNIT = PAGE_LIMITS.textsAUnit + 2 * PAGE_LIMITS.elementsAUnit;

/**
 * The values of `value`'s fields when it is a plain object whose own keys are exactly `keys`, each a plain data
 * property (no getter is run). `null` otherwise.
 */
function fields(value: unknown, keys: readonly string[]): readonly unknown[] | null {
  // `Array.isArray` cannot be the check that refuses an array: an array's own key `length` is none of `keys`,
  // whatever its prototype is made. It stays to say what the guard takes, so that it never leans on that.
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return null;
  }
  const own = Reflect.ownKeys(value);
  if (own.length !== keys.length || !keys.every((key) => own.includes(key))) {
    return null;
  }
  const values: unknown[] = [];
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !('value' in descriptor)) {
      return null;
    }
    values.push(descriptor.value);
  }
  return values;
}

/** A real array of at most `max` items, read item by item (a hole is `undefined`). `null` otherwise. */
function items(value: unknown, max: number): readonly unknown[] | null {
  if (!Array.isArray(value) || value.length > max) {
    return null;
  }
  const out: unknown[] = [];
  for (let index = 0; index < value.length; index += 1) {
    out.push((value as readonly unknown[])[index]);
  }
  return out;
}

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max;

/** A count: a safe integer, not below zero. */
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** What `probe` says: whether the document was new to the script, its declared language, and a sample. */
export function readProbe(value: unknown): Probe | null {
  const read = fields(value, ['fresh', 'lang', 'sample']);
  if (!read) {
    return null;
  }
  const [fresh, lang, sample] = read;
  if (
    typeof fresh !== 'boolean' ||
    !isText(lang, PAGE_LIMITS.langLength) ||
    !isText(sample, PAGE_LIMITS.sampleLength)
  ) {
    return null;
  }
  return { fresh, lang, sample };
}

/** An element's number in a unit: `n` opens element `n`, `-n` closes it. */
const isElement = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value !== 0 &&
  Math.abs(value) <= PAGE_LIMITS.elementsAUnit;

/** One unit and the characters of its texts, or `null`. */
function readUnit(value: unknown): { readonly unit: Unit; readonly chars: number } | null {
  const read = fields(value, ['id', 'parts']);
  if (!read) {
    return null;
  }
  const [id, rawParts] = read;
  const list = items(rawParts, PARTS_A_UNIT);
  if (!isCount(id) || !list) {
    return null;
  }
  const parts: Part[] = [];
  let texts = 0;
  let chars = 0;
  for (const part of list) {
    if (typeof part === 'string') {
      texts += 1;
      chars += part.length;
      if (texts > PAGE_LIMITS.textsAUnit || chars > PAGE_LIMITS.charsAUnit) {
        return null;
      }
    } else if (!isElement(part)) {
      return null;
    }
    parts.push(part);
  }
  return { unit: { id, parts }, chars };
}

/** What one `collect` gives: at most a call's units and characters, each unit within its own limits, no id twice. */
export function readCollected(value: unknown): Collected | null {
  const read = fields(value, ['units', 'done', 'partial']);
  if (!read) {
    return null;
  }
  const [rawUnits, done, partial] = read;
  const list = items(rawUnits, PAGE_LIMITS.unitsACall);
  if (!list || typeof done !== 'boolean' || typeof partial !== 'boolean') {
    return null;
  }
  const units: Unit[] = [];
  const ids = new Set<number>();
  let chars = 0;
  for (const raw of list) {
    const unit = readUnit(raw);
    if (!unit || ids.has(unit.unit.id)) {
      return null;
    }
    chars += unit.chars;
    if (chars > PAGE_LIMITS.charsACall) {
      return null;
    }
    ids.add(unit.unit.id);
    units.push(unit.unit);
  }
  return { units, done, partial };
}

/**
 * What `apply` says it did with the `sent` writes: units written and units lost, each unit one or the other or
 * neither, so the two together are at most what was sent.
 */
export function readApplied(value: unknown, sent: number): Applied | null {
  const read = fields(value, ['written', 'lost']);
  if (!read || !isCount(sent)) {
    return null;
  }
  const [written, lost] = read;
  if (!isCount(written) || !isCount(lost) || written + lost > sent) {
    return null;
  }
  return { written, lost };
}

/** What `restore` says: whether it put back what it had changed. */
export function readRestored(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

// ---------------------------------------------------------------------------------------------------------
// Pictures.

/** A number of pixels a picture has one way: a safe integer, at least 1. */
const isPixels = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;

/** A side of what `pixels` hands over: at least 1, at most `PICTURE_LIMITS.side`. */
const isSide = (value: unknown): value is number => isPixels(value) && value <= PICTURE_LIMITS.side;

/**
 * A picture's address as the script gives it: a string of at most `PICTURE_LIMITS.urlLength` characters that
 * parses as an `http:` or `https:` address. Answered as the parser writes it, or `null`.
 */
export function readPictureUrl(value: unknown): string | null {
  if (!isText(value, PICTURE_LIMITS.urlLength) || !URL.canParse(value)) {
    return null;
  }
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null;
  }
  return url.href.length <= PICTURE_LIMITS.urlLength ? url.href : null;
}

/** One listed picture, or `null`. A `<canvas>` has no address; an `<img>` has one or `null`. */
function readPicture(value: unknown): Picture | null {
  const read = fields(value, ['id', 'kind', 'url', 'width', 'height']);
  if (!read) {
    return null;
  }
  const [id, kind, rawUrl, width, height] = read;
  if (
    !isCount(id) ||
    (kind !== 'img' && kind !== 'canvas') ||
    !isPixels(width) ||
    !isPixels(height)
  ) {
    return null;
  }
  if (rawUrl === null) {
    return { id, kind, url: null, width, height };
  }
  const url = kind === 'img' ? readPictureUrl(rawUrl) : null;
  return url === null ? null : { id, kind, url, width, height };
}

/** What `pictures` lists: at most `PICTURE_LIMITS.aCall` pictures, no id twice, and whether there are more. */
export function readPictureList(value: unknown): PictureList | null {
  const read = fields(value, ['pictures', 'more']);
  if (!read) {
    return null;
  }
  const [rawPictures, more] = read;
  const list = items(rawPictures, PICTURE_LIMITS.aCall);
  if (!list || typeof more !== 'boolean') {
    return null;
  }
  const pictures: Picture[] = [];
  const ids = new Set<number>();
  for (const raw of list) {
    const picture = readPicture(raw);
    if (!picture || ids.has(picture.id)) {
      return null;
    }
    ids.add(picture.id);
    pictures.push(picture);
  }
  return { pictures, more };
}

/** What a `pixels` data URL must begin with. */
export const PNG_DATA_URL = 'data:image/png;base64,';

/** A PNG's signature, then its first chunk: thirteen bytes of `IHDR`. */
const PNG_START = [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
];
/** The signature and the whole `IHDR` chunk: its length, type, thirteen bytes and check. */
const PNG_HEAD_BYTES = 8 + 4 + 4 + 13 + 4;

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** Each character's six bits, by its code; -1 for a character that is not of the alphabet. */
const SEXTETS: Int8Array = (() => {
  const table = new Int8Array(128).fill(-1);
  for (let index = 0; index < BASE64_ALPHABET.length; index += 1) {
    table[BASE64_ALPHABET.charCodeAt(index)] = index;
  }
  return table;
})();

/**
 * The bytes of `text` from `start` on, read as base64 strictly: the standard alphabet, no white space, a length
 * that is a multiple of four, and `=` only as the last one or two characters. `null` for anything else.
 */
export function decodeBase64(text: string, start = 0): Uint8Array | null {
  const length = text.length - start;
  if (length < 0 || length % 4 !== 0) {
    return null;
  }
  let padding = 0;
  if (length > 0 && text.endsWith('=')) {
    padding = text.endsWith('==') ? 2 : 1;
  }
  // Six bits a character, eight a byte: the bits of padding's place are not a byte.
  const bytes = new Uint8Array((length / 4) * 3 - padding);
  let bits = 0;
  let held = 0;
  let out = 0;
  for (let at = start; at < text.length - padding; at += 1) {
    const code = text.charCodeAt(at);
    const sextet = code < 128 ? (SEXTETS[code] ?? -1) : -1;
    if (sextet < 0) {
      return null;
    }
    // At most twelve bits are held before these six, so twenty-four are enough.
    bits = ((bits << 6) | sextet) & 0xffffff;
    held += 6;
    if (held >= 8) {
      held -= 8;
      bytes[out] = (bits >> held) & 0xff;
      out += 1;
    }
  }
  return bytes;
}

/** A big-endian 32-bit number of `bytes` at `at`. */
const uint32 = (bytes: Uint8Array, at: number): number =>
  (((bytes[at] ?? 0) << 24) |
    ((bytes[at + 1] ?? 0) << 16) |
    ((bytes[at + 2] ?? 0) << 8) |
    (bytes[at + 3] ?? 0)) >>>
  0;

/** Whether `bytes` begin as a PNG whose header says `width` by `height`. */
export function isPngOf(bytes: Uint8Array, width: number, height: number): boolean {
  return (
    bytes.length >= PNG_HEAD_BYTES &&
    PNG_START.every((byte, index) => bytes[index] === byte) &&
    uint32(bytes, 16) === width &&
    uint32(bytes, 20) === height
  );
}

const PIXELS_REFUSALS: ReadonlySet<unknown> = new Set(['tainted', 'gone', 'empty']);
const isPixelsRefusal = (value: unknown): value is 'tainted' | 'gone' | 'empty' =>
  PIXELS_REFUSALS.has(value);

/**
 * What `pixels` gives: the picture's PNG bytes, checked against the PNG's own header, or why there are none.
 * The data URL is `PICTURE_LIMITS.dataLength` characters at most, and each side `PICTURE_LIMITS.side` at most.
 */
export function readPixels(value: unknown): PixelsRead | null {
  const refused = fields(value, ['ok', 'why']);
  if (refused) {
    const [ok, why] = refused;
    return ok === false && isPixelsRefusal(why) ? { ok: false, why } : null;
  }
  const read = fields(value, ['ok', 'width', 'height', 'data']);
  if (!read) {
    return null;
  }
  const [ok, width, height, data] = read;
  if (
    ok !== true ||
    !isSide(width) ||
    !isSide(height) ||
    !isText(data, PICTURE_LIMITS.dataLength) ||
    !data.startsWith(PNG_DATA_URL)
  ) {
    return null;
  }
  const bytes = decodeBase64(data, PNG_DATA_URL.length);
  if (!bytes || !isPngOf(bytes, width, height)) {
    return null;
  }
  return { ok: true, width, height, bytes };
}

/** What `overlay` says: `true` shown, `false` the picture has gone. */
export function readOverlaid(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

/** What `clear` says: `true` when it has taken every box away. */
export function readCleared(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}
