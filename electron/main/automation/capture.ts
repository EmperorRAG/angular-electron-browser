/**
 * Pictures of a tab and of a window: the window composed from the page area's own account (`AreaAccount`),
 * cropped to a region when asked, sized by Claude's vision rule with its scale said, and encoded, at most twice a
 * second for each target. Pure: Electron's `nativeImage` comes in behind `ImageKit`, time behind `now` and `wait`.
 *
 * Nothing is written or logged, and no picture is kept once its answer is made.
 */
import { AUTOMATION_LIMITS } from '../../extension-host/api-automation';
import type { Rect, Size } from '../windows/layout';
import type { AreaAccount, PageMethod, Picture, TabDoor, ViewDoor, WindowDoor } from './doors';
import {
  type Mask,
  type PictureFit,
  checkBitmap,
  composeFramed,
  crop,
  fitSize,
  roundedSize,
} from './picture';

export type { Mask, PictureFit };

/**
 * Main's own picture tools behind a plain shape (`nativeImage`): the wiring makes one, a spec fakes it. Its
 * `resize` is `nativeImage.createFromBitmap(bitmap, { width, height, scaleFactor: 1 })`, then
 * `resize({ width, height, quality: RESIZE_QUALITY })` and `toBitmap()`; `jpeg` and `png` encode the same way.
 */
export interface ImageKit {
  resize(picture: Picture, size: Size): Picture;
  jpeg(picture: Picture, quality: number): Uint8Array;
  png(picture: Picture): Uint8Array;
}

/** The quality `ImageKit.resize` asks of `nativeImage` (spike S2 measured it: 9.6 to 14.6 ms for a window). */
export const RESIZE_QUALITY = 'good';
/** The JPEG quality when the caller gives none. */
export const DEFAULT_JPEG_QUALITY = 80;
/** How long a window that is not settled (`cover`, `owed`) is waited for, and in what steps. */
export const SETTLE_WAIT = { stepMs: 50, maxMs: 500 } as const;

/** What a caller asks: a region (window or page DIP) or the whole, the vision tier, the encoding. */
export interface CaptureRequest {
  readonly region?: Rect;
  readonly fit: PictureFit;
  readonly format: 'jpeg' | 'png';
  /** JPEG only: an integer from 1 to 100; 80 when not given. */
  readonly quality?: number;
}

/**
 * A picture made. A point `(x, y)` of it is `(origin.x + x / scale, origin.y + y / scale)` in the target's DIP.
 * `origin` is where the picture's top left corner lies in the target: `(0, 0)` for the whole, and for a region the
 * corner of the device pixels it kept, which can differ from the region asked by less than one device pixel (a
 * region's edges are rounded to device pixels). `masked`: why the page's rectangle is grey, or `null`.
 */
export interface Shot {
  readonly data: Uint8Array;
  readonly mime: 'image/jpeg' | 'image/png';
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly origin: { readonly x: number; readonly y: number };
  readonly masked: Mask | null;
}

/** `busy`: not now (not settled, too often, an empty picture); `gone`: a view is gone. */
export type CaptureRefusal = 'busy' | 'gone';

export interface Capture {
  /** The window as a person sees it; `page` is the view door of the page on show, `mask` why it may not be shown. */
  window(
    door: WindowDoor,
    page: ViewDoor<PageMethod> | null,
    mask: Mask | null,
    request: CaptureRequest,
  ): Promise<Shot | CaptureRefusal>;
  /** A tab's page alone (the caller checks its site before and after). */
  tab(door: TabDoor, request: CaptureRequest): Promise<Shot | CaptureRefusal>;
}

export interface CaptureDeps {
  readonly images: ImageKit;
  now(): number;
  wait(ms: number): Promise<void>;
}

/* ------------------------------------------------------------------------------------------------------------ */
/* The limiter                                                                                                  */
/* ------------------------------------------------------------------------------------------------------------ */

export interface CaptureLimiter {
  /** `true`: a capture of `key` may go now, and is counted; `false`: `perSecond` went within the last 1,000 ms. */
  take(key: string): boolean;
}

/** Keys kept before the expired ones are swept. */
const LIMITER_SWEEP_AT = 256;

/** At most `perSecond` captures of one key within any 1,000 ms. */
export function createCaptureLimiter(deps: { now(): number; perSecond: number }): CaptureLimiter {
  const taken = new Map<string, number[]>();
  const sweep = (now: number): void => {
    for (const [key, times] of taken) if (times.every((t) => now - t >= 1_000)) taken.delete(key);
  };
  return {
    take(key) {
      const now = deps.now();
      if (taken.size >= LIMITER_SWEEP_AT) sweep(now);
      const recent = (taken.get(key) ?? []).filter((t) => now - t < 1_000);
      if (recent.length >= deps.perSecond) {
        taken.set(key, recent);
        return false;
      }
      recent.push(now);
      taken.set(key, recent);
      return true;
    },
  };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Pictures                                                                                                     */
/* ------------------------------------------------------------------------------------------------------------ */

function checkPicture(picture: Picture): void {
  checkBitmap({ data: picture.bitmap, width: picture.width, height: picture.height });
  if (!Number.isFinite(picture.scale) || picture.scale <= 0)
    throw new RangeError('A picture needs a positive scale.');
}

function isEmptyPicture(picture: Picture): boolean {
  return picture.width === 0 || picture.height === 0;
}

const bitmapOf = (picture: Picture) => ({
  data: picture.bitmap,
  width: picture.width,
  height: picture.height,
});

/**
 * The window as a person sees it, from its two views' pictures in the account's stack order, at the account's
 * size times the UI picture's `scale` (the window's DIP once both are shrunk to it, scale 1); the page's rectangle
 * grey when `pageGrey`, in which case no page picture may be given. `null`: the account is not settled (`cover`
 * or `owed`).
 */
export function composeWindow(
  account: AreaAccount,
  ui: Picture,
  page: Picture | null,
  pageGrey: boolean,
): Picture | null {
  if (account.top === 'cover' || account.owed) return null;
  checkPicture(ui);
  if (page !== null) checkPicture(page);
  const out = composeFramed(
    account,
    bitmapOf(ui),
    page === null ? null : bitmapOf(page),
    pageGrey,
    {
      scale: ui.scale,
    },
  );
  return { bitmap: out.data, width: out.width, height: out.height, scale: ui.scale };
}

/** A region of a picture, in the picture's DIP (scaled by its `scale`); `null` when it lies outside. */
export function cropPicture(picture: Picture, region: Rect): Picture | null {
  checkPicture(picture);
  const device: Rect = {
    x: region.x * picture.scale,
    y: region.y * picture.scale,
    width: region.width * picture.scale,
    height: region.height * picture.scale,
  };
  const x0 = Math.max(0, Math.round(device.x));
  const y0 = Math.max(0, Math.round(device.y));
  const x1 = Math.min(picture.width, Math.round(device.x + device.width));
  const y1 = Math.min(picture.height, Math.round(device.y + device.height));
  if (x1 <= x0 || y1 <= y0) return null;
  const out = crop(bitmapOf(picture), device);
  return { bitmap: out.data, width: out.width, height: out.height, scale: picture.scale };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* The capture                                                                                                  */
/* ------------------------------------------------------------------------------------------------------------ */

function checkRequest(request: CaptureRequest): void {
  // `fitSize` refuses a tier outside `AUTOMATION_LIMITS`; asked here first so that nothing is captured for it.
  fitSize({ width: 1, height: 1 }, request.fit);
  if (request.format !== 'jpeg' && request.format !== 'png')
    throw new RangeError('A picture is JPEG or PNG.');
  const quality = request.quality;
  if (quality !== undefined && (!Number.isInteger(quality) || quality < 1 || quality > 100)) {
    throw new RangeError('A JPEG quality is an integer from 1 to 100.');
  }
  const region = request.region;
  if (region !== undefined) {
    if (![region.x, region.y, region.width, region.height].every(Number.isFinite)) {
      throw new RangeError('A region must be made of finite numbers.');
    }
    if (region.width <= 0 || region.height <= 0)
      throw new RangeError('A region must have a positive size.');
  }
}

/**
 * The device pixels a region keeps: `region` (DIP) must lie wholly inside `dip`, the target's DIP size; its edges
 * times `scale` are rounded to device pixels and held inside `device`, the target's picture. Throws for a region
 * that is not wholly inside (a clipped region would move every point of its picture) or that keeps no pixel.
 */
function keptPixels(region: Rect, dip: Size, scale: number, device: Size): Rect {
  if (
    region.x < 0 ||
    region.y < 0 ||
    region.x + region.width > dip.width ||
    region.y + region.height > dip.height
  ) {
    throw new RangeError('A region must lie wholly inside its target.');
  }
  const x0 = Math.min(device.width, Math.round(region.x * scale));
  const y0 = Math.min(device.height, Math.round(region.y * scale));
  const x1 = Math.min(device.width, Math.round((region.x + region.width) * scale));
  const y1 = Math.min(device.height, Math.round((region.y + region.height) * scale));
  if (x1 <= x0 || y1 <= y0) throw new RangeError('A region must keep at least one device pixel.');
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Where a picture lies in its target, in DIP: its top left corner and its width. */
interface Placed {
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

const WHOLE = (width: number): Placed => ({ x: 0, y: 0, width });

/** The DIP place of `kept` device pixels of a picture at `scale`. */
const placedOf = (kept: Rect, scale: number): Placed => ({
  x: kept.x / scale,
  y: kept.y / scale,
  width: kept.width / scale,
});

function sameRect(a: Rect | null, b: Rect | null): boolean {
  if (a === null || b === null) return a === b;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** Whether a picture taken under `a` still matches `b`. */
function sameAccount(a: AreaAccount, b: AreaAccount): boolean {
  return (
    a.size.width === b.size.width &&
    a.size.height === b.size.height &&
    sameRect(a.ui, b.ui) &&
    sameRect(a.page, b.page) &&
    a.top === b.top &&
    a.notice === b.notice &&
    a.raised === b.raised &&
    a.owed === b.owed
  );
}

const settled = (account: AreaAccount): boolean => account.top !== 'cover' && !account.owed;

export function createCapture(deps: CaptureDeps): Capture {
  const { images } = deps;
  const limiter = createCaptureLimiter({
    now: deps.now,
    perSecond: AUTOMATION_LIMITS.capturesPerSecond,
  });

  /** The account once it is settled, waited for in steps; `null`: still not settled after the wait. */
  const settledAccount = async (door: WindowDoor): Promise<AreaAccount | null> => {
    const start = deps.now();
    for (;;) {
      const account = door.account();
      if (settled(account)) return account;
      if (deps.now() - start >= SETTLE_WAIT.maxMs) return null;
      await deps.wait(SETTLE_WAIT.stepMs);
    }
  };

  /** The picture at exactly `size`, through the kit when its sides differ, with the scale it now has. */
  const sized = (picture: Picture, size: Size, scale: number): Picture => {
    if (picture.width === size.width && picture.height === size.height)
      return { ...picture, scale };
    const out = images.resize(picture, size);
    checkPicture(out);
    if (out.width !== size.width || out.height !== size.height)
      throw new RangeError('The picture was not resized.');
    return { ...out, scale };
  };

  /** Fits the picture by the vision rule and encodes it; `placed` is where it lies in the target, in DIP. */
  const finish = (
    picture: Picture,
    placed: Placed,
    request: CaptureRequest,
    masked: Mask | null,
  ): Shot => {
    const fitted = fitSize({ width: picture.width, height: picture.height }, request.fit);
    const out = sized(picture, fitted, fitted.width / placed.width);
    const data =
      request.format === 'png'
        ? images.png(out)
        : images.jpeg(out, request.quality ?? DEFAULT_JPEG_QUALITY);
    return {
      data,
      mime: request.format === 'png' ? 'image/png' : 'image/jpeg',
      width: out.width,
      height: out.height,
      scale: out.scale,
      origin: { x: placed.x, y: placed.y },
      masked,
    };
  };

  const windowShot = async (
    door: WindowDoor,
    page: ViewDoor<PageMethod> | null,
    mask: Mask | null,
    request: CaptureRequest,
  ): Promise<Shot | CaptureRefusal> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const account = await settledAccount(door);
      if (account === null) return 'busy';
      const grey = mask !== null && account.page !== null;
      const wantsPage = account.page !== null && mask === null;
      if (wantsPage && page === null) return 'gone';
      const [ui, shown] = await Promise.all([
        door.ui.capture(),
        wantsPage && page !== null ? page.capture() : Promise.resolve(null),
      ]);
      if (ui === null || (wantsPage && shown === null)) return 'gone';
      checkPicture(ui);
      if (shown !== null) checkPicture(shown);
      if (isEmptyPicture(ui) || (shown !== null && isEmptyPicture(shown))) return 'busy';
      if (!sameAccount(account, door.account())) continue;
      return composeShot(account, ui, shown, grey, mask, request);
    }
    return 'busy';
  };

  const composeShot = (
    account: AreaAccount,
    ui: Picture,
    shown: Picture | null,
    grey: boolean,
    mask: Mask | null,
    request: CaptureRequest,
  ): Shot | 'busy' => {
    const masked = grey ? mask : null;
    const pageRect = account.page;
    if (request.region === undefined) {
      const uiAt = sized(ui, roundedSize(account.ui), 1);
      const pageAt =
        shown === null || pageRect === null ? null : sized(shown, roundedSize(pageRect), 1);
      const composed = composeWindow(account, uiAt, pageAt, grey);
      if (composed === null || isEmptyPicture(composed)) return 'busy';
      return finish(composed, WHOLE(composed.width), request, masked);
    }
    // `zoom`: at device scale, only the region composed.
    const scale = ui.scale;
    const kept = keptPixels(
      request.region,
      account.size,
      scale,
      roundedSize({
        x: 0,
        y: 0,
        width: account.size.width * scale,
        height: account.size.height * scale,
      }),
    );
    const scaledSize = (rect: Rect): Size =>
      roundedSize({
        x: rect.x * scale,
        y: rect.y * scale,
        width: rect.width * scale,
        height: rect.height * scale,
      });
    const uiAt = sized(ui, scaledSize(account.ui), scale);
    const pageAt =
      shown === null || pageRect === null ? null : sized(shown, scaledSize(pageRect), scale);
    const out = composeFramed(
      account,
      bitmapOf(uiAt),
      pageAt === null ? null : bitmapOf(pageAt),
      grey,
      { scale, region: kept },
    );
    return finish(
      { bitmap: out.data, width: out.width, height: out.height, scale },
      placedOf(kept, scale),
      request,
      masked,
    );
  };

  const tabShot = async (
    door: TabDoor,
    request: CaptureRequest,
  ): Promise<Shot | CaptureRefusal> => {
    if (!door.onShow()) await door.fit();
    let picture = await door.capture();
    if (picture === null || isEmptyPicture(picture)) {
      if (door.size() === null) return 'gone';
      // `fit` is for a page not on show (AM-3): a tab on show is captured once more as it is, never given the
      // metrics override, which only its coming on show would clear.
      if (!door.onShow()) await door.fit();
      picture = await door.capture();
      if (picture === null || isEmptyPicture(picture))
        return door.size() === null ? 'gone' : 'busy';
    }
    checkPicture(picture);
    const dip: Size = {
      width: Math.max(1, Math.round(picture.width / picture.scale)),
      height: Math.max(1, Math.round(picture.height / picture.scale)),
    };
    if (request.region === undefined) {
      return finish(sized(picture, dip, 1), WHOLE(dip.width), request, null);
    }
    const kept = keptPixels(request.region, dip, picture.scale, {
      width: picture.width,
      height: picture.height,
    });
    const part = crop(bitmapOf(picture), kept);
    return finish(
      { bitmap: part.data, width: part.width, height: part.height, scale: picture.scale },
      placedOf(kept, picture.scale),
      request,
      null,
    );
  };

  return {
    async window(door, page, mask, request) {
      checkRequest(request);
      if (!limiter.take(`window:${door.windowId}`)) return 'busy';
      return windowShot(door, page, mask, request);
    },
    async tab(door, request) {
      checkRequest(request);
      if (!limiter.take(`tab:${door.tabId}`)) return 'busy';
      return tabShot(door, request);
    },
  };
}
