import { describe, expect, it } from 'vitest';
import { browserLayout, browserPictureLayout, browserWatch } from './layout';

/** An element as far as the layout asks it: its display, whether the browser calls it shown, its parent. */
interface Fake {
  readonly display: string;
  readonly visible: boolean;
  readonly parentElement: Fake | null;
  checkVisibility(): boolean;
}
const fake = (display: string, visible: boolean, parentElement: Fake | null = null): Fake => ({
  display,
  visible,
  parentElement,
  checkVisibility: () => visible,
});
const view = {
  getComputedStyle: (element: Fake) => ({ display: element.display }),
} as unknown as Window;
const layout = browserLayout(view);
const asElement = (element: Fake): Element => element as unknown as Element;

describe('browserLayout', () => {
  it('calls every display whose outer type is inline no block', () => {
    for (const display of [
      'inline',
      'inline-block',
      'inline-flex',
      'inline-grid',
      'inline-table',
      'inline list-item',
      'ruby',
      'ruby-text',
      'contents',
    ]) {
      expect(layout.isBlock(asElement(fake(display, true))), display).toBe(false);
    }
    for (const display of [
      'block',
      'flex',
      'grid',
      'table',
      'table-cell',
      'list-item',
      'flow-root',
    ]) {
      expect(layout.isBlock(asElement(fake(display, true))), display).toBe(true);
    }
  });

  it('takes the browser’s word, except for display: contents, which follows its ancestor with a box', () => {
    expect(layout.isShown(asElement(fake('block', true)))).toBe(true);
    expect(layout.isShown(asElement(fake('block', false)))).toBe(false);
    const shownParent = fake('block', true);
    expect(
      layout.isShown(asElement(fake('contents', false, fake('contents', false, shownParent)))),
    ).toBe(true);
    expect(layout.isShown(asElement(fake('contents', false, fake('block', false))))).toBe(false);
    expect(layout.isShown(asElement(fake('contents', false)))).toBe(false);
  });
});

describe('browserPictureLayout', () => {
  const layout = browserPictureLayout();

  it('calls a picture shown only when it is neither hidden, invisible nor transparent', () => {
    const asked: unknown[] = [];
    const element = {
      checkVisibility: (options: unknown) => {
        asked.push(options);
        return true;
      },
    } as unknown as Element;
    expect(layout.isShown(element)).toBe(true);
    expect(asked).toEqual([{ visibilityProperty: true, opacityProperty: true }]);
  });

  it('reads the size it is shown at from its bounding box', () => {
    const element = {
      getBoundingClientRect: () => ({ x: 5, y: 6, width: 150.5, height: 220 }),
    } as unknown as Element;
    expect(layout.shownSize(element)).toEqual({ width: 150.5, height: 220 });
  });

  /**
   * A picture in a positioned `<picture>` (`inside`) that is in the host's own block (`block`), which the page
   * has scrolled by 50 px; the `<picture>` itself is scrolled by (2, 10). The picture's offsets are measured
   * from the `<picture>`, which does not hold the host. The host was given (12, 4) in its block. So the picture
   * lies at 20 + 5 + 7 - 2 = 30 and 30 + 5 + 9 - 10 = 34 in the host's block.
   */
  const page = { offsetLeft: 8, offsetTop: 8, clientLeft: 0, clientTop: 0, scrollLeft: 0 };
  const block = {
    offsetLeft: 100,
    offsetTop: 200,
    clientLeft: 3,
    clientTop: 3,
    scrollLeft: 0,
    scrollTop: 50,
    offsetParent: { ...page, scrollTop: 900, offsetParent: null },
  };
  const inside = {
    offsetLeft: 20,
    offsetTop: 30,
    clientLeft: 5,
    clientTop: 5,
    scrollLeft: 2,
    scrollTop: 10,
    offsetParent: block,
  };
  const picture = {
    offsetLeft: 7,
    offsetTop: 9,
    offsetWidth: 320,
    offsetHeight: 480,
    offsetParent: inside,
    getBoundingClientRect: () => ({ left: 999, top: 999, width: 999, height: 999 }),
  } as unknown as HTMLElement;
  const hostIn = (container: object | null, left = '12px', top = '4px'): HTMLElement =>
    ({
      offsetLeft: 12,
      offsetTop: 4,
      offsetParent: container,
      ownerDocument: { defaultView: { getComputedStyle: () => ({ left, top }) } },
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
    }) as unknown as HTMLElement;

  it('places a host by its own block: the picture’s offsets against the host’s, borders and scroll between', () => {
    expect(layout.placeOver(picture, hostIn(block))).toEqual({
      left: 30,
      top: 34,
      width: 320,
      height: 480,
      container: block,
    });
    // A host not where it was given to be (its block's origin is elsewhere) is moved by the difference.
    expect(layout.placeOver(picture, hostIn(block, '40px', '-6px'))).toMatchObject({
      left: 58,
      top: 24,
    });
  });

  it('gives no place to a host without a box, or whose offsets it cannot read', () => {
    expect(layout.placeOver(picture, hostIn(null))).toBeNull();
    expect(layout.placeOver(picture, hostIn(block, 'auto'))).toBeNull();
    expect(layout.placeOver(picture, hostIn(block, '0px', ''))).toBeNull();
    const noView = {
      ...hostIn(block),
      ownerDocument: { defaultView: null },
    } as unknown as HTMLElement;
    expect(layout.placeOver(picture, noView)).toBeNull();
  });
});

describe('browserWatch', () => {
  it('makes the window’s own ResizeObserver, which calls with no arguments', () => {
    const calls: unknown[][] = [];
    let callback: ((...args: unknown[]) => void) | null = null;
    const view = {
      ResizeObserver: function ResizeObserver(this: object, given: (...args: unknown[]) => void) {
        callback = given;
        return {
          observe: () => undefined,
          unobserve: () => undefined,
          disconnect: () => undefined,
        };
      },
    } as unknown as Window & typeof globalThis;
    const watch = browserWatch(view)((...args: unknown[]) => calls.push(args));
    expect(watch).not.toBeNull();
    (callback as ((...args: unknown[]) => void) | null)?.([{ target: 1 }], watch);
    expect(calls).toEqual([[]]);
  });

  it('makes none without a window, or where the window has no ResizeObserver', () => {
    expect(browserWatch(null)(() => undefined)).toBeNull();
    expect(browserWatch({} as unknown as Window & typeof globalThis)(() => undefined)).toBeNull();
  });
});
