import { describe, expect, it } from 'vitest';
import { browserLayout } from './layout';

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
