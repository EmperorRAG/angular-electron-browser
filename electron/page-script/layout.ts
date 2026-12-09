/**
 * The two questions the page script asks of the page's layout. They are a parameter so that the specs, whose
 * DOM has no layout, can answer them by rule.
 */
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
