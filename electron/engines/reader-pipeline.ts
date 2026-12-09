/**
 * The reader's arithmetic, without the DOM and without ONNX Runtime: what the detector is given and what its
 * answer means, what the text reader is given for one region and how its tokens become a line, and the order
 * in which a page's regions are read. `reader-ort.ts` runs the models with it; the reader that answers by rule
 * orders its regions with `orderRegions`. It imports nothing but the port's and the backend's shapes.
 *
 * The models (Appendix F of the plan, confirmed in Node with ONNX Runtime Web 1.31.1 on one thread):
 * - The detector, RT-DETR v2 (`ogkalu/comic-text-and-bubble-detector`): `images` (1 by 3 by 640 by 640,
 *   32-bit floats, 0 to 1, channels first, no normalisation) and `orig_target_sizes` (1 by 2, 64-bit
 *   integers, width first, then height) to `labels` (1 by 300, 64-bit integers: 0 `bubble`, 1 `text_bubble`,
 *   2 `text_free`), `boxes` (1 by 300 by 4, corners in the pixels of the size given) and `scores` (1 by 300,
 *   0 to 1).
 * - manga-ocr (`kha-white/manga-ocr-base`, as converted by `onnx-community`): the encoder takes
 *   `pixel_values` (1 by 3 by 224 by 224, grey, mean and deviation 0.5) to `last_hidden_state` (1 by 197 by
 *   768); the decoder, without a cache, takes `input_ids` (1 by n, 64-bit integers) and
 *   `encoder_hidden_states` to `logits` (1 by n by 6,144).
 */
import type { ReaderImage } from './reader-backend';
import { MAX_READ_LINE_LENGTH, MAX_READ_LINES } from './reader-protocol';

/** The side of the detector's square input. */
export const DETECTOR_SIDE = 640;
/** The side of the text reader's square input. */
export const CROP_SIDE = 224;
/** The detector's classes that hold text: 1 `text_bubble`, 2 `text_free`. 0 is the bubble round it. */
export const TEXT_LABELS: readonly number[] = [1, 2];
/** A region below this score is not read. Set from the spike's pictures (`reader-ort.ts`). */
export const SCORE_THRESHOLD = 0.5;
/** A region that covers this much of a better one, or is covered so, is the same text twice. */
export const OVERLAP_LIMIT = 0.6;
/** A region smaller than this each way is too small to read. */
export const MIN_REGION_SIDE = 8;
/** The margin added round a region before it is read, as a share of its shorter side, and at least this. */
export const CROP_MARGIN_SHARE = 0.1;
export const CROP_MARGIN_MIN = 4;

/** The text reader's tokens: it starts from 2 (`[CLS]`) and stops at 3 (`[SEP]`). */
export const START_TOKEN = 2;
export const END_TOKEN = 3;
/** Tokens one line may have, past the start. */
export const MAX_TOKENS = 96;
/** The same token this many times in a row ends a line: the reader has fallen into a loop. */
export const MAX_REPEATS = 8;
/** The vocabulary's lines, at most, and the characters of one. */
export const MAX_VOCAB = 6_144;
export const MAX_TOKEN_LENGTH = 32;
/** The vocabulary's names for what is not text. */
const SPECIAL_TOKENS: ReadonlySet<string> = new Set(['[PAD]', '[UNK]', '[CLS]', '[SEP]', '[MASK]']);

/** A box in an image's pixels: whole numbers, each side at least 1. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** A region of text the detector found. */
export interface Region extends Box {
  readonly score: number;
  readonly label: number;
}

// ---------------------------------------------------------------------------------------------------------
// Resampling.

/** For each pixel of an output row, the input pixels it is made of and their weights. */
interface Taps {
  readonly first: Int32Array;
  readonly count: Int32Array;
  readonly weights: Float32Array;
  /** Weights kept for each output pixel. */
  readonly width: number;
}

/**
 * Bilinear weights that make `inSize` pixels `outSize`, made as Pillow makes them (the filter widens as the
 * picture shrinks, so a smaller picture is an average and not a sample): the text reader was trained on
 * pictures that Pillow made smaller.
 */
function taps(inSize: number, outSize: number): Taps {
  const scale = inSize / outSize;
  const filterScale = Math.max(scale, 1);
  const support = filterScale;
  const width = Math.ceil(support) * 2 + 1;
  const first = new Int32Array(outSize);
  const count = new Int32Array(outSize);
  const weights = new Float32Array(outSize * width);
  for (let out = 0; out < outSize; out += 1) {
    const centre = (out + 0.5) * scale;
    const low = Math.max(Math.trunc(centre - support + 0.5), 0);
    const n = Math.min(Math.trunc(centre + support + 0.5), inSize) - low;
    let sum = 0;
    for (let k = 0; k < n; k += 1) {
      const w = Math.max(0, 1 - Math.abs((k + low - centre + 0.5) / filterScale));
      weights[out * width + k] = w;
      sum += w;
    }
    for (let k = 0; k < n && sum > 0; k += 1) {
      weights[out * width + k] = (weights[out * width + k] ?? 0) / sum;
    }
    first[out] = low;
    count[out] = Math.max(n, 0);
  }
  return { first, count, weights, width };
}

/** One output pixel of a pass: the weighted sum, for each channel, of the input pixels `weights` names. */
function tap(
  source: Float32Array,
  start: number,
  channels: number,
  weights: Taps,
  out: number,
  target: Float32Array,
  at: number,
): void {
  const low = weights.first[out] ?? 0;
  const n = weights.count[out] ?? 0;
  for (let c = 0; c < channels; c += 1) {
    let sum = 0;
    for (let k = 0; k < n; k += 1) {
      sum +=
        (weights.weights[out * weights.width + k] ?? 0) *
        (source[start + (low + k) * channels + c] ?? 0);
    }
    target[at + c] = sum;
  }
}

/**
 * Resamples each of `lines` lines of `inSize` pixels (`channels` values each) to `weights`' size, and writes
 * the result turned a quarter: two passes make a picture smaller both ways and leave it the right way round.
 */
function turnedPass(
  source: Float32Array,
  lines: number,
  inSize: number,
  channels: number,
  weights: Taps,
): Float32Array {
  const outSize = weights.first.length;
  const target = new Float32Array(outSize * lines * channels);
  for (let line = 0; line < lines; line += 1) {
    for (let out = 0; out < outSize; out += 1) {
      tap(
        source,
        line * inSize * channels,
        channels,
        weights,
        out,
        target,
        (out * lines + line) * channels,
      );
    }
  }
  return target;
}

/** The image's pixels inside `box`, row by row, `channels` values each as `value` makes them. */
function pixelsOf(
  image: ReaderImage,
  box: Box,
  channels: number,
  value: (data: Uint8ClampedArray, at: number, channel: number) => number,
): Float32Array {
  const pixels = new Float32Array(box.w * box.h * channels);
  for (let y = 0; y < box.h; y += 1) {
    for (let x = 0; x < box.w; x += 1) {
      const at = ((box.y + y) * image.width + box.x + x) * 4;
      for (let c = 0; c < channels; c += 1) {
        pixels[(y * box.w + x) * channels + c] = value(image.data, at, c);
      }
    }
  }
  return pixels;
}

/**
 * The image's pixels inside `box`, `channels` values each as `value` makes them, resampled to `outW` by
 * `outH`: row by row, the channels of a pixel side by side.
 */
function resample(
  image: ReaderImage,
  box: Box,
  outW: number,
  outH: number,
  channels: number,
  value: (data: Uint8ClampedArray, at: number, channel: number) => number,
): Float32Array {
  const across = turnedPass(
    pixelsOf(image, box, channels, value),
    box.h,
    box.w,
    channels,
    taps(box.w, outW),
  );
  return turnedPass(across, outW, box.h, channels, taps(box.h, outH));
}

/** A channel of a pixel, laid on white: a transparent pixel is read as white, as a page shows it on white. */
function onWhite(data: Uint8ClampedArray, at: number, channel: number): number {
  const alpha = (data[at + 3] ?? 255) / 255;
  return (data[at + channel] ?? 0) * alpha + 255 * (1 - alpha);
}

/** A pixel's grey, as Pillow's `convert('L')` makes it, laid on white. */
function grey(data: Uint8ClampedArray, at: number): number {
  return (
    (onWhite(data, at, 0) * 299 + onWhite(data, at, 1) * 587 + onWhite(data, at, 2) * 114) / 1000
  );
}

/** Whether the image is what its fields say: a size of whole numbers, and four bytes a pixel. */
export function isWholeImage(image: ReaderImage): boolean {
  return (
    Number.isSafeInteger(image.width) &&
    Number.isSafeInteger(image.height) &&
    image.width > 0 &&
    image.height > 0 &&
    image.data.length === image.width * image.height * 4
  );
}

// ---------------------------------------------------------------------------------------------------------
// The detector.

/** The detector's `images`: the whole image at 640 by 640, red, green and blue planes, 0 to 1. */
export function detectorInput(image: ReaderImage): Float32Array {
  const whole = { x: 0, y: 0, w: image.width, h: image.height };
  const pixels = resample(image, whole, DETECTOR_SIDE, DETECTOR_SIDE, 3, onWhite);
  const size = DETECTOR_SIDE * DETECTOR_SIDE;
  const planes = new Float32Array(size * 3);
  for (let i = 0; i < size; i += 1) {
    planes[i] = (pixels[i * 3] ?? 0) / 255;
    planes[size + i] = (pixels[i * 3 + 1] ?? 0) / 255;
    planes[2 * size + i] = (pixels[i * 3 + 2] ?? 0) / 255;
  }
  return planes;
}

/** The detector's `orig_target_sizes`: width first, then height, so that its boxes come in the image's pixels. */
export function detectorSizes(image: ReaderImage): BigInt64Array {
  return BigInt64Array.of(BigInt(image.width), BigInt(image.height));
}

/** The share of `a` that `b` covers. */
function covered(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? (w * h) / (a.w * a.h) : 0;
}

/**
 * The regions of text in the detector's answer: classes 1 and 2 at `SCORE_THRESHOLD` or more, boxes clipped
 * to the image and widened to whole pixels, a box that mostly overlaps a better one left out, the best
 * `MAX_READ_LINES` at most, best first. What is not a finite number is not a region.
 */
export function regionsOf(
  labels: ArrayLike<bigint | number>,
  boxes: ArrayLike<number>,
  scores: ArrayLike<number>,
  width: number,
  height: number,
): Region[] {
  const found: Region[] = [];
  const count = Math.min(labels.length, scores.length, Math.floor(boxes.length / 4));
  for (let i = 0; i < count; i += 1) {
    const label = Number(labels[i]);
    const score = Number(scores[i]);
    if (
      !TEXT_LABELS.includes(label) ||
      !Number.isFinite(score) ||
      score < SCORE_THRESHOLD ||
      score > 1
    ) {
      continue;
    }
    const corners = [0, 1, 2, 3].map((k) => Number(boxes[i * 4 + k]));
    if (!corners.every(Number.isFinite)) {
      continue;
    }
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = corners;
    const left = Math.max(0, Math.floor(Math.min(x1, x2)));
    const top = Math.max(0, Math.floor(Math.min(y1, y2)));
    const right = Math.min(width, Math.ceil(Math.max(x1, x2)));
    const bottom = Math.min(height, Math.ceil(Math.max(y1, y2)));
    if (right - left < MIN_REGION_SIDE || bottom - top < MIN_REGION_SIDE) {
      continue;
    }
    found.push({ x: left, y: top, w: right - left, h: bottom - top, score, label });
  }
  found.sort((a, b) => b.score - a.score);
  const kept: Region[] = [];
  for (const region of found) {
    if (kept.length >= MAX_READ_LINES) {
      break;
    }
    if (
      kept.every(
        (better) => Math.max(covered(region, better), covered(better, region)) < OVERLAP_LIMIT,
      )
    ) {
      kept.push(region);
    }
  }
  return kept;
}

/**
 * Regions in the order a page of Japanese manga is read: bands from the top (a region joins a band when half
 * of the shorter of the two lies side by side), and right to left inside a band.
 */
export function orderRegions<T extends Box>(regions: readonly T[]): T[] {
  const bands: { top: number; bottom: number; members: T[] }[] = [];
  for (const region of regions.toSorted((a, b) => a.y - b.y || b.x + b.w - (a.x + a.w))) {
    const bottom = region.y + region.h;
    const band = bands.find((candidate) => {
      const side = Math.min(bottom, candidate.bottom) - Math.max(region.y, candidate.top);
      return side >= 0.5 * Math.min(region.h, candidate.bottom - candidate.top);
    });
    if (band) {
      band.members.push(region);
      band.top = Math.min(band.top, region.y);
      band.bottom = Math.max(band.bottom, bottom);
    } else {
      bands.push({ top: region.y, bottom, members: [region] });
    }
  }
  return bands
    .toSorted((a, b) => a.top - b.top)
    .flatMap((band) => band.members.toSorted((a, b) => b.x + b.w - (a.x + a.w) || a.y - b.y));
}

// ---------------------------------------------------------------------------------------------------------
// The text reader.

/** The part of the image the text reader is given for `region`: the region with a margin, inside the image. */
export function cropBox(image: ReaderImage, region: Box): Box {
  const margin = Math.max(
    CROP_MARGIN_MIN,
    Math.round(Math.min(region.w, region.h) * CROP_MARGIN_SHARE),
  );
  const left = Math.max(0, region.x - margin);
  const top = Math.max(0, region.y - margin);
  const right = Math.min(image.width, region.x + region.w + margin);
  const bottom = Math.min(image.height, region.y + region.h + margin);
  return { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) };
}

/** The encoder's `pixel_values` for a region: grey, 224 by 224, three equal planes, -1 to 1. */
export function cropInput(image: ReaderImage, region: Box): Float32Array {
  const plane = resample(image, cropBox(image, region), CROP_SIDE, CROP_SIDE, 1, (data, at) =>
    grey(data, at),
  );
  const size = CROP_SIDE * CROP_SIDE;
  const result = new Float32Array(size * 3);
  for (let i = 0; i < size; i += 1) {
    const value = (plane[i] ?? 0) / 127.5 - 1;
    result[i] = value;
    result[size + i] = value;
    result[2 * size + i] = value;
  }
  return result;
}

/** The token the decoder chose last: the largest of the last position's `vocabSize` logits. */
export function nextToken(logits: ArrayLike<number>, vocabSize: number): number {
  const start = logits.length - vocabSize;
  let best = 0;
  let bestValue = -Infinity;
  for (let k = 0; k < vocabSize; k += 1) {
    const value = Number(logits[start + k]);
    if (value > bestValue) {
      bestValue = value;
      best = k;
    }
  }
  return best;
}

/** Whether a line is finished: its last token ends it, it is as long as a line may be, or it loops. */
export function finished(ids: readonly number[]): boolean {
  const last = ids.at(-1);
  if (last === END_TOKEN || ids.length > MAX_TOKENS) {
    return true;
  }
  if (ids.length - 1 < MAX_REPEATS) {
    return false;
  }
  return ids.slice(-MAX_REPEATS).every((id) => id === last);
}

/**
 * The vocabulary: one token a line, the line's number its id. `null` unless it is UTF-8 of `MAX_VOCAB` lines
 * at most, each of `MAX_TOKEN_LENGTH` characters at most, whose start and end tokens are where the reader
 * puts them.
 */
export function readVocab(bytes: Uint8Array): string[] | null {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return null;
  }
  const lines = text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  if (lines.at(-1) === '') {
    lines.pop();
  }
  if (lines.length > MAX_VOCAB || lines.some((line) => [...line].length > MAX_TOKEN_LENGTH)) {
    return null;
  }
  return lines[START_TOKEN] === '[CLS]' && lines[END_TOKEN] === '[SEP]' ? lines : null;
}

/**
 * A line's text from its tokens: what is not text left out (the start, the end, padding, the unknown), a
 * piece's `##` taken off, joined without spaces as Japanese is written. Then manga-ocr's own last step: white
 * space out, an ellipsis and a run of dots as that many full stops, and the narrow forms of ASCII made wide
 * (`?` is `？`), as the text it was trained on writes them.
 */
export function lineText(ids: readonly number[], vocab: readonly string[]): string {
  let text = '';
  for (const id of ids) {
    const token = vocab[id];
    if (token === undefined || SPECIAL_TOKENS.has(token)) {
      continue;
    }
    text += token.startsWith('##') ? token.slice(2) : token;
  }
  return text
    .replace(/\s+/gu, '')
    .replaceAll('…', '...')
    .replace(/[・.]{2,}/gu, (run) => '.'.repeat(run.length))
    .replace(/[!-~]/gu, (narrow) => String.fromCodePoint((narrow.codePointAt(0) ?? 0) + 0xfee0));
}

/** A line's text as the port takes it: `MAX_READ_LINE_LENGTH` code units at most, never half a character. */
export function cutLine(text: string): string {
  let cut = '';
  for (const character of text) {
    if (cut.length + character.length > MAX_READ_LINE_LENGTH) {
      break;
    }
    cut += character;
  }
  return cut;
}
