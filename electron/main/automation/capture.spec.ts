import { describe, expect, it } from 'vitest';
import type { AreaAccount } from '../windows/page-area';
import { composeWindow, cropPicture } from './capture';
import type { Picture } from './doors';
import { MASK_GREY } from './picture';

type Px = readonly [number, number, number, number];
const UI: Px = [10, 20, 30, 255];
const PAGE: Px = [200, 100, 40, 255];
const GREY: Px = [MASK_GREY, MASK_GREY, MASK_GREY, 255];

function solid(width: number, height: number, px: Px, scale = 1): Picture {
  const bitmap = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) bitmap.set(px, i * 4);
  return { bitmap, width, height, scale };
}

function settledAccount(over: Partial<AreaAccount> = {}): AreaAccount {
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

/** One pixel of a picture, as four numbers. */
const pixel = (picture: Picture | null, x: number, y: number): number[] => {
  const at = (y * (picture?.width ?? 0) + x) * 4;
  return [...(picture?.bitmap.subarray(at, at + 4) ?? [])];
};

describe('composeWindow and cropPicture', () => {
  it('composes pictures, and answers null while the window is not settled', () => {
    const out = composeWindow(settledAccount(), solid(4, 3, UI), solid(4, 2, PAGE), false);
    expect(out?.width).toBe(4);
    expect(out?.height).toBe(3);
    expect([...(out?.bitmap.subarray(4 * 4, 4 * 4 + 4) ?? [])]).toEqual([...PAGE]);
    expect(composeWindow(settledAccount({ top: 'cover' }), solid(4, 3, UI), null, true)).toBeNull();
    expect(composeWindow(settledAccount({ owed: true }), solid(4, 3, UI), null, true)).toBeNull();
    expect(() => composeWindow(settledAccount(), solid(4, 3, UI), solid(4, 2, PAGE), true)).toThrow(
      RangeError,
    );
  });

  it('paints the page’s rectangle grey when the page may not be shown, and keeps the UI around it', () => {
    const out = composeWindow(settledAccount(), solid(4, 3, UI), null, true);
    expect(pixel(out, 0, 0)).toEqual([...UI]);
    expect(pixel(out, 0, 1)).toEqual([...GREY]);
    expect(pixel(out, 3, 2)).toEqual([...GREY]);
  });

  it('refuses a picture without a positive scale', () => {
    expect(() => composeWindow(settledAccount(), solid(4, 3, UI, 0), null, true)).toThrow(
      RangeError,
    );
    expect(() =>
      cropPicture(solid(4, 3, UI, Number.NaN), { x: 0, y: 0, width: 1, height: 1 }),
    ).toThrow(RangeError);
  });

  it('crops a region in DIP at the picture’s scale, null outside', () => {
    const picture = solid(8, 6, PAGE, 2);
    const part = cropPicture(picture, { x: 1, y: 1, width: 2, height: 1 });
    expect(part?.width).toBe(4);
    expect(part?.height).toBe(2);
    expect(part?.scale).toBe(2);
    expect(cropPicture(picture, { x: 4, y: 0, width: 2, height: 2 })).toBeNull();
  });
});
