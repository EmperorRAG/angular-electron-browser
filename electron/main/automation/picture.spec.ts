import { describe, expect, it } from 'vitest';
import type { AreaAccount } from '../windows/page-area';
import {
  type Bitmap,
  HIGH_FIT,
  MASK_GREY,
  STANDARD_FIT,
  blank,
  checkBitmap,
  compose,
  composeFramed,
  copyInto,
  crop,
  fill,
  fitSize,
  fits,
  overInto,
  roundHalfEven,
  tokens,
} from './picture';

describe('roundHalfEven, Python’s round', () => {
  it('sends an exact half to the even neighbour', () => {
    expect(roundHalfEven(0.5)).toBe(0);
    expect(roundHalfEven(1.5)).toBe(2);
    expect(roundHalfEven(2.5)).toBe(2);
    expect(roundHalfEven(3.5)).toBe(4);
    expect(roundHalfEven(818.5)).toBe(818);
    expect(roundHalfEven(819.5)).toBe(820);
    expect(roundHalfEven(-2.5)).toBe(-2);
    expect(roundHalfEven(-3.5)).toBe(-4);
  });

  it('rounds anything else to the nearest', () => {
    expect(roundHalfEven(818.5000000000001)).toBe(819);
    expect(roundHalfEven(818.4999999999999)).toBe(818);
    expect(roundHalfEven(2.5000000000000004)).toBe(3);
    expect(roundHalfEven(2.4999999999999996)).toBe(2);
    expect(roundHalfEven(7)).toBe(7);
    expect(roundHalfEven(7.2)).toBe(7);
    expect(roundHalfEven(7.8)).toBe(8);
  });

  it('refuses what is not finite', () => {
    expect(() => roundHalfEven(Number.NaN)).toThrow(RangeError);
    expect(() => roundHalfEven(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe('the vision rule', () => {
  it('counts tokens by 28-pixel patches', () => {
    expect(tokens(1280, 840)).toBe(46 * 30);
    expect(tokens(28, 28)).toBe(1);
    expect(tokens(29, 28)).toBe(2);
  });

  it('has the reference’s two tiers', () => {
    expect(STANDARD_FIT).toEqual({ maxEdge: 1_568, maxTokens: 1_568 });
    expect(HIGH_FIT).toEqual({ maxEdge: 2_576, maxTokens: 4_784 });
  });

  const reference: readonly [number, number, string, string][] = [
    [1920, 1080, '1456x819', '1920x1080'],
    [1075, 1520, '924x1307', '1075x1520'],
    [1280, 840, '1280x840', '1280x840'],
    [2560, 1600, '1389x868', '2420x1512'],
    [3840, 2160, '1456x819', '2576x1449'],
    [1440, 900, '1389x868', '1440x900'],
    [480, 360, '480x360', '480x360'],
    [1568, 1568, '1092x1092', '1568x1568'],
    [5000, 10, '1568x3', '2576x5'],
    [10, 5000, '3x1568', '5x2576'],
    [1569, 1, '1568x1', '1569x1'],
  ];
  const show = (s: { width: number; height: number }): string => `${s.width}x${s.height}`;

  it.each(reference)('fits %i × %i as the reference does', (width, height, standard, high) => {
    expect(show(fitSize({ width, height }, STANDARD_FIT))).toBe(standard);
    expect(show(fitSize({ width, height }, HIGH_FIT))).toBe(high);
  });

  const halves: readonly [number, number, 'standard' | 'high', string, string][] = [
    [1500, 1075, 'standard', '1290x924', '1289x924'],
    [1500, 1125, 'standard', '1270x952', '1269x952'],
    [1500, 1143, 'standard', '1250x952', '1249x952'],
    [1500, 1920, 'standard', '962x1232', '963x1232'],
    [1653, 2320, 'high', '1624x2280', '1624x2279'],
    [1727, 2376, 'high', '1648x2268', '1649x2268'],
    [1740, 2240, 'high', '1696x2184', '1697x2184'],
    [1748, 2128, 'high', '1736x2114', '1736x2113'],
  ];

  it.each(halves)(
    'fits %i × %i (%s) with Python’s halves, not Math.round’s',
    (width, height, tier, right, wrong) => {
      const answer = show(
        fitSize({ width, height }, tier === 'standard' ? STANDARD_FIT : HIGH_FIT),
      );
      expect(answer).toBe(right);
      expect(answer).not.toBe(wrong);
    },
  );

  it('keeps a size that fits: 1280 × 840 is 1,380 tokens', () => {
    expect(fits(1280, 840, STANDARD_FIT)).toBe(true);
    expect(fitSize({ width: 1280, height: 840 }, STANDARD_FIT)).toEqual({
      width: 1280,
      height: 840,
    });
  });

  it('refuses a tier outside the limits', () => {
    const size = { width: 100, height: 100 };
    for (const fit of [
      { maxEdge: 199, maxTokens: 1_568 },
      { maxEdge: 2_577, maxTokens: 1_568 },
      { maxEdge: 1_568.5, maxTokens: 1_568 },
      { maxEdge: 1_568, maxTokens: 99 },
      { maxEdge: 1_568, maxTokens: 4_785 },
      { maxEdge: 1_568, maxTokens: Number.NaN },
    ]) {
      expect(() => fitSize(size, fit)).toThrow(RangeError);
    }
    expect(fitSize(size, { maxEdge: 200, maxTokens: 100 })).toEqual(size);
    expect(fitSize(size, { maxEdge: 2_576, maxTokens: 4_784 })).toEqual(size);
  });

  it('refuses a side that is not a positive integer', () => {
    for (const [width, height] of [
      [0, 10],
      [10, 0],
      [-1, 10],
      [10.5, 10],
      [Number.NaN, 10],
      [10, Number.POSITIVE_INFINITY],
    ]) {
      expect(() => fitSize({ width, height }, STANDARD_FIT)).toThrow(RangeError);
    }
  });

  it('always answers a size that fits and is never larger', () => {
    let seed = 7;
    const next = (): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed;
    };
    for (let i = 0; i < 400; i++) {
      const width = 1 + (next() % 6_000);
      const height = 1 + (next() % 6_000);
      for (const fit of [STANDARD_FIT, HIGH_FIT, { maxEdge: 200, maxTokens: 100 }]) {
        const out = fitSize({ width, height }, fit);
        expect(fits(out.width, out.height, fit)).toBe(true);
        expect(out.width).toBeLessThanOrEqual(width);
        expect(out.height).toBeLessThanOrEqual(height);
        expect(out.width).toBeGreaterThanOrEqual(1);
        expect(out.height).toBeGreaterThanOrEqual(1);
      }
    }
  });
});

type Px = readonly [number, number, number, number];

/** A bitmap whose every pixel is `px`. */
function solid(width: number, height: number, px: Px): Bitmap {
  const out = blank(width, height);
  for (let i = 0; i < width * height; i++) out.data.set(px, i * 4);
  return out;
}

function pixel(bitmap: Bitmap, x: number, y: number): number[] {
  const at = (y * bitmap.width + x) * 4;
  return [...bitmap.data.subarray(at, at + 4)];
}

function set(bitmap: Bitmap, x: number, y: number, px: Px): void {
  bitmap.data.set(px, (y * bitmap.width + x) * 4);
}

/** Every pixel, row by row. */
function rows(bitmap: Bitmap): number[][][] {
  const out: number[][][] = [];
  for (let y = 0; y < bitmap.height; y++) {
    const row: number[][] = [];
    for (let x = 0; x < bitmap.width; x++) row.push(pixel(bitmap, x, y));
    out.push(row);
  }
  return out;
}

const UI: Px = [10, 20, 30, 255];
const PAGE: Px = [200, 100, 40, 255];
const GREY: Px = [MASK_GREY, MASK_GREY, MASK_GREY, 0xff];
const CLEAR: Px = [0, 0, 0, 0];
const HALF: Px = [50, 60, 70, 128];
const DARK: Px = [9, 9, 9, 255];
/** HALF over PAGE: `src + dst × 127 / 255`, rounded: 50 + 100, 60 + 50, 70 + 20, 128 + 127. */
const HALF_OVER_PAGE = [150, 110, 90, 255];
/** HALF over GREY: 0x80 × 127 / 255 = 63.75, rounded to 64. */
const HALF_OVER_GREY = [114, 124, 134, 255];

function account(over: Partial<AreaAccount>): AreaAccount {
  return {
    size: { width: 4, height: 3 },
    ui: { x: 0, y: 0, width: 4, height: 3 },
    page: { x: 0, y: 1, width: 4, height: 2 },
    top: 'page',
    raised: false,
    notice: false,
    owed: false,
    ...over,
  };
}

describe('bitmaps', () => {
  it('refuses a bitmap whose bytes do not match its sides', () => {
    expect(() => checkBitmap({ data: new Uint8Array(15), width: 2, height: 2 })).toThrow(
      RangeError,
    );
    expect(() => checkBitmap({ data: new Uint8Array(16), width: 2.5, height: 2 })).toThrow(
      RangeError,
    );
    expect(() => checkBitmap({ data: new Uint8Array(0), width: -1, height: 0 })).toThrow(
      RangeError,
    );
    expect(() =>
      crop({ data: new Uint8Array(12), width: 2, height: 2 }, { x: 0, y: 0, width: 1, height: 1 }),
    ).toThrow(RangeError);
    expect(() =>
      copyInto(
        blank(2, 2),
        { data: new Uint8Array(3), width: 1, height: 1 },
        { x: 0, y: 0, width: 1, height: 1 },
      ),
    ).toThrow(RangeError);
    expect(() => blank(1.5, 1)).toThrow(RangeError);
    checkBitmap(blank(0, 0));
  });

  it('copies at a fractional rectangle with its edges rounded', () => {
    const canvas = blank(4, 4);
    copyInto(canvas, solid(2, 2, UI), { x: 0.6, y: 1.4, width: 2, height: 2 });
    // x: 0.6 → 1, 2.6 → 3; y: 1.4 → 1, 3.4 → 3.
    expect(rows(canvas)).toEqual([
      [[...CLEAR], [...CLEAR], [...CLEAR], [...CLEAR]],
      [[...CLEAR], [...UI], [...UI], [...CLEAR]],
      [[...CLEAR], [...UI], [...UI], [...CLEAR]],
      [[...CLEAR], [...CLEAR], [...CLEAR], [...CLEAR]],
    ]);
  });

  it('clips a rectangle past the canvas, on every side', () => {
    const source = blank(2, 2);
    set(source, 0, 0, [1, 1, 1, 255]);
    set(source, 1, 0, [2, 2, 2, 255]);
    set(source, 0, 1, [3, 3, 3, 255]);
    set(source, 1, 1, [4, 4, 4, 255]);
    const past = blank(4, 4);
    copyInto(past, source, { x: 3, y: 3, width: 2, height: 2 });
    expect(pixel(past, 3, 3)).toEqual([1, 1, 1, 255]);
    expect(past.data.reduce((a, b) => a + b, 0)).toBe(1 + 1 + 1 + 255);
    const before = blank(4, 4);
    copyInto(before, source, { x: -1, y: -1, width: 2, height: 2 });
    expect(pixel(before, 0, 0)).toEqual([4, 4, 4, 255]);
    expect(before.data.reduce((a, b) => a + b, 0)).toBe(4 + 4 + 4 + 255);
  });

  it('copies nothing for an empty rectangle or one wholly outside', () => {
    const canvas = blank(3, 3);
    copyInto(canvas, solid(2, 2, UI), { x: 1, y: 1, width: 0, height: 2 });
    copyInto(canvas, solid(2, 2, UI), { x: 1, y: 1, width: 0.4, height: 2 });
    copyInto(canvas, solid(2, 2, UI), { x: 5, y: 0, width: 2, height: 2 });
    overInto(canvas, solid(2, 2, UI), { x: 0, y: -4, width: 2, height: 2 });
    fill(canvas, { x: 0, y: 0, width: 3, height: 0 });
    expect(canvas.data.every((b) => b === 0)).toBe(true);
  });

  it('refuses a rectangle that is not made of finite numbers', () => {
    expect(() =>
      copyInto(blank(2, 2), solid(1, 1, UI), { x: Number.NaN, y: 0, width: 1, height: 1 }),
    ).toThrow(RangeError);
  });

  it('lays over with premultiplied alpha: an opaque pixel replaces, a clear one keeps', () => {
    const canvas = solid(3, 1, PAGE);
    const source = blank(3, 1);
    set(source, 0, 0, HALF);
    set(source, 1, 0, DARK);
    set(source, 2, 0, CLEAR);
    overInto(canvas, source, { x: 0, y: 0, width: 3, height: 1 });
    expect(rows(canvas)).toEqual([[HALF_OVER_PAGE, [...DARK], [...PAGE]]]);
  });

  it('clamps a blend at 255', () => {
    const canvas = solid(1, 1, [255, 255, 255, 255]);
    overInto(canvas, solid(1, 1, [200, 0, 0, 128]), { x: 0, y: 0, width: 1, height: 1 });
    // 200 + 127 → 255; 0 + 127; 0 + 127; 128 + 127.
    expect(pixel(canvas, 0, 0)).toEqual([255, 127, 127, 255]);
  });

  it('fills with an opaque grey', () => {
    const canvas = blank(3, 2);
    fill(canvas, { x: 1, y: 0, width: 5, height: 1 });
    expect(rows(canvas)).toEqual([
      [[...CLEAR], [...GREY], [...GREY]],
      [[...CLEAR], [...CLEAR], [...CLEAR]],
    ]);
  });

  it('crops exactly, clips, and refuses an empty rectangle', () => {
    const source = blank(3, 2);
    set(source, 1, 0, [1, 2, 3, 4]);
    set(source, 2, 1, [5, 6, 7, 8]);
    const part = crop(source, { x: 1, y: 0, width: 2, height: 2 });
    expect(part.width).toBe(2);
    expect(part.height).toBe(2);
    expect(rows(part)).toEqual([
      [
        [1, 2, 3, 4],
        [0, 0, 0, 0],
      ],
      [
        [0, 0, 0, 0],
        [5, 6, 7, 8],
      ],
    ]);
    expect(rows(crop(source, { x: 1.6, y: 0.6, width: 9, height: 9 }))).toEqual([[[5, 6, 7, 8]]]);
    expect(() => crop(source, { x: 1, y: 1, width: 0, height: 1 })).toThrow(RangeError);
    expect(() => crop(source, { x: 3, y: 0, width: 2, height: 2 })).toThrow(RangeError);
  });
});

describe('compose', () => {
  it('page on top: the UI first, then the page opaque into its rectangle', () => {
    const ui = solid(4, 3, UI);
    set(ui, 0, 1, HALF);
    const out = compose(account({ top: 'page' }), ui, solid(4, 2, PAGE), null);
    expect(rows(out)).toEqual([
      [[...UI], [...UI], [...UI], [...UI]],
      [[...PAGE], [...PAGE], [...PAGE], [...PAGE]],
      [[...PAGE], [...PAGE], [...PAGE], [...PAGE]],
    ]);
  });

  it('the UI raised: laid over the page inside its rectangle, copied as it is elsewhere', () => {
    const ui = solid(4, 3, CLEAR);
    set(ui, 0, 0, UI);
    set(ui, 1, 0, HALF); // outside the page: copied, not blended
    set(ui, 0, 1, HALF);
    set(ui, 1, 1, DARK);
    const out = compose(account({ top: 'ui', raised: true }), ui, solid(4, 2, PAGE), null);
    expect(rows(out)).toEqual([
      [[...UI], [...HALF], [...CLEAR], [...CLEAR]],
      [HALF_OVER_PAGE, [...DARK], [...PAGE], [...PAGE]],
      [[...PAGE], [...PAGE], [...PAGE], [...PAGE]],
    ]);
  });

  it('the UI raised over a page that takes some columns: blended inside them only', () => {
    const ui = solid(4, 3, HALF);
    const out = compose(
      account({ top: 'ui', raised: true, page: { x: 1, y: 1, width: 2, height: 2 } }),
      ui,
      solid(2, 2, PAGE),
      null,
    );
    expect(rows(out)).toEqual([
      [[...HALF], [...HALF], [...HALF], [...HALF]],
      [[...HALF], HALF_OVER_PAGE, HALF_OVER_PAGE, [...HALF]],
      [[...HALF], HALF_OVER_PAGE, HALF_OVER_PAGE, [...HALF]],
    ]);
  });

  it('a masked page is grey, and a raised UI still blends over it', () => {
    const ui = solid(4, 3, CLEAR);
    set(ui, 0, 0, UI);
    set(ui, 2, 2, HALF);
    const raised = compose(account({ top: 'ui', raised: true }), ui, null, 'site');
    expect(rows(raised)).toEqual([
      [[...UI], [...CLEAR], [...CLEAR], [...CLEAR]],
      [[...GREY], [...GREY], [...GREY], [...GREY]],
      [[...GREY], [...GREY], HALF_OVER_GREY, [...GREY]],
    ]);
    const onTop = compose(account({ top: 'page' }), solid(4, 3, UI), null, 'file');
    expect(rows(onTop)[0]).toEqual([[...UI], [...UI], [...UI], [...UI]]);
    expect(rows(onTop)[1]).toEqual([[...GREY], [...GREY], [...GREY], [...GREY]]);
  });

  it('the notice: the page fills the window, the notice laid over it', () => {
    const notice = blank(2, 1);
    set(notice, 0, 0, HALF);
    set(notice, 1, 0, DARK);
    const out = compose(
      account({
        notice: true,
        top: 'ui',
        page: { x: 0, y: 0, width: 4, height: 3 },
        ui: { x: 1, y: 0, width: 2, height: 1 },
      }),
      notice,
      solid(4, 3, PAGE),
      null,
    );
    expect(rows(out)).toEqual([
      [[...PAGE], HALF_OVER_PAGE, [...DARK], [...PAGE]],
      [[...PAGE], [...PAGE], [...PAGE], [...PAGE]],
      [[...PAGE], [...PAGE], [...PAGE], [...PAGE]],
    ]);
    const masked = compose(
      account({
        notice: true,
        page: { x: 0, y: 0, width: 4, height: 3 },
        ui: { x: 1, y: 0, width: 2, height: 1 },
      }),
      notice,
      null,
      'not-web',
    );
    expect(pixel(masked, 0, 0)).toEqual([...GREY]);
    expect(pixel(masked, 1, 0)).toEqual(HALF_OVER_GREY);
  });

  it('no page (an Oriel page drawn by the UI): the UI alone, copied', () => {
    const ui = solid(4, 3, UI);
    set(ui, 3, 2, HALF);
    const out = compose(account({ page: null, top: 'ui' }), ui, null, null);
    expect([...out.data]).toEqual([...ui.data]);
  });

  it('throws for a window that is not settled, and for a page given with a mask', () => {
    const ui = solid(4, 3, UI);
    const page = solid(4, 2, PAGE);
    expect(() => compose(account({ top: 'cover' }), ui, page, null)).toThrow(RangeError);
    expect(() => compose(account({ owed: true }), ui, page, null)).toThrow(RangeError);
    expect(() => compose(account({}), ui, page, 'site')).toThrow(RangeError);
    expect(() => compose(account({}), ui, null, null)).toThrow(RangeError);
    expect(() => compose(account({ page: null }), ui, page, null)).toThrow(RangeError);
  });

  it('composes at a scale, and only a region of it', () => {
    const ui = solid(8, 6, UI);
    const page = solid(8, 4, PAGE);
    const whole = compose(account({}), solid(4, 3, UI), solid(4, 2, PAGE), null);
    const doubled = composeFramed(account({}), ui, page, false, { scale: 2 });
    expect(doubled.width).toBe(8);
    expect(doubled.height).toBe(6);
    expect(pixel(doubled, 7, 1)).toEqual([...UI]);
    expect(pixel(doubled, 0, 2)).toEqual([...PAGE]);
    expect(pixel(whole, 0, 1)).toEqual([...PAGE]);
    const region = composeFramed(account({}), ui, page, false, {
      scale: 2,
      region: { x: 2, y: 1, width: 4, height: 2 },
    });
    expect(region.width).toBe(4);
    expect(region.height).toBe(2);
    expect(rows(region)).toEqual([
      [[...UI], [...UI], [...UI], [...UI]],
      [[...PAGE], [...PAGE], [...PAGE], [...PAGE]],
    ]);
    expect(() =>
      composeFramed(account({}), ui, page, false, {
        scale: 2,
        region: { x: 9, y: 0, width: 2, height: 2 },
      }),
    ).toThrow(RangeError);
  });
});
