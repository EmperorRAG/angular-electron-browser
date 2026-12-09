import { describe, expect, it } from 'vitest';
import type { ReaderImage } from './reader-backend';
import {
  CROP_SIDE,
  cropBox,
  cropInput,
  cutLine,
  DETECTOR_SIDE,
  detectorInput,
  detectorSizes,
  END_TOKEN,
  finished,
  isWholeImage,
  lineText,
  MAX_REPEATS,
  MAX_TOKENS,
  nextToken,
  orderRegions,
  readVocab,
  regionsOf,
  START_TOKEN,
} from './reader-pipeline';
import { MAX_READ_LINE_LENGTH, MAX_READ_LINES } from './reader-protocol';

/** An image of `width` by `height` whose pixel at (x, y) is `colour(x, y)`, RGBA. */
function image(
  width: number,
  height: number,
  colour: (x: number, y: number) => readonly [number, number, number, number],
): ReaderImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      data.set(colour(x, y), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

const PLANE = DETECTOR_SIDE * DETECTOR_SIDE;
const CROP_PLANE = CROP_SIDE * CROP_SIDE;

/** The detector's answer for these detections, padded to 300 queries as the model answers. */
function detections(found: readonly (readonly [number, number, number, number, number, number])[]) {
  const labels = new BigInt64Array(300);
  const boxes = new Float32Array(1200);
  const scores = new Float32Array(300);
  found.forEach(([label, score, x1, y1, x2, y2], i) => {
    labels[i] = BigInt(label);
    scores[i] = score;
    boxes.set([x1, y1, x2, y2], i * 4);
  });
  return { labels, boxes, scores };
}

describe("the detector's input", () => {
  it('is three planes of 640 by 640, red, green and blue, from 0 to 1', () => {
    const planes = detectorInput(image(100, 50, () => [255, 51, 0, 255]));
    expect(planes).toHaveLength(3 * PLANE);
    expect(planes[0]).toBeCloseTo(1, 5);
    expect(planes[PLANE + 12_345]).toBeCloseTo(0.2, 5);
    expect(planes[2 * PLANE + 999]).toBeCloseTo(0, 5);
  });

  it('keeps left left and top top, whatever the shape', () => {
    // Black on the left half, white on the right; and a picture twice as tall whose top half is black.
    const across = detectorInput(
      image(200, 100, (x) => (x < 100 ? [0, 0, 0, 255] : [255, 255, 255, 255])),
    );
    expect(across[100 * DETECTOR_SIDE + 50]).toBeCloseTo(0, 5);
    expect(across[100 * DETECTOR_SIDE + 600]).toBeCloseTo(1, 5);
    const down = detectorInput(
      image(100, 200, (_x, y) => (y < 100 ? [0, 0, 0, 255] : [255, 255, 255, 255])),
    );
    expect(down[50 * DETECTOR_SIDE + 300]).toBeCloseTo(0, 5);
    expect(down[600 * DETECTOR_SIDE + 300]).toBeCloseTo(1, 5);
    // The edge between them is an average, as Pillow's bilinear makes it, not a jump.
    expect(down[320 * DETECTOR_SIDE + 300]).toBeGreaterThan(0.2);
    expect(down[320 * DETECTOR_SIDE + 300]).toBeLessThan(0.8);
  });

  it('averages when it shrinks, so a fine pattern is grey and not a sample of it', () => {
    // One white column in four, four times too wide: a sample would see only black, an average a quarter.
    const lines = detectorInput(
      image(2560, 16, (x) => (x % 4 ? [0, 0, 0, 255] : [255, 255, 255, 255])),
    );
    for (const x of [10, 320, 630]) {
      expect(lines[30 * DETECTOR_SIDE + x]).toBeGreaterThan(0.2);
      expect(lines[30 * DETECTOR_SIDE + x]).toBeLessThan(0.3);
    }
  });

  it('reads a transparent pixel as white', () => {
    const planes = detectorInput(image(10, 10, () => [0, 0, 0, 0]));
    expect(planes[0]).toBeCloseTo(1, 5);
    expect(planes[2 * PLANE + 77]).toBeCloseTo(1, 5);
  });

  it("gives the picture's size width first, then height, as 64-bit integers", () => {
    expect([...detectorSizes(image(800, 1200, () => [0, 0, 0, 255]))]).toEqual([800n, 1200n]);
  });
});

describe('the regions of text in the detector’s answer', () => {
  it('keeps classes 1 and 2 at the threshold or more, best first, in whole pixels inside the picture', () => {
    const { labels, boxes, scores } = detections([
      [0, 0.99, 10, 10, 300, 300], // the bubble round the text
      [1, 0.9, 20.4, 30.6, 120.2, 200.9],
      [2, 0.95, -15, 250, 80, 330], // free text over the edge
      [1, 0.49, 200, 10, 300, 100], // below the threshold
    ]);
    expect(regionsOf(labels, boxes, scores, 320, 320)).toEqual([
      { x: 0, y: 250, w: 80, h: 70, score: expect.closeTo(0.95, 5), label: 2 },
      { x: 20, y: 30, w: 101, h: 171, score: expect.closeTo(0.9, 5), label: 1 },
    ]);
  });

  it('takes swapped corners, and leaves out what is not a number, too small or outside', () => {
    const { labels, boxes, scores } = detections([
      [1, 0.8, 100, 100, 40, 20],
      [1, Number.NaN, 0, 0, 50, 50],
      [1, 0.8, Number.NaN, 0, 50, 50],
      [1, 0.8, 200, 200, 205, 260], // 5 pixels across
      [1, 0.8, 500, 500, 600, 600], // outside the picture
      [1, 1.5, 0, 150, 50, 200], // a score no model gives
    ]);
    expect(regionsOf(labels, boxes, scores, 300, 300)).toEqual([
      { x: 40, y: 20, w: 60, h: 80, score: expect.closeTo(0.8, 5), label: 1 },
    ]);
  });

  it('reads the same text once when two boxes mostly overlap', () => {
    const { labels, boxes, scores } = detections([
      [1, 0.9, 100, 100, 200, 300],
      [2, 0.7, 105, 110, 195, 290], // inside the first
      [1, 0.6, 150, 100, 250, 300], // half over it: another text
    ]);
    expect(regionsOf(labels, boxes, scores, 400, 400).map((region) => region.x)).toEqual([
      100, 150,
    ]);
  });

  it(`keeps the best ${MAX_READ_LINES} at most`, () => {
    const found = Array.from(
      { length: 40 },
      (_, i) => [1, 0.5 + i / 100, i * 20, 0, i * 20 + 15, 15] as const,
    );
    const { labels, boxes, scores } = detections(found);
    const regions = regionsOf(labels, boxes, scores, 1000, 100);
    expect(regions).toHaveLength(MAX_READ_LINES);
    expect(regions[0]?.x).toBe(39 * 20);
    expect(Math.min(...regions.map((region) => region.x))).toBe(8 * 20);
  });
});

describe('the reading order', () => {
  const box = (x: number, y: number, w: number, h: number, name: string) => ({ x, y, w, h, name });

  it('goes by bands from the top, right to left inside a band', () => {
    const regions = [
      box(50, 40, 100, 300, 'top left'),
      box(600, 20, 100, 300, 'top right'),
      box(300, 60, 100, 200, 'top middle'),
      box(500, 700, 120, 300, 'bottom right'),
      box(80, 650, 120, 300, 'bottom left'),
    ];
    expect(orderRegions(regions).map((region) => region.name)).toEqual([
      'top right',
      'top middle',
      'top left',
      'bottom right',
      'bottom left',
    ]);
    // The regions given are left as they were.
    expect(regions[0]?.name).toBe('top left');
  });

  it('puts a region in a band only when half of it lies beside the band', () => {
    const regions = [box(0, 0, 100, 100, 'left'), box(300, 70, 100, 100, 'right, lower')];
    expect(orderRegions(regions).map((region) => region.name)).toEqual(['left', 'right, lower']);
    const beside = [box(0, 0, 100, 100, 'left'), box(300, 40, 100, 100, 'right, a little lower')];
    expect(orderRegions(beside).map((region) => region.name)).toEqual([
      'right, a little lower',
      'left',
    ]);
  });

  it('orders nothing as nothing', () => {
    expect(orderRegions([])).toEqual([]);
  });
});

describe("the text reader's input", () => {
  it('adds a margin round the region, inside the picture', () => {
    const picture = image(300, 200, () => [255, 255, 255, 255]);
    expect(cropBox(picture, { x: 100, y: 50, w: 100, h: 60 })).toEqual({
      x: 94,
      y: 44,
      w: 112,
      h: 72,
    });
    expect(cropBox(picture, { x: 2, y: 0, w: 20, h: 20 })).toEqual({ x: 0, y: 0, w: 26, h: 24 });
    expect(cropBox(picture, { x: 280, y: 180, w: 20, h: 20 })).toEqual({
      x: 276,
      y: 176,
      w: 24,
      h: 24,
    });
  });

  it('is grey in three equal planes of 224 by 224, from -1 to 1', () => {
    const red = cropInput(
      image(50, 50, () => [255, 0, 0, 255]),
      { x: 10, y: 10, w: 30, h: 30 },
    );
    expect(red).toHaveLength(3 * CROP_PLANE);
    const grey = (255 * 0.299) / 127.5 - 1;
    expect(red[0]).toBeCloseTo(grey, 4);
    expect(red[CROP_PLANE + 500]).toBeCloseTo(grey, 4);
    expect(red[2 * CROP_PLANE + 9_999]).toBeCloseTo(grey, 4);
    const white = cropInput(
      image(20, 20, () => [255, 255, 255, 255]),
      { x: 0, y: 0, w: 20, h: 20 },
    );
    expect(white[100]).toBeCloseTo(1, 5);
  });

  it('is the region and its margin, not the rest of the picture', () => {
    // White picture, a black square at 100 to 150; the crop of the square is dark in the middle and white
    // at its margin.
    const picture = image(300, 300, (x, y) =>
      x >= 100 && x < 150 && y >= 100 && y < 150 ? [0, 0, 0, 255] : [255, 255, 255, 255],
    );
    const crop = cropInput(picture, { x: 100, y: 100, w: 50, h: 50 });
    expect(crop[112 * CROP_SIDE + 112]).toBeCloseTo(-1, 3);
    expect(crop[2 * CROP_SIDE + 2]).toBeCloseTo(1, 3);
  });
});

describe('the greedy step', () => {
  it('takes the largest logit of the last position', () => {
    expect(nextToken(Float32Array.of(9, 0, 0, 0, 1, 7, 2, 3), 4)).toBe(1);
    expect(nextToken(Float32Array.of(-5, -1, -3), 3)).toBe(1);
  });

  it('finishes at the end token, at the length a line may have, or when one token repeats', () => {
    expect(finished([START_TOKEN])).toBe(false);
    expect(finished([START_TOKEN, 7, END_TOKEN])).toBe(true);
    expect(
      finished([START_TOKEN, ...Array.from({ length: MAX_TOKENS - 1 }, (_, i) => 10 + i)]),
    ).toBe(false);
    expect(finished([START_TOKEN, ...Array.from({ length: MAX_TOKENS }, (_, i) => 10 + i)])).toBe(
      true,
    );
    expect(finished([START_TOKEN, ...Array.from({ length: MAX_REPEATS - 1 }, () => 9)])).toBe(
      false,
    );
    expect(finished([START_TOKEN, ...Array.from({ length: MAX_REPEATS }, () => 9)])).toBe(true);
    expect(finished([START_TOKEN, 5, ...Array.from({ length: MAX_REPEATS - 1 }, () => 9)])).toBe(
      false,
    );
  });
});

describe('the vocabulary', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const VOCAB = '[PAD]\n[UNK]\n[CLS]\n[SEP]\n[MASK]\n猫\nが\n##き\n';

  it('is one token a line, the line its id', () => {
    expect(readVocab(bytes(VOCAB))).toEqual([
      '[PAD]',
      '[UNK]',
      '[CLS]',
      '[SEP]',
      '[MASK]',
      '猫',
      'が',
      '##き',
    ]);
    expect(readVocab(bytes(VOCAB.replaceAll('\n', '\r\n')))?.[5]).toBe('猫');
    expect(readVocab(bytes(VOCAB.slice(0, -1)))).toHaveLength(8);
  });

  it('is refused when it is not UTF-8, too long, or has no start and end where the reader puts them', () => {
    expect(readVocab(Uint8Array.of(0x5b, 0xff, 0x0a))).toBeNull();
    expect(readVocab(bytes(VOCAB + 'x\n'.repeat(6_144 - 8 + 1)))).toBeNull();
    expect(readVocab(bytes(VOCAB + 'x\n'.repeat(6_144 - 8)))).toHaveLength(6_144);
    expect(readVocab(bytes(`${VOCAB}${'a'.repeat(33)}\n`))).toBeNull();
    expect(readVocab(bytes(`${VOCAB}${'猫'.repeat(32)}\n`))).toHaveLength(9);
    expect(readVocab(bytes('[PAD]\n[UNK]\n[SEP]\n[CLS]\n'))).toBeNull();
    expect(readVocab(bytes(''))).toBeNull();
  });
});

describe("a line's text", () => {
  const vocab = [
    '[PAD]',
    '[UNK]',
    '[CLS]',
    '[SEP]',
    '[MASK]',
    '猫',
    'が',
    '好',
    '##き',
    '?',
    '…',
    '.',
    ' ',
    '!',
    '3',
  ];

  it('leaves out what is not text, takes off a piece’s marks and joins without spaces', () => {
    expect(lineText([2, 5, 6, 7, 8, 3, 0], vocab)).toBe('猫が好き');
    expect(lineText([2, 1, 5, 4, 12, 6, 99, -1], vocab)).toBe('猫が');
  });

  it('writes what it reads as manga-ocr writes it: wide ASCII, an ellipsis as full stops', () => {
    expect(lineText([2, 5, 9, 13], vocab)).toBe('猫？！');
    expect(lineText([2, 5, 10], vocab)).toBe('猫．．．');
    expect(lineText([2, 5, 11, 11, 6, 11], vocab)).toBe('猫．．が．');
    expect(lineText([2, 14, 5], vocab)).toBe('３猫');
  });

  it(`is cut to ${MAX_READ_LINE_LENGTH} code units, never inside a character`, () => {
    expect(cutLine('猫'.repeat(250))).toBe('猫'.repeat(MAX_READ_LINE_LENGTH));
    const wide = cutLine(`a${'𠀋'.repeat(150)}`);
    expect(wide).toHaveLength(MAX_READ_LINE_LENGTH - 1);
    expect(wide.endsWith('𠀋')).toBe(true);
    expect(cutLine('猫が')).toBe('猫が');
  });
});

describe('an image', () => {
  it('is whole when its bytes are four for each pixel of its size', () => {
    expect(isWholeImage({ width: 2, height: 3, data: new Uint8ClampedArray(24) })).toBe(true);
    expect(isWholeImage({ width: 2, height: 3, data: new Uint8ClampedArray(23) })).toBe(false);
    expect(isWholeImage({ width: 0, height: 0, data: new Uint8ClampedArray(0) })).toBe(false);
    expect(isWholeImage({ width: 1.5, height: 2, data: new Uint8ClampedArray(12) })).toBe(false);
  });
});
