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

  it('reads the size it is shown at from its bounding box, and its place from its offsets', () => {
    const parent = {} as Element;
    const element = {
      getBoundingClientRect: () => ({ x: 5, y: 6, width: 150.5, height: 220 }),
      offsetLeft: 12,
      offsetTop: 34,
      offsetWidth: 300,
      offsetHeight: 400,
      offsetParent: parent,
    } as unknown as HTMLElement;
    expect(layout.shownSize(element)).toEqual({ width: 150.5, height: 220 });
    expect(layout.offsetBox(element)).toEqual({
      left: 12,
      top: 34,
      width: 300,
      height: 400,
      parent,
    });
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
