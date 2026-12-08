import { describe, expect, it } from 'vitest';
import { createStore } from './store';

describe('createStore', () => {
  it('holds a value and tells listeners when it changes', () => {
    const store = createStore(1);
    const seen: number[] = [];
    store.subscribe((value) => seen.push(value));
    store.set(2);
    store.set(3);
    expect(store.get()).toBe(3);
    expect(seen).toEqual([2, 3]);
  });

  it('tells nobody when the very same value is set', () => {
    const value = { n: 1 };
    const store = createStore(value);
    let calls = 0;
    store.subscribe(() => calls++);
    store.set(value);
    expect(calls).toBe(0);
  });

  it('stops telling a listener that unsubscribed, even one that leaves while being told', () => {
    const store = createStore(0);
    const seen: string[] = [];
    const stopFirst = store.subscribe(() => {
      seen.push('first');
      stopFirst();
    });
    store.subscribe(() => seen.push('second'));
    store.set(1);
    store.set(2);
    expect(seen).toEqual(['first', 'second', 'second']);
  });
});
