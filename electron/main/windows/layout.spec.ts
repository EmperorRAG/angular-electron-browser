import { describe, expect, it } from 'vitest';
import { pageBounds, scaleInsets } from './layout';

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
