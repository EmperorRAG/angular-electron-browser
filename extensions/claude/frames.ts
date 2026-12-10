/**
 * A screenshot's frame, and the scale of coordinates (plan A.9): a coordinate a model gives is a pixel of the last
 * screenshot it saw of that target, and becomes the view's points here. When the view has changed size since that
 * screenshot, the coordinate is stale and the call answers `stale-shot`.
 *
 * Pure: imports nothing.
 */

export interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * What `capture` said of the picture it took: its pixels, the view's points, and `scale`, the picture's pixels a
 * point of the view (`picture width / viewport width`, as the automation service answers it and AM-4 measures it). A
 * pixel of the picture is `1 / scale` points.
 */
export interface Frame {
  readonly width: number;
  readonly height: number;
  readonly viewport: Size;
  readonly scale: number;
}

/** A target's key among a session's frames: `tab:<main's id>` or `window:<main's id>`. */
export type FrameKey = `tab:${string}` | `window:${string}`;

/** The two tiers of a picture (A.7's `edge` and `tokens` bounds). */
export const FITS = {
  standard: { maxEdge: 1_568, maxTokens: 1_568 },
  high: { maxEdge: 2_576, maxTokens: 4_784 },
} as const;

/** A point or a region in the view's points. */
export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface Region {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type Scaled<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: 'stale-shot' | 'arguments'; readonly message: string };

function sameSize(a: Size, b: Size): boolean {
  return a.width === b.width && a.height === b.height;
}

/**
 * Whether the frame still holds: there is one, and the view is the size it was (`now`, from `targets` or from an
 * operation's answer; null when nothing says, and the frame alone is judged).
 */
function check(frame: Frame | undefined, label: string, now: Size | null): Scaled<Frame> {
  if (frame === undefined) {
    return {
      ok: false,
      code: 'stale-shot',
      message: `Take a screenshot of ${label} first: coordinates are read in the last screenshot's picture.`,
    };
  }
  if (now !== null && !sameSize(now, frame.viewport)) {
    return {
      ok: false,
      code: 'stale-shot',
      message: `${capital(label)} has changed size since the last screenshot; take a screenshot again.`,
    };
  }
  return { ok: true, value: frame };
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function inside(frame: Frame, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x <= frame.width && y <= frame.height;
}

/** A coordinate of the last screenshot of `label` (`tab 3`), in the view's points (pixels / scale). No rounding. */
export function pointOf(
  frame: Frame | undefined,
  label: string,
  now: Size | null,
  [x, y]: readonly [number, number],
): Scaled<Point> {
  const checked = check(frame, label, now);
  if (!checked.ok) {
    return checked;
  }
  const held = checked.value;
  if (!inside(held, x, y)) {
    return {
      ok: false,
      code: 'arguments',
      message: `(${x}, ${y}) is outside the last screenshot of ${label}, which is ${held.width}×${held.height} pixels.`,
    };
  }
  return { ok: true, value: { x: x / held.scale, y: y / held.scale } };
}

/** A region `[x0, y0, x1, y1]` of the last screenshot of `label`, in the view's points. The frame does not change. */
export function regionOf(
  frame: Frame | undefined,
  label: string,
  now: Size | null,
  [x0, y0, x1, y1]: readonly [number, number, number, number],
): Scaled<Region> {
  const checked = check(frame, label, now);
  if (!checked.ok) {
    return checked;
  }
  const held = checked.value;
  if (!inside(held, x0, y0) || !inside(held, x1, y1)) {
    return {
      ok: false,
      code: 'arguments',
      message: `The region (${x0}, ${y0}, ${x1}, ${y1}) is not inside the last screenshot of ${label}, which is ${held.width}×${held.height} pixels.`,
    };
  }
  const s = held.scale;
  return {
    ok: true,
    value: { x: x0 / s, y: y0 / s, width: (x1 - x0) / s, height: (y1 - y0) / s },
  };
}
