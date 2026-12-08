import { describe, expect, it } from 'vitest';
import {
  arrive,
  type Awaited,
  backTargets,
  forwardTargets,
  isVisit,
  MAX_FAILED,
  withFailed,
  withoutFailed,
} from './arrivals';

const A = 'https://tides.example/a';
const B = 'https://tides.example/b';
const C = 'https://tides.example/c';
const D = 'https://tides.example/d';
const entries = [A, B, C, D].map((url) => ({ url, title: '' }));
const awaiting = (...urls: string[]): Awaited => new Set(urls);

describe('backTargets', () => {
  it('holds every entry before the one on show, not only the one before it', () => {
    // Chromium passes over the entry of a page that moved on by itself: a step back from D may end at A.
    expect([...backTargets(entries, 3)]).toEqual([A, B, C]);
    expect([...backTargets(entries, 1)]).toEqual([A]);
  });

  it('holds nothing at the first entry, or for an index that is none', () => {
    expect(backTargets(entries, 0).size).toBe(0);
    expect(backTargets(entries, -1).size).toBe(0);
    expect(backTargets([], 0).size).toBe(0);
  });

  it('does not hold the entry on show', () => {
    expect(backTargets(entries, 2).has(C)).toBe(false);
  });
});

describe('forwardTargets', () => {
  it('holds every entry after the one on show', () => {
    expect([...forwardTargets(entries, 0)]).toEqual([B, C, D]);
    expect([...forwardTargets(entries, 2)]).toEqual([D]);
  });

  it('holds nothing at the last entry, or past it', () => {
    expect(forwardTargets(entries, 3).size).toBe(0);
    expect(forwardTargets(entries, 9).size).toBe(0);
    expect(forwardTargets([], 0).size).toBe(0);
  });

  it('holds every entry for an index before the first', () => {
    expect([...forwardTargets(entries, -1)]).toEqual([A, B, C, D]);
    expect([...forwardTargets(entries, -7)]).toEqual([A, B, C, D]);
  });
});

describe('arrive', () => {
  it('is a visit when nothing was on its way', () => {
    expect(arrive(null, A, false)).toEqual({ returned: false, awaited: null });
    expect(arrive(null, A, true)).toEqual({ returned: false, awaited: null });
  });

  it('is a return at any address the step may end at, and the step is over', () => {
    for (const url of [A, B]) {
      expect(arrive(awaiting(A, B), url, false)).toEqual({ returned: true, awaited: null });
      expect(arrive(awaiting(A, B), url, true)).toEqual({ returned: true, awaited: null });
    }
  });

  it('is a visit when a new document arrives somewhere else, and the step is over', () => {
    expect(arrive(awaiting(A, B), C, false)).toEqual({ returned: false, awaited: null });
  });

  it('leaves a step on its way when the page on show only changes its own address', () => {
    const awaited = awaiting(A, B);
    // `history.replaceState` in the page being left: the step still ends at A, and is no visit there.
    const changed = arrive(awaited, C, true);
    expect(changed).toEqual({ returned: false, awaited });
    expect(arrive(changed.awaited, A, false)).toEqual({ returned: true, awaited: null });
  });

  it('treats one arrival as the end of the step, not two', () => {
    const first = arrive(awaiting(A), A, false);
    expect(first.returned).toBe(true);
    expect(arrive(first.awaited, A, false).returned).toBe(false);
  });
});

describe('isVisit', () => {
  it('records an arrival that is no return', () => {
    expect(isVisit({ returned: false, awaited: null }, false)).toBe(true);
    expect(isVisit({ returned: false, awaited: null }, true)).toBe(true);
  });

  it('does not record a return to a page that had loaded', () => {
    expect(isVisit({ returned: true, awaited: null }, false)).toBe(false);
  });

  it('records a return to a page that had failed to load: it is seen for the first time', () => {
    expect(isVisit({ returned: true, awaited: null }, true)).toBe(true);
  });
});

describe('withFailed', () => {
  it('adds an address as the newest', () => {
    expect(withFailed([], A)).toEqual([A]);
    expect(withFailed([A], B)).toEqual([A, B]);
  });

  it('holds an address once, as the newest', () => {
    expect(withFailed([A, B, C], A)).toEqual([B, C, A]);
  });

  it('drops the oldest when there are more than a tab remembers', () => {
    const many = Array.from({ length: MAX_FAILED }, (_, n) => `https://tides.example/${n}`);
    const next = withFailed(many, A);
    expect(next).toHaveLength(MAX_FAILED);
    expect(next.at(-1)).toBe(A);
    expect(next).not.toContain(many[0]);
    expect(next[0]).toBe(many[1]);
  });

  it('leaves the list it was given as it was', () => {
    const failed = [A, B];
    withFailed(failed, C);
    expect(failed).toEqual([A, B]);
  });
});

describe('withoutFailed', () => {
  it('takes the address out', () => {
    expect(withoutFailed([A, B, C], B)).toEqual([A, C]);
  });

  it('gives the same list when the address is not in it', () => {
    const failed = [A, B];
    expect(withoutFailed(failed, C)).toBe(failed);
  });
});
