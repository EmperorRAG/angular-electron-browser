/**
 * The questions the page script asks of the page's layout, for its text and for its pictures, and the one
 * observer of sizes that keeps the pictures' boxes in place. They are parameters so that the specs, whose DOM
 * has no layout and no observer, can answer them by rule.
 */

/** The two questions the text's walk asks. */
export interface Layout {
  /** The element starts and ends a block: its `display` is not an inline one. */
  isBlock(element: Element): boolean;
  /** The element is shown, and so may be what it holds. */
  isShown(element: Element): boolean;
}

/**
 * `display` values whose outer type is inline: `inline`, `inline-block`, `inline-flex`, `inline-grid`,
 * `inline-table`, `inline list-item` and the ruby boxes. `contents` makes no box, so it is no boundary either.
 */
const INLINE = /^(?:inline\b|inline-|ruby|contents$)/;

/** How many `display: contents` ancestors `isShown` climbs at most before it asks the browser. */
const CONTENTS_DEPTH = 64;

/** The browser's own answers, for the window the document is in. */
export function browserLayout(view: Window): Layout {
  const display = (element: Element): string => view.getComputedStyle(element).display;
  return {
    isBlock: (element) => !INLINE.test(display(element)),
    isShown(element) {
      if (element.checkVisibility({ visibilityProperty: true })) {
        return true;
      }
      // An element shown through `display: contents` has no box of its own, so the browser calls it not
      // shown. What it holds is shown when the nearest ancestor with a box is.
      let at: Element | null = element;
      for (let depth = 0; at !== null && depth < CONTENTS_DEPTH; depth += 1) {
        if (display(at) !== 'contents') {
          return at !== element && at.checkVisibility({ visibilityProperty: true });
        }
        at = at.parentElement;
      }
      return false;
    },
  };
}

/** A border box against the box its offsets are measured from, in CSS pixels. */
export interface OffsetBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /** `offsetParent`: what `left` and `top` are measured from, `null` for the page itself. */
  readonly parent: Element | null;
}

/** The three questions asked about a picture. */
export interface PictureLayout {
  /** The element is shown: neither it nor an ancestor is hidden, invisible or transparent. */
  isShown(element: Element): boolean;
  /** The size it is shown at, in CSS pixels. */
  shownSize(element: Element): { readonly width: number; readonly height: number };
  /** Where it lies (`offsetLeft`, `offsetTop`, `offsetWidth`, `offsetHeight`, `offsetParent`). */
  offsetBox(element: HTMLElement): OffsetBox;
}

/** The browser's own answers about a picture. */
export function browserPictureLayout(): PictureLayout {
  return {
    isShown: (element) =>
      element.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
    shownSize(element) {
      const { width, height } = element.getBoundingClientRect();
      return { width, height };
    },
    offsetBox: (element) => ({
      left: element.offsetLeft,
      top: element.offsetTop,
      width: element.offsetWidth,
      height: element.offsetHeight,
      parent: element.offsetParent,
    }),
  };
}

/** The one `ResizeObserver` of the pictures' boxes. */
export interface SizeWatch {
  observe(element: Element): void;
  unobserve(element: Element): void;
  disconnect(): void;
}

/** Makes the observer, which calls `changed` after each change of size it sees. `null`: there is none. */
export type MakeWatch = (changed: () => void) => SizeWatch | null;

/** The window's own `ResizeObserver`, where there is a window and it has one. */
export function browserWatch(view: (Window & typeof globalThis) | null): MakeWatch {
  return (changed) =>
    typeof view?.ResizeObserver === 'function' ? new view.ResizeObserver(() => changed()) : null;
}
