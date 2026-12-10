import { describe, expect, it } from 'vitest';
import { FITS, pointOf, regionOf, type Frame } from './frames';

/** A picture of `width`×`height` pixels whose `scale` is its pixels a point of the view, as `capture` answers. */
const frame = (scale: number, width = 1000, height = 500): Frame => ({
  width,
  height,
  viewport: { width: width / scale, height: height / scale },
  scale,
});

describe('pointOf', () => {
  it('turns a coordinate into points exactly, at scale 1, 2 and 0.62 (pixels a point)', () => {
    expect(pointOf(frame(1), 'tab 1', null, [10, 20])).toEqual({
      ok: true,
      value: { x: 10, y: 20 },
    });
    expect(pointOf(frame(2), 'tab 1', null, [10.5, 20])).toEqual({
      ok: true,
      value: { x: 5.25, y: 10 },
    });
    expect(pointOf(frame(0.62), 'tab 1', null, [333, 17])).toEqual({
      ok: true,
      value: { x: 333 / 0.62, y: 17 / 0.62 },
    });
  });

  it('reads scale as pixels a point: a picture larger than its view puts pixel 1,000 at 855.6 points', () => {
    // The standard tier of a 1,280-point page: 1,496 pixels wide, scale 1496 / 1280 (AM-4, the automation service).
    const held: Frame = {
      width: 1496,
      height: 801,
      viewport: { width: 1280, height: 686 },
      scale: 1496 / 1280,
    };
    const point = pointOf(held, 'tab 1', { width: 1280, height: 686 }, [1000, 0]);
    expect(point.ok && point.value.x).toBeCloseTo(855.615, 3);
    const edge = pointOf(held, 'tab 1', null, [1496, 801]);
    expect(edge.ok && edge.value.x).toBeCloseTo(1280, 9);
  });

  it('takes the picture edges and refuses a coordinate outside, naming its size', () => {
    expect(pointOf(frame(1), 'tab 1', null, [0, 0]).ok).toBe(true);
    expect(pointOf(frame(1), 'tab 1', null, [1000, 500]).ok).toBe(true);
    const outside = pointOf(frame(1), 'tab 1', null, [1001, 10]);
    expect(outside).toMatchObject({ ok: false, code: 'arguments' });
    expect(!outside.ok && outside.message).toContain('1000×500 pixels');
  });

  it('answers stale-shot without a frame', () => {
    expect(pointOf(undefined, 'tab 3', null, [1, 1])).toEqual({
      ok: false,
      code: 'stale-shot',
      message:
        "Take a screenshot of tab 3 first: coordinates are read in the last screenshot's picture.",
    });
  });

  it('answers stale-shot when the view changed size, and goes by the frame alone when nothing says', () => {
    const held = frame(1);
    expect(pointOf(held, 'tab 3', { width: 1000, height: 400 }, [1, 1])).toEqual({
      ok: false,
      code: 'stale-shot',
      message: 'Tab 3 has changed size since the last screenshot; take a screenshot again.',
    });
    expect(pointOf(held, 'tab 3', { width: 1000, height: 500 }, [1, 1]).ok).toBe(true);
    expect(pointOf(held, 'tab 3', null, [1, 1]).ok).toBe(true);
  });
});

describe('regionOf', () => {
  it("turns zoom's region into points and leaves the frame as it was", () => {
    const held = frame(2);
    const copy = structuredClone(held);
    expect(regionOf(held, 'window 2', null, [10, 20, 110, 70])).toEqual({
      ok: true,
      value: { x: 5, y: 10, width: 50, height: 25 },
    });
    expect(held).toEqual(copy);
  });

  it('refuses a region outside the picture, and answers stale-shot without a frame', () => {
    expect(regionOf(frame(1), 'tab 1', null, [0, 0, 1001, 10])).toMatchObject({
      ok: false,
      code: 'arguments',
    });
    expect(regionOf(undefined, 'tab 1', null, [0, 0, 10, 10])).toMatchObject({
      ok: false,
      code: 'stale-shot',
    });
  });
});

describe('FITS', () => {
  it('holds the standard and the high tier as the table says', () => {
    expect(FITS).toEqual({
      standard: { maxEdge: 1568, maxTokens: 1568 },
      high: { maxEdge: 2576, maxTokens: 4784 },
    });
  });
});
