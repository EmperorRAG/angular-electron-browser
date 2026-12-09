import type { PageInsets } from '@oriel/contract';

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Rect extends Size {
  readonly x: number;
  readonly y: number;
}

/** Distances from the edges of the window's content area, in window coordinates. */
export type EdgeInsets = PageInsets;

export const NO_INSETS: EdgeInsets = { top: 0, right: 0, bottom: 0, left: 0 };

/** Insets as the window UI measured them (CSS pixels), in window coordinates. */
export function scaleInsets(insets: PageInsets, zoomFactor: number): EdgeInsets {
  const scale = Number.isFinite(zoomFactor) && zoomFactor > 0 ? zoomFactor : 1;
  return {
    top: Math.round(insets.top * scale),
    right: Math.round(insets.right * scale),
    bottom: Math.round(insets.bottom * scale),
    left: Math.round(insets.left * scale),
  };
}

/** No window is made smaller than this, by the person or by a saved place. */
export const MIN_WINDOW: Size = { width: 480, height: 360 };

/**
 * The notice of a page that has the whole screen (`fullscreen-notice.ts`): how large it is at most, how far
 * below the top of the screen it lies, and how much room it leaves at each side in a window too narrow for it.
 * The window UI draws the notice to fill exactly this place (`shell/fullscreen-notice`).
 *
 * The window UI knows by the height of its view which of the two it is to draw, the notice or the window's own
 * parts (`shell/fullscreen-notice/_viewport.scss`): a view as low as the notice is the notice. So the notice is
 * far lower than any window (`MIN_WINDOW`), and `layout.spec.ts` holds the three numbers to that.
 */
export const NOTICE = { width: 560, height: 64, top: 24, side: 16 } as const;

/**
 * Where the window UI's view goes while it is that notice: centred under the top edge, and no larger than the
 * notice itself, so that every press beside it lands in the page.
 */
export function noticeBounds(content: Size): Rect {
  const width = Math.max(0, Math.min(NOTICE.width, content.width - 2 * NOTICE.side));
  const y = Math.min(NOTICE.top, content.height);
  return {
    x: Math.floor((content.width - width) / 2),
    y,
    width,
    height: Math.max(0, Math.min(NOTICE.height, content.height - y)),
  };
}

/** Where the page's native view goes: the content area minus the insets, never negative. */
export function pageBounds(content: Size, insets: EdgeInsets): Rect {
  const x = Math.min(insets.left, content.width);
  const y = Math.min(insets.top, content.height);
  return {
    x,
    y,
    width: Math.max(0, content.width - x - insets.right),
    height: Math.max(0, content.height - y - insets.bottom),
  };
}
