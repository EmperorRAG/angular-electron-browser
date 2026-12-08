import { moveItem } from '@oriel/contract';
import { describe, expect, it } from 'vitest';

import { clampMoveIndex, indexAfterPinChange, insertIndex, type OrderedTab } from './tab-order';

/** A strip from its ids: an id that starts with "p" is a pinned tab. `strip('p1 p2 a b')`. */
const strip = (ids: string): readonly OrderedTab[] =>
  ids
    .split(' ')
    .filter(Boolean)
    .map((id) => ({ id, pinned: id.startsWith('p') }));
const idsOf = (tabs: readonly OrderedTab[]): string => tabs.map((tab) => tab.id).join(' ');
const inserted = (
  tabs: readonly OrderedTab[],
  tab: OrderedTab,
  index: number,
): readonly OrderedTab[] => [...tabs.slice(0, index), tab, ...tabs.slice(index)];
/** Whether every pinned tab comes before every unpinned one. */
const isInBlocks = (tabs: readonly OrderedTab[]): boolean =>
  tabs.every((tab, index) => tab.pinned || tabs.slice(index).every((later) => !later.pinned));

/** Every strip of up to `max` tabs that is in blocks. */
function strips(max: number): readonly (readonly OrderedTab[])[] {
  const all: (readonly OrderedTab[])[] = [];
  for (let length = 0; length <= max; length += 1) {
    for (let pinned = 0; pinned <= length; pinned += 1) {
      all.push(
        Array.from({ length }, (_, index) => ({
          id: index < pinned ? `p${index}` : `u${index}`,
          pinned: index < pinned,
        })),
      );
    }
  }
  return all;
}

describe('insertIndex', () => {
  it.each<[string, { pinned?: boolean; afterId?: string } | undefined, number]>([
    // strip, options, index
    ['', undefined, 0],
    ['', {}, 0],
    ['', { pinned: true }, 0],
    ['', { afterId: 'gone' }, 0],
    ['a b c', undefined, 3],
    ['a b c', {}, 3],
    ['a b c', { pinned: false }, 3],
    ['p1 p2 a b', undefined, 4],
    // Right after its opener.
    ['a b c', { afterId: 'a' }, 1],
    ['a b c', { afterId: 'b' }, 2],
    ['a b c', { afterId: 'c' }, 3],
    ['p1 p2 a b', { afterId: 'a' }, 3],
    ['p1 p2 a b', { afterId: 'b', pinned: false }, 4],
    // An opener that is gone, or was never there.
    ['a b c', { afterId: 'gone' }, 3],
    ['a b c', { afterId: '' }, 3],
    ['p1 p2 a b', { afterId: 'gone' }, 4],
    // Opened from a pinned tab: after the pinned block, never in it.
    ['p1 p2 p3 a b', { afterId: 'p1' }, 3],
    ['p1 p2 p3 a b', { afterId: 'p2' }, 3],
    ['p1 p2 p3 a b', { afterId: 'p3' }, 3],
    ['p1 p2', { afterId: 'p1' }, 2],
    // A pinned tab: at the end of the pinned block, wherever it was opened from.
    ['a b c', { pinned: true }, 0],
    ['p1 p2 a b', { pinned: true }, 2],
    ['p1 p2', { pinned: true }, 2],
    ['p1 p2 a b', { pinned: true, afterId: 'p1' }, 2],
    ['p1 p2 a b', { pinned: true, afterId: 'b' }, 2],
    ['p1 p2 a b', { pinned: true, afterId: 'gone' }, 2],
  ])('in [%s] with %j: %i', (ids, options, expected) => {
    expect(insertIndex(strip(ids), options)).toBe(expected);
  });

  it('keeps every strip in blocks, with the new tab in its own', () => {
    for (const tabs of strips(5)) {
      const openers = [undefined, 'gone', ...tabs.map((tab) => tab.id)];
      for (const pinned of [undefined, false, true]) {
        for (const afterId of openers) {
          const index = insertIndex(tabs, { pinned, afterId });
          const next = inserted(tabs, { id: 'new', pinned: pinned === true }, index);
          expect(index).toBeGreaterThanOrEqual(0);
          expect(index).toBeLessThanOrEqual(tabs.length);
          expect(isInBlocks(next), `${idsOf(tabs)} ${String(pinned)} ${afterId}`).toBe(true);
          // Nothing else moved.
          expect(next.filter((tab) => tab.id !== 'new')).toEqual(tabs);
        }
      }
    }
  });

  it('puts an unpinned tab right after its unpinned opener', () => {
    for (const tabs of strips(5)) {
      for (const opener of tabs.filter((tab) => !tab.pinned)) {
        const index = insertIndex(tabs, { afterId: opener.id });
        expect(tabs[index - 1]).toBe(opener);
      }
    }
  });
});

describe('clampMoveIndex', () => {
  it.each<[string, string, number, number]>([
    // strip, tab, requested index, index it lands on
    ['a b c', 'a', 0, 0],
    ['a b c', 'a', 1, 1],
    ['a b c', 'a', 2, 2],
    ['a b c', 'c', 0, 0],
    // Beyond the strip.
    ['a b c', 'a', 3, 2],
    ['a b c', 'a', 99, 2],
    ['a b c', 'c', -1, 0],
    ['a b c', 'b', Number.POSITIVE_INFINITY, 2],
    ['a b c', 'b', Number.NEGATIVE_INFINITY, 0],
    // A fraction is cut off, as `moveItem` cuts it.
    ['a b c', 'a', 1.9, 1],
    ['a b c', 'c', 0.5, 0],
    ['a b c', 'c', -0.5, 0],
    // An unpinned tab stays after the pinned block.
    ['p1 p2 a b c', 'b', 0, 2],
    ['p1 p2 a b c', 'b', 1, 2],
    ['p1 p2 a b c', 'b', 2, 2],
    ['p1 p2 a b c', 'b', 3, 3],
    ['p1 p2 a b c', 'b', 4, 4],
    ['p1 p2 a b c', 'b', 5, 4],
    ['p1 p2 a b c', 'c', -3, 2],
    ['p1 p2 a', 'a', 0, 2],
    // A pinned tab stays in the pinned block.
    ['p1 p2 p3 a b', 'p1', 0, 0],
    ['p1 p2 p3 a b', 'p1', 1, 1],
    ['p1 p2 p3 a b', 'p1', 2, 2],
    ['p1 p2 p3 a b', 'p1', 3, 2],
    ['p1 p2 p3 a b', 'p1', 4, 2],
    ['p1 p2 p3 a b', 'p3', -1, 0],
    ['p1 p2 p3 a b', 'p2', 99, 2],
    ['p1 a b', 'p1', 2, 0],
    ['p1 p2', 'p1', 5, 1],
    // A request that is not a number moves nothing.
    ['a b c', 'b', Number.NaN, 1],
    ['p1 p2 a b c', 'c', Number.NaN, 4],
    // An unknown tab has no index.
    ['a b c', 'gone', 1, -1],
    ['a b c', '', 0, -1],
    ['', 'a', 0, -1],
    ['a b c', 'gone', Number.NaN, -1],
  ])('in [%s], %s to %d lands on %d', (ids, id, toIndex, expected) => {
    expect(clampMoveIndex(strip(ids), id, toIndex)).toBe(expected);
  });

  it('keeps every strip in blocks, and moves the tab as asked when the move stays in its block', () => {
    const requests = [-9, -1, -0.5, 0, 0.5, 1, 2, 2.7, 3, 4, 5, 9, Infinity, -Infinity];
    for (const tabs of strips(5)) {
      for (const tab of tabs) {
        for (const toIndex of requests) {
          const index = clampMoveIndex(tabs, tab.id, toIndex);
          const moved = moveItem(tabs, tab.id, index);
          expect(isInBlocks(moved), `${idsOf(tabs)} ${tab.id} ${toIndex}`).toBe(true);
          expect(moved[index]).toBe(tab);
          // It is the place `moveItem` would have used, whenever that place is in the tab's own block.
          const asked = moveItem(tabs, tab.id, toIndex);
          if (isInBlocks(asked)) {
            expect(moved).toEqual(asked);
          }
          // What it lands on is already allowed.
          expect(clampMoveIndex(tabs, tab.id, index)).toBe(index);
        }
      }
    }
  });

  it('gives an unknown tab an index that moves nothing', () => {
    const tabs = strip('p1 a b');
    expect(moveItem(tabs, 'gone', clampMoveIndex(tabs, 'gone', 1))).toBe(tabs);
  });
});

describe('indexAfterPinChange', () => {
  it.each<[string, string, boolean, number, string]>([
    // strip, tab, pinned from now on, index, the strip afterwards
    ['a b c', 'a', true, 0, 'a b c'],
    ['a b c', 'b', true, 0, 'b a c'],
    ['a b c', 'c', true, 0, 'c a b'],
    ['p1 p2 a b c', 'a', true, 2, 'p1 p2 a b c'],
    ['p1 p2 a b c', 'c', true, 2, 'p1 p2 c a b'],
    ['p1 a', 'a', true, 1, 'p1 a'],
    ['a', 'a', true, 0, 'a'],
    ['p1 p2 p3 a b', 'p1', false, 2, 'p2 p3 p1 a b'],
    ['p1 p2 p3 a b', 'p2', false, 2, 'p1 p3 p2 a b'],
    ['p1 p2 p3 a b', 'p3', false, 2, 'p1 p2 p3 a b'],
    ['p1 p2 p3', 'p1', false, 2, 'p2 p3 p1'],
    ['p1', 'p1', false, 0, 'p1'],
    ['p1 a', 'p1', false, 0, 'p1 a'],
  ])('in [%s], %s with pinned %j goes to %i: [%s]', (ids, id, pinned, expected, after) => {
    const tabs = strip(ids);
    expect(indexAfterPinChange(tabs, id, pinned)).toBe(expected);
    expect(idsOf(moveItem(tabs, id, expected))).toBe(after);
  });

  it.each([true, false])('gives -1 for an unknown tab (pinned %j)', (pinned) => {
    expect(indexAfterPinChange(strip('p1 a b'), 'gone', pinned)).toBe(-1);
    expect(indexAfterPinChange([], 'a', pinned)).toBe(-1);
  });

  it('puts a pinned tab last in the pinned block and an unpinned one first in the other', () => {
    for (const tabs of strips(5)) {
      for (const tab of tabs) {
        const pinned = !tab.pinned;
        const changed = tabs.map((other) => (other === tab ? { ...other, pinned } : other));
        const index = indexAfterPinChange(tabs, tab.id, pinned);
        // The same answer whether or not the strip already shows the change.
        expect(indexAfterPinChange(changed, tab.id, pinned)).toBe(index);
        const moved = moveItem(changed, tab.id, index);
        expect(isInBlocks(moved), `${idsOf(tabs)} ${tab.id}`).toBe(true);
        expect(moved[index]?.id).toBe(tab.id);
        expect(moved[index + (pinned ? 1 : -1)]?.pinned ?? !pinned).toBe(!pinned);
        // The other tabs keep their order.
        expect(moved.filter((other) => other.id !== tab.id)).toEqual(
          tabs.filter((other) => other !== tab),
        );
      }
    }
  });
});
