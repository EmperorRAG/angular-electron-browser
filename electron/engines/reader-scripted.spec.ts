import { describe, expect, it, vi } from 'vitest';
import type { ReaderImage } from './reader-backend';
import { createScriptedReader, scriptedRead, SLOW_MS } from './reader-scripted';

type Colour = readonly [number, number, number];

const RED: Colour = [255, 0, 0];
const GREEN: Colour = [0, 255, 0];
const BLUE: Colour = [0, 0, 255];
const YELLOW: Colour = [255, 255, 0];
const CYAN: Colour = [0, 255, 255];
const MAGENTA: Colour = [255, 0, 255];

interface Patch {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly colour: Colour;
  readonly alpha?: number;
}

/** A white picture with coloured rectangles on it. */
function picture(width: number, height: number, patches: readonly Patch[] = []): ReaderImage {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const { x, y, w, h, colour, alpha = 255 } of patches) {
    for (let row = y; row < y + h; row++) {
      for (let column = x; column < x + w; column++) {
        const at = (row * width + column) * 4;
        data.set([...colour, alpha], at);
      }
    }
  }
  return { width, height, data };
}

describe('the reader that answers by rule', () => {
  it('reads each key colour as its text, its box round all of its pixels, from the top', () => {
    const image = picture(100, 80, [
      { x: 10, y: 50, w: 20, h: 10, colour: BLUE },
      { x: 60, y: 5, w: 30, h: 8, colour: RED },
      { x: 5, y: 20, w: 4, h: 4, colour: GREEN },
      // A second patch of green: one region round both.
      { x: 40, y: 30, w: 2, h: 3, colour: GREEN },
      { x: 70, y: 70, w: 5, h: 5, colour: YELLOW },
    ]);
    expect(scriptedRead(image)).toEqual({
      ok: true,
      slow: false,
      lines: [
        { x: 60, y: 5, w: 30, h: 8, text: 'こんにちは' },
        { x: 5, y: 20, w: 37, h: 13, text: '世界' },
        { x: 10, y: 50, w: 20, h: 10, text: '猫' },
        { x: 70, y: 70, w: 5, h: 5, text: '<b>猫</b>' },
      ],
    });
  });

  it('orders regions side by side from the right, as the real reader does', () => {
    const image = picture(50, 20, [
      { x: 30, y: 2, w: 5, h: 5, colour: RED },
      { x: 3, y: 2, w: 5, h: 9, colour: BLUE },
    ]);
    const answer = scriptedRead(image);
    expect(answer.ok && answer.lines.map((line) => line.text)).toEqual(['こんにちは', '猫']);
  });

  it('takes a channel as on above 250 and off under 6, and nothing in between', () => {
    const near = picture(20, 10, [
      { x: 0, y: 0, w: 2, h: 2, colour: [251, 5, 5] },
      { x: 10, y: 0, w: 2, h: 2, colour: [250, 0, 0] },
      { x: 0, y: 5, w: 2, h: 2, colour: [0, 6, 255] },
    ]);
    expect(scriptedRead(near)).toEqual({
      ok: true,
      slow: false,
      lines: [{ x: 0, y: 0, w: 2, h: 2, text: 'こんにちは' }],
    });
  });

  it('reads neither white, black, grey nor a pixel that is not opaque', () => {
    const image = picture(20, 20, [
      { x: 0, y: 0, w: 5, h: 5, colour: [0, 0, 0] },
      { x: 5, y: 5, w: 5, h: 5, colour: [128, 128, 128] },
      { x: 10, y: 10, w: 5, h: 5, colour: RED, alpha: 250 },
    ]);
    expect(scriptedRead(image)).toEqual({ ok: true, slow: false, lines: [] });
  });

  it('is slow for cyan, and fails the picture for magenta', () => {
    expect(scriptedRead(picture(10, 10, [{ x: 1, y: 1, w: 2, h: 2, colour: CYAN }]))).toEqual({
      ok: true,
      slow: true,
      lines: [{ x: 1, y: 1, w: 2, h: 2, text: '猫' }],
    });
    expect(
      scriptedRead(
        picture(10, 10, [
          { x: 1, y: 1, w: 2, h: 2, colour: RED },
          { x: 5, y: 5, w: 1, h: 1, colour: MAGENTA },
        ]),
      ),
    ).toEqual({ ok: false });
  });

  it('starts, takes any files, reads only a language it holds, and lets one go', async () => {
    const wait = vi.fn(() => Promise.resolve());
    const reader = createScriptedReader(wait);
    const image = picture(10, 10, [{ x: 2, y: 3, w: 4, h: 5, colour: RED }]);
    const files = {
      detector: new Uint8Array(1),
      encoder: new Uint8Array(0),
      decoder: new Uint8Array(2),
      vocab: new Uint8Array(3),
    };
    await expect(reader.start()).resolves.toBe(true);
    await expect(reader.read('ja', image)).resolves.toBeNull();
    await expect(reader.load('ja', files)).resolves.toBe(true);
    await expect(reader.read('ja', image)).resolves.toEqual([
      { x: 2, y: 3, w: 4, h: 5, text: 'こんにちは' },
    ]);
    await expect(reader.read('zh', image)).resolves.toBeNull();
    await reader.drop('ja');
    await expect(reader.read('ja', image)).resolves.toBeNull();
    expect(wait).not.toHaveBeenCalled();
  });

  it('waits before a slow answer, and answers a failed read with null', async () => {
    const wait = vi.fn(() => Promise.resolve());
    const reader = createScriptedReader(wait);
    await reader.load('ja', {
      detector: new Uint8Array(0),
      encoder: new Uint8Array(0),
      decoder: new Uint8Array(0),
      vocab: new Uint8Array(0),
    });
    await expect(
      reader.read('ja', picture(10, 10, [{ x: 0, y: 0, w: 1, h: 1, colour: CYAN }])),
    ).resolves.toHaveLength(1);
    expect(wait).toHaveBeenCalledExactlyOnceWith(SLOW_MS);
    await expect(
      reader.read('ja', picture(10, 10, [{ x: 0, y: 0, w: 1, h: 1, colour: MAGENTA }])),
    ).resolves.toBeNull();
  });
});
