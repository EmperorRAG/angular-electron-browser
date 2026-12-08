import { describe, expect, it } from 'vitest';
import { activeAfterClose, moveItem } from './tab-list';

const tabs = (...ids: string[]) => ids.map((id) => ({ id }));
const ids = (items: readonly { id: string }[]) => items.map((item) => item.id).join('');

describe('moveItem', () => {
  it('moves an item to the index it should end up at', () => {
    expect(ids(moveItem(tabs('a', 'b', 'c', 'd'), 'a', 2))).toBe('bcad');
    expect(ids(moveItem(tabs('a', 'b', 'c', 'd'), 'd', 0))).toBe('dabc');
    expect(ids(moveItem(tabs('a', 'b', 'c', 'd'), 'b', 3))).toBe('acdb');
  });

  it('clamps the index to the list', () => {
    expect(ids(moveItem(tabs('a', 'b', 'c'), 'a', 99))).toBe('bca');
    expect(ids(moveItem(tabs('a', 'b', 'c'), 'c', -5))).toBe('cab');
  });

  it('returns the same list when nothing moves', () => {
    const list = tabs('a', 'b');
    expect(moveItem(list, 'a', 0)).toBe(list);
    expect(moveItem(list, 'missing', 1)).toBe(list);
  });
});

describe('activeAfterClose', () => {
  it('keeps the active tab when another one closes', () => {
    expect(activeAfterClose(['a', 'b', 'c'], 'a', 'c')).toBe('c');
  });

  it('activates the tab that takes the closed tab’s place', () => {
    expect(activeAfterClose(['a', 'b', 'c'], 'b', 'b')).toBe('c');
  });

  it('activates the new last tab when the last one closes', () => {
    expect(activeAfterClose(['a', 'b', 'c'], 'c', 'c')).toBe('b');
  });

  it('has no active tab once the only tab closes', () => {
    expect(activeAfterClose(['a'], 'a', 'a')).toBeNull();
  });

  it('ignores an id that is not in the list', () => {
    expect(activeAfterClose(['a', 'b'], 'x', 'a')).toBe('a');
  });
});
