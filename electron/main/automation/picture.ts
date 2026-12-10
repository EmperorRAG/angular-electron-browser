/**
 * A picture's size by the rule of Claude's vision (standard: 1,568 pixels and 1,568 visual tokens; high on
 * request), and every rule over bitmaps: copying, laying over, filling, cropping, and the window composed from the
 * page area's own account. Pure: no `electron`, nothing but arithmetic.
 *
 * The fitting rule is ported exactly from Anthropic's reference (`vision-coordinates.md` of the `claude-api`
 * skill): the picture is sized here, in main, and its scale is said, so that a coordinate the model gives is a
 * coordinate of that picture. Its rounding is Python's (`roundHalfEven`), never `Math.round`.
 */
import { AUTOMATION_LIMITS } from '../../extension-host/api-automation';
import type { Rect, Size } from '../windows/layout';
import type { AreaAccount } from '../windows/page-area';

/** The longest edge and the visual tokens a picture may have (`AUTOMATION_LIMITS.edge`, `.tokens` bound them). */
export interface PictureFit {
  readonly maxEdge: number;
  readonly maxTokens: number;
}

/** The standard tier of the vision rule. */
export const STANDARD_FIT: PictureFit = { maxEdge: 1_568, maxTokens: 1_568 };
/** The high tier, for the newer models that refuse an oversized picture instead of resizing it. */
export const HIGH_FIT: PictureFit = { maxEdge: 2_576, maxTokens: 4_784 };

/** The side of one visual token's patch, in pixels. */
const PATCH = 28;

/** Python's `round`: an exact half goes to the even neighbour (JavaScript's `Math.round` sends it up). */
export function roundHalfEven(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError('A number to round must be finite.');
  const floor = Math.floor(value);
  // Exact for every double below 2^52: `floor` and `value` share their exponent's range.
  const fraction = value - floor;
  if (fraction === 0.5) return floor % 2 === 0 ? floor : floor + 1;
  return fraction < 0.5 ? floor : floor + 1;
}

/** The visual tokens of a picture of `width` by `height` pixels. */
export function tokens(width: number, height: number): number {
  return Math.ceil(width / PATCH) * Math.ceil(height / PATCH);
}

/** Whether a picture of `width` by `height` pixels fits the tier as it is. */
export function fits(width: number, height: number, fit: PictureFit): boolean {
  return (
    Math.ceil(width / PATCH) * PATCH <= fit.maxEdge &&
    Math.ceil(height / PATCH) * PATCH <= fit.maxEdge &&
    tokens(width, height) <= fit.maxTokens
  );
}

function checkFit(fit: PictureFit): void {
  const [minEdge, maxEdge] = AUTOMATION_LIMITS.edge;
  const [minTokens, maxTokens] = AUTOMATION_LIMITS.tokens;
  if (!Number.isInteger(fit.maxEdge) || fit.maxEdge < minEdge || fit.maxEdge > maxEdge) {
    throw new RangeError(`The longest edge must be an integer from ${minEdge} to ${maxEdge}.`);
  }
  if (!Number.isInteger(fit.maxTokens) || fit.maxTokens < minTokens || fit.maxTokens > maxTokens) {
    throw new RangeError(`The visual tokens must be an integer from ${minTokens} to ${maxTokens}.`);
  }
}

/**
 * The size a picture of `size` is fitted to by the vision rule: the size itself when it fits, else the largest
 * width (found by halving) whose height at the same aspect fits. The picture's scale is the ratio of the two.
 */
export function fitSize(size: Size, fit: PictureFit): Size {
  checkFit(fit);
  const { width, height } = size;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError('A picture to fit must have sides that are positive integers.');
  }
  if (fits(width, height, fit)) return { width, height };
  if (height > width) {
    const turned = fitSize({ width: height, height: width }, fit);
    return { width: turned.height, height: turned.width };
  }
  const aspect = width / height;
  let lo = 1;
  let hi = width;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid, Math.max(roundHalfEven(mid / aspect), 1), fit)) lo = mid;
    else hi = mid;
  }
  return { width: lo, height: Math.max(roundHalfEven(lo / aspect), 1) };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Bitmaps                                                                                                       */
/* ------------------------------------------------------------------------------------------------------------ */

/** Four bytes a pixel, rows without padding, in the platform's order (BGRA, premultiplied: alpha is the fourth). */
export interface Bitmap {
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/** Why a page may not be shown: the extension may not use its site, it is a `file:` page, or not a web page. */
export type Mask = 'site' | 'file' | 'not-web';

/** The opaque grey painted where a page that may not be shown would be (B = G = R = 0x80, A = 0xFF). */
export const MASK_GREY = 0x80;

/** Throws unless the bitmap's sides are non-negative integers and its bytes are exactly four a pixel. */
export function checkBitmap(bitmap: Bitmap): void {
  const { width, height, data } = bitmap;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 0 || height < 0) {
    throw new RangeError('A bitmap must have sides that are non-negative integers.');
  }
  if (data.length !== width * height * 4) {
    throw new RangeError('A bitmap must hold exactly four bytes a pixel.');
  }
}

/** A transparent bitmap of the given sides. */
export function blank(width: number, height: number): Bitmap {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 0 || height < 0) {
    throw new RangeError('A bitmap must have sides that are non-negative integers.');
  }
  return { data: new Uint8Array(width * height * 4), width, height };
}

/** A rectangle in whole pixels: its edges, each rounded. */
interface Span {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

function checkRect(rect: Rect): void {
  if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) {
    throw new RangeError('A rectangle must be made of finite numbers.');
  }
}

/** The rectangle's edges rounded (`Math.round`: these are layout positions, not the fitting rule), not clipped. */
function spanOf(rect: Rect): Span {
  checkRect(rect);
  return {
    x0: Math.round(rect.x),
    y0: Math.round(rect.y),
    x1: Math.round(rect.x + rect.width),
    y1: Math.round(rect.y + rect.height),
  };
}

/** The sides a rectangle takes once its edges are rounded (never negative). */
export function roundedSize(rect: Rect): Size {
  const span = spanOf(rect);
  return { width: Math.max(0, span.x1 - span.x0), height: Math.max(0, span.y1 - span.y0) };
}

function clip(span: Span, width: number, height: number): Span {
  return {
    x0: Math.max(0, Math.min(width, span.x0)),
    y0: Math.max(0, Math.min(height, span.y0)),
    x1: Math.max(0, Math.min(width, span.x1)),
    y1: Math.max(0, Math.min(height, span.y1)),
  };
}

function isEmpty(span: Span): boolean {
  return span.x1 <= span.x0 || span.y1 <= span.y0;
}

/**
 * Where `source`, placed at `at` on `canvas`, lands: the rounded rectangle clipped to the canvas and to the
 * source's own sides (a source a pixel short of its rectangle, as a device picture can be, copies what it has).
 */
function landing(
  canvas: Bitmap,
  source: Bitmap,
  at: Rect,
): { readonly span: Span; readonly ox: number; readonly oy: number } {
  const placed = spanOf(at);
  const bounded: Span = {
    x0: placed.x0,
    y0: placed.y0,
    x1: Math.min(placed.x1, placed.x0 + source.width),
    y1: Math.min(placed.y1, placed.y0 + source.height),
  };
  return { span: clip(bounded, canvas.width, canvas.height), ox: placed.x0, oy: placed.y0 };
}

/** Copies `source` opaque into `at` of `canvas`, row by row (alpha copied as it is). */
export function copyInto(canvas: Bitmap, source: Bitmap, at: Rect): void {
  checkBitmap(canvas);
  checkBitmap(source);
  const { span, ox, oy } = landing(canvas, source, at);
  if (isEmpty(span)) return;
  const rowBytes = (span.x1 - span.x0) * 4;
  for (let y = span.y0; y < span.y1; y++) {
    const from = ((y - oy) * source.width + (span.x0 - ox)) * 4;
    canvas.data.set(source.data.subarray(from, from + rowBytes), (y * canvas.width + span.x0) * 4);
  }
}

/** One pixel of `source` laid over one of `canvas`, source-over with premultiplied alpha. */
function blendPixel(out: Uint8Array, at: number, src: Uint8Array, from: number): void {
  const alpha = src[from + 3];
  if (alpha === 255) {
    out[at] = src[from];
    out[at + 1] = src[from + 1];
    out[at + 2] = src[from + 2];
    out[at + 3] = 255;
    return;
  }
  // A clear pixel (all four bytes 0) keeps what is under it: the formula's own answer, without the arithmetic.
  if (alpha === 0 && src[from] === 0 && src[from + 1] === 0 && src[from + 2] === 0) return;
  const keep = 255 - alpha;
  for (let i = 0; i < 4; i++) {
    out[at + i] = Math.min(255, src[from + i] + Math.round((out[at + i] * keep) / 255));
  }
}

/**
 * Lays `source` over `at` of `canvas`, source-over with premultiplied alpha:
 * `out = src + dst × (255 − srcAlpha) / 255` for each of the four bytes, rounded to nearest, at most 255.
 */
export function overInto(canvas: Bitmap, source: Bitmap, at: Rect): void {
  placeUi(canvas, source, at, null);
}

/**
 * The UI placed at `at`: laid over (source-over) inside `within`, copied as it is everywhere else. `within`
 * `null`: laid over everywhere.
 */
function placeUi(canvas: Bitmap, source: Bitmap, at: Rect, within: Rect | null): void {
  checkBitmap(canvas);
  checkBitmap(source);
  const { span, ox, oy } = landing(canvas, source, at);
  if (isEmpty(span)) return;
  const over = within === null ? span : clip(spanOf(within), canvas.width, canvas.height);
  /** Copies the source's pixels `x0` to `x1` of one row (canvas columns). */
  const copyRun = (canvasRow: number, sourceRow: number, x0: number, x1: number): void => {
    if (x1 > x0)
      canvas.data.set(
        source.data.subarray((sourceRow + x0) * 4, (sourceRow + x1) * 4),
        (canvasRow + x0) * 4,
      );
  };
  for (let y = span.y0; y < span.y1; y++) {
    const sourceRow = (y - oy) * source.width - ox;
    const canvasRow = y * canvas.width;
    const inRow = y >= over.y0 && y < over.y1;
    // The columns laid over; empty (`bx0 === bx1`) outside `within`, where the whole row is copied.
    const bx0 = inRow ? Math.min(span.x1, Math.max(span.x0, over.x0)) : span.x1;
    const bx1 = inRow ? Math.max(bx0, Math.min(span.x1, over.x1)) : span.x1;
    copyRun(canvasRow, sourceRow, span.x0, bx0);
    for (let x = bx0; x < bx1; x++)
      blendPixel(canvas.data, (canvasRow + x) * 4, source.data, (sourceRow + x) * 4);
    copyRun(canvasRow, sourceRow, bx1, span.x1);
  }
}

/** Paints `rect` of `canvas` an opaque grey (`MASK_GREY`). */
export function fill(canvas: Bitmap, rect: Rect): void {
  checkBitmap(canvas);
  const span = clip(spanOf(rect), canvas.width, canvas.height);
  if (isEmpty(span)) return;
  for (let y = span.y0; y < span.y1; y++) {
    const row = y * canvas.width;
    canvas.data.fill(MASK_GREY, (row + span.x0) * 4, (row + span.x1) * 4);
    for (let x = span.x0; x < span.x1; x++) canvas.data[(row + x) * 4 + 3] = 0xff;
  }
}

/** The part of `bitmap` inside `rect` (rounded, clipped to the bitmap). Throws when that is empty. */
export function crop(bitmap: Bitmap, rect: Rect): Bitmap {
  checkBitmap(bitmap);
  const span = clip(spanOf(rect), bitmap.width, bitmap.height);
  if (isEmpty(span)) throw new RangeError('A crop must keep at least one pixel.');
  const out = blank(span.x1 - span.x0, span.y1 - span.y0);
  const rowBytes = out.width * 4;
  for (let y = span.y0; y < span.y1; y++) {
    const from = (y * bitmap.width + span.x0) * 4;
    out.data.set(bitmap.data.subarray(from, from + rowBytes), (y - span.y0) * rowBytes);
  }
  return out;
}

/* ------------------------------------------------------------------------------------------------------------ */
/* The window, composed                                                                                         */
/* ------------------------------------------------------------------------------------------------------------ */

/** How a composition is framed: the account's units times `scale`, and the part of that canvas kept. */
export interface Frame {
  /** Pixels of the bitmaps per unit of the account (1: the bitmaps are at DIP). */
  readonly scale: number;
  /** The part of the scaled window composed, in the bitmaps' pixels; absent: the whole window. */
  readonly region?: Rect;
}

function scaled(rect: Rect, scale: number, region: Rect | undefined): Rect {
  return {
    x: rect.x * scale - (region?.x ?? 0),
    y: rect.y * scale - (region?.y ?? 0),
    width: rect.width * scale,
    height: rect.height * scale,
  };
}

/**
 * The window as the person sees it, on a canvas of `account.size` (DIP), in the account's stack order. `ui` is
 * the UI view's bitmap at `account.ui`'s size (the whole window, or the notice's size while the notice shows);
 * `page` the page's at `account.page`'s size, or `null`; `mask` `null`, or why the page may not be shown, in which
 * case grey goes where its pixels would and `page` must be `null`. Throws for an account that is not settled
 * (`cover` or `owed`: the capture waits).
 */
export function compose(
  account: AreaAccount,
  ui: Bitmap,
  page: Bitmap | null,
  mask: Mask | null,
): Bitmap {
  return composeFramed(account, ui, page, mask !== null, { scale: 1 });
}

/** Throws for a window that is not settled, a page given with a mask (a leak), and pictures that do not match. */
function checkComposition(
  account: AreaAccount,
  ui: Bitmap,
  page: Bitmap | null,
  grey: boolean,
  frame: Frame,
): void {
  if (account.top === 'cover' || account.owed) {
    throw new RangeError('The window is not settled: its picture waits.');
  }
  if (grey && page !== null)
    throw new RangeError('A page that may not be shown is never composed.');
  if (account.page === null && page !== null) throw new RangeError('The account shows no page.');
  if (account.page !== null && !grey && page === null)
    throw new RangeError('The page on show has no picture.');
  if (!Number.isFinite(frame.scale) || frame.scale <= 0)
    throw new RangeError('A frame needs a positive scale.');
  checkBitmap(ui);
  if (page !== null) checkBitmap(page);
}

/**
 * `compose` with a frame: the account scaled (a capture at device scale) and, with `frame.region`, only that part
 * of the window composed, its canvas the region's size. `grey`: the page's rectangle is painted `MASK_GREY` and
 * nothing of `page` may be given.
 */
export function composeFramed(
  account: AreaAccount,
  ui: Bitmap,
  page: Bitmap | null,
  grey: boolean,
  frame: Frame,
): Bitmap {
  checkComposition(account, ui, page, grey, frame);
  const { scale, region } = frame;
  const whole = roundedSize({
    x: 0,
    y: 0,
    width: account.size.width * scale,
    height: account.size.height * scale,
  });
  const kept = clip(
    region === undefined ? { x0: 0, y0: 0, x1: whole.width, y1: whole.height } : spanOf(region),
    whole.width,
    whole.height,
  );
  if (isEmpty(kept)) throw new RangeError('The region lies outside the window.');
  const canvas = blank(kept.x1 - kept.x0, kept.y1 - kept.y0);
  const origin: Rect | undefined =
    region === undefined ? undefined : { x: kept.x0, y: kept.y0, width: 0, height: 0 };
  const uiAt = scaled(account.ui, scale, origin);
  const pageAt = account.page === null ? null : scaled(account.page, scale, origin);

  const drawPage = (): void => {
    if (pageAt === null) return;
    if (grey) fill(canvas, pageAt);
    else if (page !== null) copyInto(canvas, page, pageAt);
  };

  if (account.notice) {
    drawPage();
    placeUi(canvas, ui, uiAt, null);
  } else if (pageAt === null) {
    copyInto(canvas, ui, uiAt);
  } else if (account.top === 'page') {
    copyInto(canvas, ui, uiAt);
    drawPage();
  } else {
    drawPage();
    placeUi(canvas, ui, uiAt, pageAt);
  }
  return canvas;
}
