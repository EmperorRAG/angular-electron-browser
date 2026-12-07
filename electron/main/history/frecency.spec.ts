import { describe, expect, it } from 'vitest';

import { FRECENCY_HALF_LIFE_MS, FRECENCY_OF_ONE_VISIT, frecency } from './frecency';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 7, 12);

/** The frecency, today, of a page last visited `daysAgo` days ago. */
const at = (visits: number, typed = 0, daysAgo = 0): number =>
  frecency({ visits, typed, lastVisit: NOW - daysAgo * DAY }, NOW);

describe('frecency', () => {
  it.each([
    // visits, typed, days since the last visit, frecency
    [1, 0, 0, 100],
    [1, 1, 0, 200],
    [4, 0, 0, 200],
    [4, 4, 0, 400],
    [100, 0, 0, 1000],
    [1, 0, 30, 50],
    [1, 0, 60, 25],
    [16, 0, 30, 200],
    [9, 9, 90, 75],
    [2, 0, 0, 141],
    [0.25, 0, 0, 50],
  ])('%d visits, %d typed, %d days ago: %d', (visits, typed, daysAgo, expected) => {
    expect(at(visits, typed, daysAgo)).toBe(expected);
  });

  it('names its scale', () => {
    expect(FRECENCY_OF_ONE_VISIT).toBe(at(1));
    expect(FRECENCY_HALF_LIFE_MS).toBe(30 * DAY);
  });

  it('grows with every visit', () => {
    for (let visits = 0; visits < 300; visits += 1) {
      expect(at(visits + 1)).toBeGreaterThan(at(visits));
    }
  });

  it('adds less for a visit the more visits there were', () => {
    const gain = (visits: number): number => at(visits + 1) - at(visits);
    expect(gain(1)).toBeGreaterThan(gain(10));
    expect(gain(10)).toBeGreaterThan(gain(100));
    expect(gain(100)).toBeGreaterThan(gain(10_000));
    // Twice the visits is well under twice the frecency.
    expect(at(200)).toBeLessThan(1.5 * at(100));
  });

  it.each([1, 2, 5, 50, 1000])('counts a typed visit for more, with %d visits', (visits) => {
    for (let typed = 0; typed < Math.min(visits, 20); typed += 1) {
      expect(at(visits, typed + 1)).toBeGreaterThan(at(visits, typed));
    }
    // One visit, typed, is worth more than two by link.
    expect(at(visits, visits)).toBeGreaterThan(at(2 * visits, 0));
  });

  it.each([
    [1, 2],
    [2, 10],
    [5, Number.POSITIVE_INFINITY],
    [0.5, 1],
  ])('counts no more typed visits than visits (%d visits, %d typed)', (visits, typed) => {
    expect(at(visits, typed)).toBe(at(visits, visits));
  });

  it('halves for every thirty days since the last visit', () => {
    expect([0, 30, 60, 90, 120].map((daysAgo) => at(64, 0, daysAgo))).toEqual([
      800, 400, 200, 100, 50,
    ]);
  });

  it('never grows with age', () => {
    const ages = [0, 1 / 24, 1, 2, 7, 14, 30, 31, 90, 180, 365, 3650, 36_500];
    for (const [visits, typed] of [
      [1, 0],
      [3, 1],
      [250, 40],
    ] as const) {
      const scores = ages.map((daysAgo) => at(visits, typed, daysAgo));
      expect(scores).toEqual([...scores].sort((a, b) => b - a));
      expect(scores[0]).toBeGreaterThan(scores[6] ?? 0);
    }
  });

  it('forgets a page nobody went back to', () => {
    expect(at(1, 0, 365)).toBe(0);
    expect(at(1000, 1000, 3650)).toBe(0);
  });

  it('puts a page visited today above one visited as often a month ago', () => {
    expect(at(10, 2, 0)).toBeGreaterThan(at(10, 2, 30));
    // Many visits long ago are still worth something next to one visit today.
    expect(at(400, 0, 60)).toBeGreaterThan(at(1, 0, 0));
  });

  it.each([1, 1000, 5 * DAY, 400 * DAY, Number.POSITIVE_INFINITY])(
    'counts a last visit %d ms in the future as made now',
    (ahead) => {
      expect(frecency({ visits: 3, typed: 1, lastVisit: NOW + ahead }, NOW)).toBe(at(3, 1));
    },
  );

  it.each([
    [0, 0],
    [0, 5],
    [-1, 0],
    [-3, -3],
    [Number.NaN, 0],
    [Number.NaN, 3],
    [Number.NEGATIVE_INFINITY, 1],
  ])('gives 0 for %d visits (%d typed)', (visits, typed) => {
    expect(at(visits, typed)).toBe(0);
  });

  it.each([-2, Number.NaN, Number.NEGATIVE_INFINITY, 0])(
    'counts %d typed visits as none',
    (typed) => {
      expect(at(4, typed)).toBe(at(4, 0));
    },
  );

  it.each([
    [Number.NaN, NOW],
    [NOW, Number.NaN],
    [Number.NaN, Number.NaN],
    [Number.NEGATIVE_INFINITY, NOW],
    [NOW, Number.POSITIVE_INFINITY],
    [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY],
    [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY],
  ])('gives 0 when the last visit is %d and the time is %d', (lastVisit, now) => {
    expect(frecency({ visits: 10, typed: 10, lastVisit }, now)).toBe(0);
  });

  it('is always a whole number that is 0 or more', () => {
    const counts = [
      0,
      1,
      2.5,
      1e6,
      Number.MAX_SAFE_INTEGER,
      Number.MAX_VALUE,
      Infinity,
      -Infinity,
      NaN,
      -1,
    ];
    const times = [
      NOW,
      NOW - DAY,
      0,
      -1e15,
      NOW + 1e15,
      Number.MAX_VALUE,
      Infinity,
      -Infinity,
      NaN,
    ];
    for (const visits of counts) {
      for (const typed of counts) {
        for (const lastVisit of times) {
          for (const now of times) {
            const score = frecency({ visits, typed, lastVisit }, now);
            expect(
              Number.isSafeInteger(score) && score >= 0,
              `${visits} ${typed} ${lastVisit} ${now}`,
            ).toBe(true);
            expect(Object.is(score, -0)).toBe(false);
          }
        }
      }
    }
  });

  it('does not change what it is given', () => {
    const stats = Object.freeze({ visits: 3, typed: 1, lastVisit: NOW });
    expect(frecency(stats, NOW)).toBe(frecency(stats, NOW));
    expect(stats).toEqual({ visits: 3, typed: 1, lastVisit: NOW });
  });
});
