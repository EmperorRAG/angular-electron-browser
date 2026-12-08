import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_HISTORY_PAGE, MAX_HISTORY_QUERY_LENGTH } from '@oriel/contract';
import type { Visit } from '../services';
import {
  comesAfter,
  createNotifier,
  folded,
  isRecordedAddress,
  isRecordedOrigin,
  keptTitle,
  keptVisit,
  pageSize,
  pageStart,
  rankedIndex,
  searchTerms,
  visitNumber,
} from './history-rules';

const A = 'https://a.example/';

describe('what a history store keeps of a visit', () => {
  it('keeps the address as it is, with its origin, a clean title and a whole time', () => {
    expect(
      keptVisit({ url: `${A}tides?day=2#noon`, title: ' Tides ', typed: true, at: 10.4 }),
    ).toEqual({
      url: `${A}tides?day=2#noon`,
      title: 'Tides',
      typed: true,
      at: 10,
      origin: 'https://a.example',
    });
  });

  it('gives a file no origin', () => {
    expect(
      keptVisit({ url: 'file:///home/sam/notes.html', title: '', typed: false, at: 1 }),
    ).toEqual({
      url: 'file:///home/sam/notes.html',
      title: '',
      typed: false,
      at: 1,
      origin: null,
    });
  });

  it('never throws, whatever it is given', () => {
    const things: unknown[] = [
      null,
      undefined,
      'https://a.example/',
      42,
      {},
      { url: 42, at: 1 },
      { url: A },
      { url: A, at: '1' },
      { url: A, at: 1, title: 42, typed: 'yes' },
    ];
    for (const thing of things) {
      expect(() => keptVisit(thing as Visit)).not.toThrow();
    }
    expect(things.map((thing) => keptVisit(thing as Visit)).filter(Boolean)).toEqual([
      // Only the last one is a visit: its title is no text and it is not known to have been typed.
      { url: A, title: '', typed: false, at: 1, origin: 'https://a.example' },
    ]);
  });

  it('takes a title that is no text, or only repeats the address, as none', () => {
    expect(keptTitle(undefined, A)).toBe('');
    expect(keptTitle(42, A)).toBe('');
    expect(keptTitle(A, A)).toBe('');
    expect(keptTitle(`  ${A}  `, A)).toBe('');
    expect(keptTitle('Alpha', A)).toBe('Alpha');
  });

  it('knows the addresses that could have been recorded', () => {
    expect(
      ['https://a.example/', 'HTTP://a.example/', 'file:///tmp/a'].map(isRecordedAddress),
    ).toEqual([true, true, true]);
    expect(
      [
        'javascript:alert(1)',
        'oriel://settings',
        'data:text/html,hi',
        ' https://a.example/',
        '',
      ].map(isRecordedAddress),
    ).toEqual([false, false, false, false, false]);
  });

  it('knows the sites that a recorded visit could have given', () => {
    expect(
      ['https://a.example', 'http://b.example:8080', 'http://127.0.0.1:4321'].map(isRecordedOrigin),
    ).toEqual([true, true, true]);
    expect(
      [
        'https://a.example/',
        'HTTPS://a.example',
        'https://a.example:443',
        'file://',
        'null',
        'javascript:alert(1)',
        'oriel://settings',
        ' https://a.example',
        '',
        `https://${'a'.repeat(3000)}.example`,
        42 as unknown as string,
      ].map(isRecordedOrigin),
    ).toEqual(Array.from({ length: 11 }, () => false));
  });
});

describe('how a search is read', () => {
  it('splits the text into words, in lower case, each one once', () => {
    const tab = String.fromCharCode(9);
    expect(searchTerms(`  Tide  TIMES${tab}tide hout-bay `)).toEqual(['tide', 'times', 'hout-bay']);
    expect(searchTerms('')).toEqual([]);
    expect(searchTerms('   ')).toEqual([]);
  });

  it('reads no more of the text than a search may hold', () => {
    const long = `${'a'.repeat(MAX_HISTORY_QUERY_LENGTH - 1)} b c d`;
    expect(searchTerms(long)).toEqual(['a'.repeat(MAX_HISTORY_QUERY_LENGTH - 1)]);
  });

  it('looks through the title and the address, in lower case', () => {
    expect(folded('Tide Times', 'https://Tides.example/Hout-Bay')).toBe(
      'tide times https://tides.example/hout-bay',
    );
  });

  it('keeps a page between one visit and the most a page may hold', () => {
    expect(
      [1, 50, MAX_HISTORY_PAGE, MAX_HISTORY_PAGE + 1, 0, -3, 2.9, Number.NaN, Infinity].map(
        pageSize,
      ),
    ).toEqual([1, 50, MAX_HISTORY_PAGE, MAX_HISTORY_PAGE, 1, 1, 2, 1, MAX_HISTORY_PAGE]);
  });

  it('starts a page at the newest visit when it is told no place, or a time that is none', () => {
    const top = { at: Infinity, id: Infinity };
    expect(pageStart(undefined)).toEqual(top);
    expect(pageStart({ visitedAt: Number.NaN, id: '7' })).toEqual(top);
  });

  it('starts a page after the visit it is given, by its time and its number', () => {
    expect(pageStart({ visitedAt: 5, id: '7' })).toEqual({ at: 5, id: 7 });
    expect(pageStart({ visitedAt: -Infinity, id: '7' })).toEqual({ at: -Infinity, id: 7 });
  });

  it('starts after every visit of the millisecond when the id is not one a store gave out', () => {
    for (const id of ['', '0', '-1', '1.5', 'v7', '7 OR 1=1']) {
      expect(pageStart({ visitedAt: 5, id })).toEqual({ at: 5, id: 0 });
    }
  });

  it('lists a visit after a place when it is older, or of the same millisecond and recorded earlier', () => {
    const start = { at: 5, id: 7 };
    expect(comesAfter({ at: 4, id: 99 }, start)).toBe(true);
    expect(comesAfter({ at: 5, id: 6 }, start)).toBe(true);
    // The visit itself, and what is listed before it.
    expect(comesAfter({ at: 5, id: 7 }, start)).toBe(false);
    expect(comesAfter({ at: 5, id: 8 }, start)).toBe(false);
    expect(comesAfter({ at: 6, id: 1 }, start)).toBe(false);
    // From the top, everything follows.
    expect(comesAfter({ at: 8.64e15, id: 2 ** 53 }, pageStart(undefined))).toBe(true);
  });

  it('reads the number of a visit from its id, and nothing from anything else', () => {
    expect(['1', '42', '9007199254740991'].map(visitNumber)).toEqual([1, 42, 9007199254740991]);
    expect(
      ['', '0', '01', '-1', '1.5', '1e3', ' 1', '1 ', 'v1', '9007199254740993', '1'.repeat(17)].map(
        visitNumber,
      ),
    ).toEqual(Array.from({ length: 11 }, () => null));
    expect(visitNumber(1 as unknown as string)).toBeNull();
  });
});

describe('the index', () => {
  it('ranks by score, then by the last visit, then by the address', () => {
    const now = Date.UTC(2026, 11, 7);
    const candidate = (url: string, visits: number, lastVisit: number, title = '') => ({
      url,
      title,
      visits,
      typed: 0,
      lastVisit,
    });
    expect(
      rankedIndex(
        [
          candidate('https://c.example/', 1, 5),
          candidate('https://b.example/', 1, 5),
          candidate('https://d.example/', 1, 9),
          candidate('https://a.example/', 4, now, 'Alpha'),
        ],
        now,
      ),
    ).toEqual([
      { url: 'https://a.example/', title: 'Alpha', score: 200 },
      { url: 'https://d.example/', title: 'https://d.example/', score: 0 },
      { url: 'https://b.example/', title: 'https://b.example/', score: 0 },
      { url: 'https://c.example/', title: 'https://c.example/', score: 0 },
    ]);
  });
});

describe('createNotifier', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('tells every listener once for the changes of a burst, counted from the first of them', () => {
    const notifier = createNotifier(100);
    const told: string[] = [];
    notifier.subscribe(() => told.push('one'));
    notifier.subscribe(() => told.push('two'));
    notifier.changed();
    vi.advanceTimersByTime(99);
    notifier.changed();
    expect(told).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(told).toEqual(['one', 'two']);

    notifier.changed();
    vi.advanceTimersByTime(100);
    expect(told).toEqual(['one', 'two', 'one', 'two']);
    vi.advanceTimersByTime(1000);
    expect(told).toHaveLength(4);
  });

  it('starts no timer while nobody listens', () => {
    const notifier = createNotifier(100);
    notifier.changed();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('lets a listener stop itself, or another, while it is told', () => {
    const notifier = createNotifier(0);
    const told: string[] = [];
    const stopFirst = notifier.subscribe(() => {
      told.push('first');
      stopFirst();
    });
    notifier.subscribe(() => told.push('second'));
    notifier.changed();
    vi.advanceTimersByTime(0);
    notifier.changed();
    vi.advanceTimersByTime(0);
    expect(told).toEqual(['first', 'second', 'second']);
  });

  it('tells the others when one listener fails', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const notifier = createNotifier(0);
    let told = 0;
    notifier.subscribe(() => {
      throw new Error('This listener fails.');
    });
    notifier.subscribe(() => told++);
    notifier.changed();
    expect(() => vi.advanceTimersByTime(0)).not.toThrow();
    expect(told).toBe(1);
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it('tells nobody once it is stopped, not even of a change made before', () => {
    const notifier = createNotifier(100);
    let told = 0;
    notifier.subscribe(() => told++);
    notifier.changed();
    notifier.stop();
    notifier.subscribe(() => told++);
    notifier.changed();
    vi.advanceTimersByTime(1000);
    expect(told).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
