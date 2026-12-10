/**
 * The picture tools the automation service assembles its captures from (`automation-ops.ts`): the window composed
 * from the page area's own account (`AreaAccount`) and a region cropped, both on `Picture`s, and Electron's
 * `nativeImage` behind `ImageKit`. The fitting by Claude's vision rule is `picture.ts`'s `fitSize`; the service
 * waits, limits, fits and encodes. Pure.
 *
 * Nothing is written or logged, and no picture is kept once its answer is made.
 */
import type { Rect, Size } from '../windows/layout';
import type { AreaAccount, Picture } from './doors';
import { checkBitmap, composeFramed, crop } from './picture';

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

/* ------------------------------------------------------------------------------------------------------------ */
/* Pictures                                                                                                     */
/* ------------------------------------------------------------------------------------------------------------ */

function checkPicture(picture: Picture): void {
  checkBitmap({ data: picture.bitmap, width: picture.width, height: picture.height });
  if (!Number.isFinite(picture.scale) || picture.scale <= 0)
    throw new RangeError('A picture needs a positive scale.');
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
