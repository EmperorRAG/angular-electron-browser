import { describe, expect, it, vi } from 'vitest';
import type { Size } from '../windows/layout';
import type { AreaAccount } from '../windows/page-area';
import {
  type CaptureRequest,
  type ImageKit,
  type Shot,
  composeWindow,
  createCapture,
  createCaptureLimiter,
  cropPicture,
} from './capture';
import type { PageMethod, Picture, TabDoor, UiMethod, ViewDoor, WindowDoor } from './doors';
import { MASK_GREY, STANDARD_FIT } from './picture';

type Px = readonly [number, number, number, number];
const UI: Px = [10, 20, 30, 255];
const PAGE: Px = [200, 100, 40, 255];
const GREY: Px = [MASK_GREY, MASK_GREY, MASK_GREY, 255];

function solid(width: number, height: number, px: Px, scale = 1): Picture {
  const bitmap = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) bitmap.set(px, i * 4);
  return { bitmap, width, height, scale };
}

const text = (bytes: Uint8Array, length: number): string =>
  String.fromCharCode(...bytes.subarray(0, length));

/** A kit that resizes by nearest neighbour and encodes to a tagged byte string: `JPEG80:` or `PNG:`, then the bitmap. */
function fakeKit(): ImageKit & { resized: Size[] } {
  const tagged = (tag: string, picture: Picture): Uint8Array => {
    const out = new Uint8Array(tag.length + picture.bitmap.length);
    for (let i = 0; i < tag.length; i++) out[i] = tag.charCodeAt(i);
    out.set(picture.bitmap, tag.length);
    return out;
  };
  const resized: Size[] = [];
  return {
    resized,
    resize(picture, size) {
      resized.push(size);
      const bitmap = new Uint8Array(size.width * size.height * 4);
      for (let y = 0; y < size.height; y++) {
        const sy = Math.min(picture.height - 1, Math.floor((y * picture.height) / size.height));
        for (let x = 0; x < size.width; x++) {
          const sx = Math.min(picture.width - 1, Math.floor((x * picture.width) / size.width));
          const from = (sy * picture.width + sx) * 4;
          bitmap.set(picture.bitmap.subarray(from, from + 4), (y * size.width + x) * 4);
        }
      }
      return { bitmap, width: size.width, height: size.height, scale: 99 };
    },
    jpeg: (picture, quality) => tagged(`JPEG${quality}:`, picture),
    png: (picture) => tagged('PNG:', picture),
  };
}

function clock(): {
  now(): number;
  wait(ms: number): Promise<void>;
  waits: number[];
  advance(ms: number): void;
} {
  let t = 1_000;
  const waits: number[] = [];
  return {
    waits,
    now: () => t,
    wait: (ms) => {
      waits.push(ms);
      t += ms;
      return Promise.resolve();
    },
    advance: (ms) => {
      t += ms;
    },
  };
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

function viewDoor<M extends PageMethod>(
  pictures: () => Picture | null,
): ViewDoor<M> & { capture: ReturnType<typeof vi.fn> } {
  return {
    protocol: {} as ViewDoor<M>['protocol'],
    size: () => ({ width: 4, height: 3 }),
    zoom: () => 1,
    capture: vi.fn(() => Promise.resolve(pictures())),
    input: () => true,
  };
}

function windowDoor(
  account: () => AreaAccount,
  ui: () => Picture | null,
  windowId = 'w1',
): WindowDoor & {
  ui: ViewDoor<UiMethod> & { capture: ReturnType<typeof vi.fn> };
  account: ReturnType<typeof vi.fn>;
} {
  return {
    windowId,
    ui: viewDoor<UiMethod>(ui),
    account: vi.fn(account),
    activeTab: () => 't1',
    keyboard: () => 'page',
    isModal: () => false,
    asking: () => false,
    runCommand: () => undefined,
    contentSize: () => ({ width: 4, height: 3 }),
    resize: (size) => size,
    ask: (() => Promise.resolve('no')) as unknown as WindowDoor['ask'],
  };
}

/** Answers from a list, the last one repeated. */
function sequence<T>(items: readonly T[]): () => T {
  let i = 0;
  return () => items[Math.min(i++, items.length - 1)];
}

const JPEG: CaptureRequest = { fit: STANDARD_FIT, format: 'jpeg' };

/** The bitmap inside a fake encoding, pixel by pixel. */
function pixelsOf(shot: Shot, tag: string): number[][] {
  const bytes = [...shot.data.subarray(tag.length)];
  const out: number[][] = [];
  for (let i = 0; i < bytes.length; i += 4) out.push(bytes.slice(i, i + 4));
  return out;
}

const capture = (time: ReturnType<typeof clock>, kit: ImageKit = fakeKit()) =>
  createCapture({ images: kit, ...time });

describe('createCaptureLimiter', () => {
  it('lets two captures of one key through within a second, and a third only after it', () => {
    let t = 0;
    const limiter = createCaptureLimiter({ now: () => t, perSecond: 2 });
    expect(limiter.take('a')).toBe(true);
    t = 400;
    expect(limiter.take('a')).toBe(true);
    t = 999;
    expect(limiter.take('a')).toBe(false);
    expect(limiter.take('b')).toBe(true);
    t = 1_000;
    expect(limiter.take('a')).toBe(true);
    expect(limiter.take('a')).toBe(false);
    t = 1_400;
    expect(limiter.take('a')).toBe(true);
  });

  it('forgets keys whose captures are old', () => {
    let t = 0;
    const limiter = createCaptureLimiter({ now: () => t, perSecond: 1 });
    for (let i = 0; i < 300; i++) expect(limiter.take(`k${i}`)).toBe(true);
    t = 2_000;
    for (let i = 0; i < 300; i++) expect(limiter.take(`k${i}`)).toBe(true);
    expect(limiter.take('k0')).toBe(false);
  });
});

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

  it('crops a region in DIP at the picture’s scale, null outside', () => {
    const picture = solid(8, 6, PAGE, 2);
    const part = cropPicture(picture, { x: 1, y: 1, width: 2, height: 1 });
    expect(part?.width).toBe(4);
    expect(part?.height).toBe(2);
    expect(part?.scale).toBe(2);
    expect(cropPicture(picture, { x: 4, y: 0, width: 2, height: 2 })).toBeNull();
  });
});

describe('createCapture: the window', () => {
  it('waits for a window that is not settled, and captures once it clears', async () => {
    const time = clock();
    const start = time.now();
    const owed = settledAccount({ owed: true });
    const door = windowDoor(
      () => (time.now() - start < 100 ? owed : settledAccount()),
      () => solid(4, 3, UI),
    );
    const page = viewDoor<PageMethod>(() => solid(4, 2, PAGE));
    const capture = createCapture({ images: fakeKit(), ...time });
    const shot = await capture.window(door, page, null, JPEG);
    expect(time.waits).toEqual([50, 50]);
    expect(shot).toMatchObject({ width: 4, height: 3, scale: 1, mime: 'image/jpeg', masked: null });
    expect(door.ui.capture).toHaveBeenCalledTimes(1);
    expect(page.capture).toHaveBeenCalledTimes(1);
  });

  it('answers busy for a window still owed after 500 ms, and captures nothing', async () => {
    const time = clock();
    const door = windowDoor(
      () => settledAccount({ owed: true }),
      () => solid(4, 3, UI),
    );
    const capture = createCapture({ images: fakeKit(), ...time });
    expect(await capture.window(door, null, null, JPEG)).toBe('busy');
    expect(time.waits.reduce((a, b) => a + b, 0)).toBe(500);
    expect(door.ui.capture).not.toHaveBeenCalled();
    const covered = windowDoor(
      () => settledAccount({ top: 'cover' }),
      () => solid(4, 3, UI),
      'w2',
    );
    expect(await capture.window(covered, null, null, JPEG)).toBe('busy');
  });

  it('captures anew when the account changed between its two reads, once', async () => {
    const time = clock();
    const first = settledAccount();
    const second = settledAccount({ top: 'ui', raised: true });
    const door = windowDoor(sequence([first, second]), () => solid(4, 3, UI));
    const page = viewDoor<PageMethod>(() => solid(4, 2, PAGE));
    const capture = createCapture({ images: fakeKit(), ...time });
    const shot = await capture.window(door, page, null, JPEG);
    expect(typeof shot).toBe('object');
    expect(door.ui.capture).toHaveBeenCalledTimes(2);
    expect(page.capture).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['ui', settledAccount({ ui: { x: 1, y: 0, width: 3, height: 1 } })],
    ['notice', settledAccount({ notice: true })],
    ['raised', settledAccount({ raised: true })],
    ['top', settledAccount({ top: 'ui' })],
    ['size', settledAccount({ size: { width: 5, height: 3 } })],
    ['page', settledAccount({ page: { x: 0, y: 2, width: 4, height: 1 } })],
  ] as const)('captures anew when only the account’s %s changed', async (_field, changed) => {
    const time = clock();
    const door = windowDoor(sequence([settledAccount(), changed]), () => solid(4, 3, UI));
    const page = viewDoor<PageMethod>(() => solid(4, 2, PAGE));
    await capture(time).window(door, page, null, JPEG);
    expect(door.ui.capture).toHaveBeenCalledTimes(2);
    expect(page.capture).toHaveBeenCalledTimes(2);
  });

  it('answers busy when the account changed twice', async () => {
    const time = clock();
    const door = windowDoor(
      sequence([
        settledAccount(),
        settledAccount({ size: { width: 5, height: 3 } }),
        settledAccount({ size: { width: 5, height: 3 } }),
        settledAccount({ page: { x: 0, y: 2, width: 4, height: 1 } }),
      ]),
      () => solid(4, 3, UI),
    );
    const capture = createCapture({ images: fakeKit(), ...time });
    expect(
      await capture.window(
        door,
        viewDoor<PageMethod>(() => solid(4, 2, PAGE)),
        null,
        JPEG,
      ),
    ).toBe('busy');
    expect(door.ui.capture).toHaveBeenCalledTimes(2);
  });

  it('answers gone for a null picture, busy for an empty one', async () => {
    const time = clock();
    const capture = createCapture({ images: fakeKit(), ...time });
    const goneUi = windowDoor(
      () => settledAccount(),
      () => null,
      'a',
    );
    expect(
      await capture.window(
        goneUi,
        viewDoor<PageMethod>(() => solid(4, 2, PAGE)),
        null,
        JPEG,
      ),
    ).toBe('gone');
    const gonePage = windowDoor(
      () => settledAccount(),
      () => solid(4, 3, UI),
      'b',
    );
    expect(
      await capture.window(
        gonePage,
        viewDoor<PageMethod>(() => null),
        null,
        JPEG,
      ),
    ).toBe('gone');
    const noDoor = windowDoor(
      () => settledAccount(),
      () => solid(4, 3, UI),
      'c',
    );
    expect(await capture.window(noDoor, null, null, JPEG)).toBe('gone');
    const empty = windowDoor(
      () => settledAccount(),
      () => solid(0, 0, UI),
      'd',
    );
    expect(
      await capture.window(
        empty,
        viewDoor<PageMethod>(() => solid(4, 2, PAGE)),
        null,
        JPEG,
      ),
    ).toBe('busy');
  });

  it('never captures a masked page, and paints its rectangle grey', async () => {
    const time = clock();
    const door = windowDoor(
      () => settledAccount(),
      () => solid(4, 3, UI),
    );
    const page = viewDoor<PageMethod>(() => solid(4, 2, PAGE));
    const capture = createCapture({ images: fakeKit(), ...time });
    const shot = await capture.window(door, page, 'site', { ...JPEG, format: 'png' });
    expect(page.capture).not.toHaveBeenCalled();
    if (typeof shot === 'string') throw new Error(shot);
    expect(shot.masked).toBe('site');
    const pixels = pixelsOf(shot, 'PNG:');
    expect(pixels.slice(0, 4)).toEqual(Array.from({ length: 4 }, () => [...UI]));
    expect(pixels.slice(4)).toEqual(Array.from({ length: 8 }, () => [...GREY]));
  });

  it('says no mask for an Oriel page, which the UI draws', async () => {
    const time = clock();
    const door = windowDoor(
      () => settledAccount({ page: null }),
      () => solid(4, 3, UI),
    );
    const capture = createCapture({ images: fakeKit(), ...time });
    const shot = await capture.window(door, null, 'not-web', JPEG);
    expect(shot).toMatchObject({ masked: null, width: 4, height: 3 });
  });

  it('shrinks device pictures to DIP, and says scale 1 for a window that fits (1280 × 840)', async () => {
    const time = clock();
    const kit = fakeKit();
    const account = settledAccount({
      size: { width: 1280, height: 840 },
      ui: { x: 0, y: 0, width: 1280, height: 840 },
      page: { x: 0, y: 100, width: 1280, height: 740 },
    });
    const door = windowDoor(
      () => account,
      () => solid(2560, 1680, UI, 2),
    );
    const page = viewDoor<PageMethod>(() => solid(2560, 1480, PAGE, 2));
    const shot = await createCapture({ images: kit, ...time }).window(door, page, null, JPEG);
    expect(shot).toMatchObject({ width: 1280, height: 840, scale: 1 });
    expect(kit.resized).toEqual([
      { width: 1280, height: 840 },
      { width: 1280, height: 740 },
    ]);
  });

  it('fits a window that does not fit (1920 × 1080, standard) and says its scale', async () => {
    const time = clock();
    const kit = fakeKit();
    const account = settledAccount({
      size: { width: 1920, height: 1080 },
      ui: { x: 0, y: 0, width: 1920, height: 1080 },
      page: null,
    });
    const door = windowDoor(
      () => account,
      () => solid(1920, 1080, UI),
    );
    const shot = await createCapture({ images: kit, ...time }).window(door, null, null, JPEG);
    expect(shot).toMatchObject({
      width: 1456,
      height: 819,
      scale: 1456 / 1920,
      origin: { x: 0, y: 0 },
    });
    expect(kit.resized).toEqual([{ width: 1456, height: 819 }]);
  });

  it('zooms on a region at device scale, composing only the region', async () => {
    const time = clock();
    const kit = fakeKit();
    const door = windowDoor(
      () => settledAccount(),
      () => solid(8, 6, UI, 2),
    );
    const page = viewDoor<PageMethod>(() => solid(8, 4, PAGE, 2));
    const shot = await createCapture({ images: kit, ...time }).window(door, page, null, {
      ...JPEG,
      region: { x: 1, y: 0.5, width: 2, height: 1 },
    });
    if (typeof shot === 'string') throw new Error(shot);
    // Device rows 1 and 2 of columns 2 to 5: the UI's row, then the page's.
    expect(shot).toMatchObject({ width: 4, height: 2, scale: 2, origin: { x: 1, y: 0.5 } });
    expect(pixelsOf(shot, 'JPEG80:')).toEqual([
      ...Array.from({ length: 4 }, () => [...UI]),
      ...Array.from({ length: 4 }, () => [...PAGE]),
    ]);
    expect(kit.resized).toEqual([]);
    await expect(
      createCapture({ images: kit, ...time }).window(door, page, null, {
        ...JPEG,
        region: { x: 9, y: 0, width: 2, height: 2 },
      }),
    ).rejects.toThrow(RangeError);
  });

  it('refuses a region not wholly inside the window, before anything is captured', async () => {
    const time = clock();
    const door = windowDoor(
      () => settledAccount({ page: null }),
      () => solid(4, 3, UI),
    );
    for (const region of [
      { x: -1, y: 0, width: 2, height: 2 },
      { x: 0, y: -0.5, width: 2, height: 2 },
      { x: 3, y: 0, width: 2, height: 2 },
      { x: 0, y: 2, width: 2, height: 2 },
      { x: 1, y: 1, width: 0.2, height: 0.2 },
    ]) {
      time.advance(1_000);
      await expect(capture(time).window(door, null, null, { ...JPEG, region })).rejects.toThrow(
        RangeError,
      );
    }
  });

  it('says the corner of the device pixels a region kept, and the scale from them (1.25)', async () => {
    const time = clock();
    const door = windowDoor(
      () =>
        settledAccount({
          size: { width: 8, height: 4 },
          ui: { x: 0, y: 0, width: 8, height: 4 },
          page: null,
        }),
      () => solid(10, 5, UI, 1.25),
    );
    const shot = await capture(time).window(door, null, null, {
      ...JPEG,
      region: { x: 1, y: 1, width: 2, height: 2 },
    });
    // Device columns and rows 1 to 3 (1.25 → 1, 3.75 → 4): DIP 0.8 to 3.2, so a point x of the picture is
    // 0.8 + x / 1.25, never 1 + x / 1.5.
    expect(shot).toMatchObject({ width: 3, height: 3, origin: { x: 0.8, y: 0.8 } });
    if (typeof shot === 'string') throw new Error(shot);
    expect(shot.scale).toBeCloseTo(1.25, 12);
  });

  it('encodes JPEG at 80 by default, at the quality given, or PNG', async () => {
    const time = clock();
    const capture = createCapture({ images: fakeKit(), ...time });
    const shotOf = async (id: string, request: CaptureRequest): Promise<Shot> => {
      const door = windowDoor(
        () => settledAccount({ page: null }),
        () => solid(4, 3, UI),
        id,
      );
      const shot = await capture.window(door, null, null, request);
      if (typeof shot === 'string') throw new Error(shot);
      return shot;
    };
    const plain = await shotOf('a', JPEG);
    expect(plain.mime).toBe('image/jpeg');
    expect(text(plain.data, 7)).toBe('JPEG80:');
    expect(text((await shotOf('b', { ...JPEG, quality: 55 })).data, 7)).toBe('JPEG55:');
    const png = await shotOf('c', { ...JPEG, format: 'png' });
    expect(png.mime).toBe('image/png');
    expect(text(png.data, 4)).toBe('PNG:');
    for (const quality of [0, 101, 50.5]) {
      await expect(shotOf('d', { ...JPEG, quality })).rejects.toThrow(RangeError);
    }
    await expect(
      shotOf('e', { ...JPEG, fit: { maxEdge: 3_000, maxTokens: 1_568 } }),
    ).rejects.toThrow(RangeError);
  });

  it('answers busy for a third capture of one window within a second, before capturing; another target goes', async () => {
    const time = clock();
    const capture = createCapture({ images: fakeKit(), ...time });
    const door = windowDoor(
      () => settledAccount({ page: null }),
      () => solid(4, 3, UI),
    );
    expect(typeof (await capture.window(door, null, null, JPEG))).toBe('object');
    expect(typeof (await capture.window(door, null, null, JPEG))).toBe('object');
    expect(await capture.window(door, null, null, JPEG)).toBe('busy');
    expect(door.ui.capture).toHaveBeenCalledTimes(2);
    const other = windowDoor(
      () => settledAccount({ page: null }),
      () => solid(4, 3, UI),
      'w2',
    );
    expect(typeof (await capture.window(other, null, null, JPEG))).toBe('object');
    time.advance(1_000);
    expect(typeof (await capture.window(door, null, null, JPEG))).toBe('object');
  });
});

function tabDoor(
  onShow: boolean,
  pictures: () => Picture | null,
  calls: string[],
  size: () => Size | null = () => ({ width: 4, height: 3 }),
): TabDoor {
  return {
    protocol: {} as TabDoor['protocol'],
    size,
    zoom: () => 1,
    capture: () => {
      calls.push('capture');
      return Promise.resolve(pictures());
    },
    input: () => true,
    tabId: 't1',
    windowId: 'w1',
    document: () => 1,
    shows: () => 'web',
    url: () => 'https://example.com/',
    title: () => 'Example',
    onShow: () => onShow,
    fit: (() => {
      calls.push('fit');
      return Promise.resolve();
    }) as unknown as TabDoor['fit'],
    navigate: () => undefined,
    back: () => undefined,
    forward: () => undefined,
    reload: () => undefined,
    activate: () => undefined,
    close: () => undefined,
    leaveFullscreen: () => undefined,
    isolated: () => Promise.resolve(null),
  };
}

describe('createCapture: a tab', () => {
  it('captures a tab on show without fitting it, shrunk to DIP', async () => {
    const calls: string[] = [];
    const kit = fakeKit();
    const shot = await createCapture({ images: kit, ...clock() }).tab(
      tabDoor(true, () => solid(8, 6, PAGE, 2), calls),
      JPEG,
    );
    expect(calls).toEqual(['capture']);
    expect(shot).toMatchObject({ width: 4, height: 3, scale: 1, masked: null });
    expect(kit.resized).toEqual([{ width: 4, height: 3 }]);
  });

  it('fits a tab not on show first, fits it once more on an empty picture, then answers', async () => {
    const calls: string[] = [];
    const shot = await createCapture({ images: fakeKit(), ...clock() }).tab(
      tabDoor(false, sequence([null, solid(4, 3, PAGE)]), calls),
      JPEG,
    );
    expect(calls).toEqual(['fit', 'capture', 'fit', 'capture']);
    expect(shot).toMatchObject({ width: 4, height: 3 });
  });

  it('captures a tab on show once more on an empty picture, without fitting it', async () => {
    const calls: string[] = [];
    const shot = await capture(clock()).tab(
      tabDoor(true, sequence([solid(0, 0, PAGE), solid(4, 3, PAGE)]), calls),
      JPEG,
    );
    expect(calls).toEqual(['capture', 'capture']);
    expect(shot).toMatchObject({ width: 4, height: 3 });
    const still: string[] = [];
    expect(
      await capture(clock()).tab(
        tabDoor(true, () => null, still),
        JPEG,
      ),
    ).toBe('busy');
    expect(still).toEqual(['capture', 'capture']);
  });

  it('answers busy when the picture is still empty, gone when the tab is', async () => {
    const calls: string[] = [];
    const capture = createCapture({ images: fakeKit(), ...clock() });
    expect(
      await capture.tab(
        tabDoor(false, () => solid(0, 0, PAGE), calls),
        JPEG,
      ),
    ).toBe('busy');
    expect(calls).toEqual(['fit', 'capture', 'fit', 'capture']);
    const gone = tabDoor(
      false,
      () => null,
      [],
      () => null,
    );
    expect(await createCapture({ images: fakeKit(), ...clock() }).tab(gone, JPEG)).toBe('gone');
  });

  it('crops a region of the page at device scale', async () => {
    const page = solid(8, 6, PAGE, 2);
    page.bitmap.set(UI, (2 * 8 + 2) * 4);
    const shot = await createCapture({ images: fakeKit(), ...clock() }).tab(
      tabDoor(true, () => page, []),
      { ...JPEG, format: 'png', region: { x: 1, y: 1, width: 1, height: 1 } },
    );
    if (typeof shot === 'string') throw new Error(shot);
    expect(shot).toMatchObject({ width: 2, height: 2, scale: 2, origin: { x: 1, y: 1 } });
    expect(pixelsOf(shot, 'PNG:')).toEqual([[...UI], [...PAGE], [...PAGE], [...PAGE]]);
  });

  it('refuses a region of the page not wholly inside it, and says the kept corner of one that is', async () => {
    const time = clock();
    const door = tabDoor(true, () => solid(8, 6, PAGE, 2), []);
    await expect(
      capture(time).tab(door, { ...JPEG, region: { x: -1, y: 0, width: 2, height: 2 } }),
    ).rejects.toThrow(RangeError);
    time.advance(1_000);
    await expect(
      capture(time).tab(door, { ...JPEG, region: { x: 3, y: 2, width: 2, height: 2 } }),
    ).rejects.toThrow(RangeError);
    time.advance(1_000);
    // 0.3 × 2 = 0.6 → device pixel 1, so the picture starts at DIP 0.5.
    const shot = await capture(time).tab(door, {
      ...JPEG,
      region: { x: 0.3, y: 0.3, width: 1.7, height: 1.7 },
    });
    expect(shot).toMatchObject({ width: 3, height: 3, origin: { x: 0.5, y: 0.5 } });
    if (typeof shot === 'string') throw new Error(shot);
    expect(shot.scale).toBeCloseTo(2, 12);
  });

  it('answers busy for a third capture of one tab within a second, before fitting or capturing', async () => {
    const calls: string[] = [];
    const capture = createCapture({ images: fakeKit(), ...clock() });
    const door = tabDoor(false, () => solid(4, 3, PAGE), calls);
    await capture.tab(door, JPEG);
    await capture.tab(door, JPEG);
    expect(await capture.tab(door, JPEG)).toBe('busy');
    expect(calls).toEqual(['fit', 'capture', 'fit', 'capture']);
  });
});
