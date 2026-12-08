import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MIN_WINDOW, NOTICE, noticeBounds, pageBounds, scaleInsets } from './layout';

describe('scaleInsets', () => {
  it('turns CSS pixels into window coordinates', () => {
    expect(scaleInsets({ top: 109, right: 0, bottom: 0, left: 0 }, 1)).toEqual({
      top: 109,
      right: 0,
      bottom: 0,
      left: 0,
    });
    expect(scaleInsets({ top: 100, right: 10, bottom: 20.4, left: 0.6 }, 1.25)).toEqual({
      top: 125,
      right: 13,
      bottom: 26,
      left: 1,
    });
  });

  it('treats a zoom factor it cannot use as 1', () => {
    expect(scaleInsets({ top: 10, right: 0, bottom: 0, left: 0 }, 0).top).toBe(10);
    expect(scaleInsets({ top: 10, right: 0, bottom: 0, left: 0 }, Number.NaN).top).toBe(10);
  });
});

describe('pageBounds', () => {
  it('is the content area minus the insets', () => {
    expect(
      pageBounds({ width: 1280, height: 840 }, { top: 109, right: 0, bottom: 48, left: 0 }),
    ).toEqual({
      x: 0,
      y: 109,
      width: 1280,
      height: 683,
    });
  });

  it('never goes negative or outside the window', () => {
    expect(
      pageBounds({ width: 300, height: 100 }, { top: 150, right: 200, bottom: 10, left: 200 }),
    ).toEqual({
      x: 200,
      y: 100,
      width: 0,
      height: 0,
    });
  });
});

describe('noticeBounds', () => {
  it('centres the notice under the top edge', () => {
    expect(noticeBounds({ width: 1280, height: 840 })).toEqual({
      x: 360,
      y: 24,
      width: 560,
      height: 64,
    });
    expect(noticeBounds({ width: 1728, height: 1084 })).toEqual({
      x: 584,
      y: 24,
      width: 560,
      height: 64,
    });
  });

  it('keeps to whole pixels in a window of an odd width', () => {
    expect(noticeBounds({ width: 1281, height: 840 })).toEqual({
      x: 360,
      y: 24,
      width: 560,
      height: 64,
    });
  });

  it('leaves room at each side in a window too narrow for it', () => {
    expect(noticeBounds({ width: MIN_WINDOW.width, height: MIN_WINDOW.height })).toEqual({
      x: 16,
      y: 24,
      width: 448,
      height: 64,
    });
  });

  it('never goes negative or outside the window', () => {
    expect(noticeBounds({ width: 20, height: 50 })).toEqual({ x: 10, y: 24, width: 0, height: 26 });
    expect(noticeBounds({ width: 0, height: 0 })).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });
});

// The window UI reads from the height of its view which of the two it is to draw: the window's own parts, or
// the notice of a page that has the whole screen and nothing else. That holds only while a view as low as the
// notice cannot be a window.
describe('the height that tells the window UI it is the notice', () => {
  const ROOT = path.resolve(import.meta.dirname, '../../..');
  const NOTICE_FOLDER = 'projects/browser/src/app/shell/fullscreen-notice';
  const read = (file: string): string => readFileSync(path.join(ROOT, NOTICE_FOLDER, file), 'utf8');
  /** The one `(max-height: …px)` a file states, in pixels. */
  function maxHeight(source: string): number {
    const found = [...source.matchAll(/^[^/\n]*'\(max-height: (\d+)px\)'/gm)];
    expect(found).toHaveLength(1);
    return Number(found[0]?.[1]);
  }

  it('is the same for the styles and for the script', () => {
    expect(maxHeight(read('_viewport.scss'))).toBe(maxHeight(read('notice-viewport.ts')));
  });

  it('lies between the notice and the smallest window, with room on both sides', () => {
    const limit = maxHeight(read('_viewport.scss'));
    // Room on both sides: a view that comes out a few pixels higher than it was asked to be is still the
    // notice, and a window is the window by a wide margin.
    expect(limit).toBeGreaterThanOrEqual(NOTICE.height * 1.5);
    expect(limit * 3).toBeLessThan(MIN_WINDOW.height);
  });
});
