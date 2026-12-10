/**
 * The questions the page script asks of the page's layout, for its text and for its pictures, and the one
 * observer of sizes that keeps the pictures' hosts in place. They are parameters so that the specs, whose DOM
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

/** Where a host goes to lie over its picture: offsets in the host's own containing block, in CSS pixels. */
export interface Placement {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /** The host's `offsetParent`, whose changes of size can move the picture under it. */
  readonly container: Element;
}

/** The three questions asked about a picture. */
export interface PictureLayout {
  /** The element is shown: neither it nor an ancestor is hidden, invisible or transparent. */
  isShown(element: Element): boolean;
  /** The size it is shown at, in CSS pixels: nothing when it has no box. */
  shownSize(element: Element): { readonly width: number; readonly height: number };
  /**
   * Where `host`, which is shown and positioned absolutely, goes to lie over `element`'s box. `null`: the host
   * has no box (it, or an ancestor, is not displayed), and so no place.
   */
  placeOver(element: HTMLElement, host: HTMLElement): Placement | null;
}

/**
 * Where an element's border box lies in its offset parents' layout, their transforms aside: its offsets added up
 * the chain of offset parents, each parent's border in and its scroll out. Two elements' places differ by what
 * lies between them in the layout of the first parent their chains share, which carries both alike through its
 * own transforms and scroll and those of every parent above it.
 */
function layoutPlace(element: HTMLElement): { left: number; top: number } {
  let left = element.offsetLeft;
  let top = element.offsetTop;
  for (
    let parent = element.offsetParent as HTMLElement | null;
    parent !== null;
    parent = parent.offsetParent as HTMLElement | null
  ) {
    left += parent.offsetLeft + parent.clientLeft - parent.scrollLeft;
    top += parent.offsetTop + parent.clientTop - parent.scrollTop;
  }
  return { left, top };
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
    /**
     * The host is measured, not its picture's `offsetParent`: the host's own block can be another box (a
     * positioned `<picture>` holds the `<img>` and not the host, a table cell gives a picture its offsets and
     * not the host, a `<body>` that positions nothing gives offsets but the block is the initial one). The
     * picture's layout place less the host's is how far the host is from its picture in the layout of the
     * parent they share, borders and scroll between taken into account; added to the offsets the host was
     * given, it is where the host goes. Measured in layout and not on the screen, a host follows its picture
     * through a block the page rotates or scales, as a reader's zoom does. Offsets are whole pixels. A host not
     * placed yet has `left: auto`, which the browser answers with the place it has.
     */
    placeOver(element, host) {
      const container = host.offsetParent;
      const view = host.ownerDocument.defaultView;
      if (container === null || view === null) {
        return null;
      }
      const given = view.getComputedStyle(host);
      const at = layoutPlace(host);
      const over = layoutPlace(element);
      const left = Number.parseFloat(given.left) + over.left - at.left;
      const top = Number.parseFloat(given.top) + over.top - at.top;
      if (!Number.isFinite(left) || !Number.isFinite(top)) {
        return null;
      }
      return { left, top, width: element.offsetWidth, height: element.offsetHeight, container };
    },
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
