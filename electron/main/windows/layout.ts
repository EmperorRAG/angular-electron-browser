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
