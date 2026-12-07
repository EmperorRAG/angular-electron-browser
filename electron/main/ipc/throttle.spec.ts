import { describe, expect, it } from 'vitest';

import { createThrottle, type Throttled, type Timers } from './throttle';

interface FakeTimer {
  readonly at: number;
  readonly delay: number;
  readonly run: () => void;
}

/** A clock that moves only when it is told to, and timers that run when the clock passes them. */
function fakeTimers(start = 5000) {
  let now = start;
  let handles = 0;
  const waiting = new Map<number, FakeTimer>();
  const delays: number[] = [];
  let cleared = 0;
  const timers: Timers = {
    now: () => now,
    setTimeout: (run, ms) => {
      handles += 1;
      waiting.set(handles, { at: now + ms, delay: ms, run });
      delays.push(ms);
      return handles;
    },
    clearTimeout: (handle) => {
      if (waiting.delete(handle as number)) {
        cleared += 1;
      }
    },
  };
  return {
    timers,
    /** Moves the clock on, running each timer at the moment it is due. */
    advance(ms: number): void {
      const end = now + ms;
      for (;;) {
        const [handle, timer] =
          [...waiting].sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0] ?? [];
        if (handle === undefined || timer === undefined || timer.at > end) {
          break;
        }
        waiting.delete(handle);
        // A timer that is already late runs now; the clock never goes back for it.
        now = Math.max(now, timer.at);
        timer.run();
      }
      now = end;
    },
    /** Moves the clock without running any timer: the event loop was busy, or the clock was set. */
    setClock(value: number): void {
      now = value;
    },
    now: (): number => now,
    /** How many timers are waiting. */
    count: (): number => waiting.size,
    /** Every delay a timer was asked for, in order. */
    delays: (): readonly number[] => delays,
    cleared: (): number => cleared,
  };
}

/** A throttle of 100 ms on a fake clock, with a record of what ran and when. */
function setUp(intervalMs = 100) {
  const clock = fakeTimers();
  const start = clock.now();
  const runs: (readonly [at: number, value: string])[] = [];
  const throttled: Throttled<[value: string]> = createThrottle(
    (value: string) => {
      runs.push([clock.now() - start, value]);
    },
    intervalMs,
    clock.timers,
  );
  return { clock, runs, throttled };
}

describe('createThrottle', () => {
  it('runs the first call at once', () => {
    const { clock, runs, throttled } = setUp();
    throttled('a');
    expect(runs).toEqual([[0, 'a']]);
    expect(clock.count()).toBe(0);
  });

  it('runs nothing more after a single call', () => {
    const { clock, runs, throttled } = setUp();
    throttled('a');
    clock.advance(1000);
    expect(runs).toEqual([[0, 'a']]);
    expect(clock.delays()).toEqual([]);
  });

  it('collapses the calls inside the interval into one, made when the interval ends, with the latest arguments', () => {
    const { clock, runs, throttled } = setUp();
    throttled('a');
    clock.advance(10);
    throttled('b');
    clock.advance(20);
    throttled('c');
    clock.advance(40);
    throttled('d');
    expect(runs).toEqual([[0, 'a']]);
    clock.advance(29);
    expect(runs).toEqual([[0, 'a']]);
    clock.advance(1);
    expect(runs).toEqual([
      [0, 'a'],
      [100, 'd'],
    ]);
    clock.advance(1000);
    expect(runs).toHaveLength(2);
  });

  it('sets one timer for the waiting call, for what is left of the interval', () => {
    const { clock, throttled } = setUp();
    throttled('a');
    clock.advance(30);
    throttled('b');
    throttled('c');
    clock.advance(30);
    throttled('d');
    expect(clock.delays()).toEqual([70]);
    expect(clock.count()).toBe(1);
  });

  it('starts a new interval with the call it made when the last one ended', () => {
    const { clock, runs, throttled } = setUp();
    throttled('a');
    clock.advance(10);
    throttled('b');
    clock.advance(140); // "b" ran at 100; it is now 150
    throttled('c');
    expect(runs).toEqual([
      [0, 'a'],
      [100, 'b'],
    ]);
    expect(clock.delays()).toEqual([90, 50]);
    clock.advance(50);
    expect(runs).toEqual([
      [0, 'a'],
      [100, 'b'],
      [200, 'c'],
    ]);
  });

  it.each([100, 101, 5000])(
    'runs a call at once when %d ms have passed since the last run',
    (later) => {
      const { clock, runs, throttled } = setUp();
      throttled('a');
      clock.advance(later);
      throttled('b');
      expect(runs).toEqual([
        [0, 'a'],
        [later, 'b'],
      ]);
      expect(clock.count()).toBe(0);
    },
  );

  it('holds a call made 1 ms before the interval ends for that 1 ms', () => {
    const { clock, runs, throttled } = setUp();
    throttled('a');
    clock.advance(99);
    throttled('b');
    expect(runs).toHaveLength(1);
    expect(clock.delays()).toEqual([1]);
    clock.advance(1);
    expect(runs[1]).toEqual([100, 'b']);
  });

  it('lets a steady stream through once per interval, and never loses the last call', () => {
    const { clock, runs, throttled } = setUp();
    for (let call = 0; call < 100; call += 1) {
      throttled(`call ${call}`);
      clock.advance(10);
    }
    expect(runs).toEqual([
      [0, 'call 0'],
      ...Array.from({ length: 10 }, (_, index) => [100 * (index + 1), `call ${10 * index + 9}`]),
    ]);
    clock.advance(1000);
    expect(runs).toHaveLength(11);
    expect(runs[10]).toEqual([1000, 'call 99']);
  });

  it('never runs twice within one interval, whenever the calls come', () => {
    const { clock, runs, throttled } = setUp();
    let seed = 11;
    const next = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };
    let last = '';
    for (let call = 0; call < 2000; call += 1) {
      last = `call ${call}`;
      throttled(last);
      clock.advance(next() % 4 === 0 ? next() % 250 : next() % 20);
    }
    clock.advance(100);
    for (let index = 1; index < runs.length; index += 1) {
      expect((runs[index]?.[0] ?? 0) - (runs[index - 1]?.[0] ?? 0)).toBeGreaterThanOrEqual(100);
    }
    expect(runs.at(-1)?.[1]).toBe(last);
    expect(clock.count()).toBe(0);
  });

  describe('flush', () => {
    it('runs the waiting call now, and only once', () => {
      const { clock, runs, throttled } = setUp();
      throttled('a');
      clock.advance(10);
      throttled('b');
      throttled.flush();
      expect(runs).toEqual([
        [0, 'a'],
        [10, 'b'],
      ]);
      expect(clock.count()).toBe(0);
      throttled.flush();
      clock.advance(1000);
      expect(runs).toHaveLength(2);
    });

    it('does nothing when no call is waiting', () => {
      const { clock, runs, throttled } = setUp();
      throttled.flush();
      throttled('a');
      throttled.flush();
      clock.advance(1000);
      throttled.flush();
      expect(runs).toEqual([[0, 'a']]);
    });

    it('starts a new interval', () => {
      const { clock, runs, throttled } = setUp();
      throttled('a');
      clock.advance(10);
      throttled('b');
      throttled.flush();
      clock.advance(50);
      throttled('c');
      expect(runs).toHaveLength(2);
      clock.advance(50);
      expect(runs[2]).toEqual([110, 'c']);
    });
  });

  describe('cancel', () => {
    it('drops the waiting call and its timer', () => {
      const { clock, runs, throttled } = setUp();
      throttled('a');
      clock.advance(10);
      throttled('b');
      throttled.cancel();
      expect(clock.count()).toBe(0);
      expect(clock.cleared()).toBe(1);
      clock.advance(1000);
      throttled.flush();
      expect(runs).toEqual([[0, 'a']]);
    });

    it('does nothing when no call is waiting', () => {
      const { clock, runs, throttled } = setUp();
      throttled.cancel();
      throttled('a');
      throttled.cancel();
      expect(runs).toEqual([[0, 'a']]);
      expect(clock.cleared()).toBe(0);
    });

    it('leaves the interval as it is: the next call still waits for its end', () => {
      const { clock, runs, throttled } = setUp();
      throttled('a');
      clock.advance(10);
      throttled('b');
      throttled.cancel();
      clock.advance(10);
      throttled('c');
      expect(runs).toHaveLength(1);
      clock.advance(80);
      expect(runs).toEqual([
        [0, 'a'],
        [100, 'c'],
      ]);
    });
  });

  it('runs a call at once when the timer for an older one is late, and drops the older one', () => {
    const { clock, runs, throttled } = setUp();
    throttled('a');
    clock.advance(10);
    throttled('old');
    clock.setClock(clock.now() + 500); // the event loop was busy: the timer has not run
    throttled('new');
    expect(runs).toEqual([
      [0, 'a'],
      [510, 'new'],
    ]);
    expect(clock.count()).toBe(0);
    clock.advance(1000);
    expect(runs).toHaveLength(2);
  });

  it('runs the waiting call when its timer comes late', () => {
    const { clock, runs, throttled } = setUp();
    throttled('a');
    clock.advance(10);
    throttled('b');
    clock.setClock(clock.now() + 500);
    clock.advance(0);
    expect(runs).toEqual([
      [0, 'a'],
      [510, 'b'],
    ]);
    // The new interval starts when the call really ran.
    clock.advance(99);
    throttled('c');
    expect(runs).toHaveLength(2);
    clock.advance(1);
    expect(runs[2]).toEqual([610, 'c']);
  });

  it('does not hold calls back when the clock is set back', () => {
    const { clock, runs, throttled } = setUp();
    throttled('a');
    clock.setClock(clock.now() - 3_600_000);
    throttled('b');
    expect(runs.map(([, value]) => value)).toEqual(['a', 'b']);
    clock.advance(10);
    throttled('c');
    expect(runs).toHaveLength(2);
    clock.advance(90);
    expect(runs.map(([, value]) => value)).toEqual(['a', 'b', 'c']);
  });

  it.each([0, -1, -100, Number.NaN, Number.NEGATIVE_INFINITY])(
    'throttles nothing when the interval is %d',
    (intervalMs) => {
      const { clock, runs, throttled } = setUp(intervalMs);
      throttled('a');
      throttled('b');
      clock.advance(1);
      throttled('c');
      expect(runs.map(([, value]) => value)).toEqual(['a', 'b', 'c']);
      expect(clock.delays()).toEqual([]);
    },
  );

  it('never asks for a delay longer than a timer can take', () => {
    const { clock, runs, throttled } = setUp(Number.POSITIVE_INFINITY);
    throttled('a');
    clock.advance(1_000_000);
    throttled('b');
    expect(runs).toEqual([[0, 'a']]);
    expect(clock.delays()).toEqual([2 ** 31 - 1 - 1_000_000]);
  });

  it('lets the function call the throttle again', () => {
    const clock = fakeTimers();
    const runs: number[] = [];
    const throttled: Throttled<[number]> = createThrottle(
      (depth: number) => {
        runs.push(depth);
        if (depth < 3) {
          throttled(depth + 1);
        }
      },
      100,
      clock.timers,
    );
    throttled(0);
    expect(runs).toEqual([0]);
    clock.advance(100);
    expect(runs).toEqual([0, 1]);
    clock.advance(1000);
    expect(runs).toEqual([0, 1, 2, 3]);
    expect(clock.count()).toBe(0);
  });

  it('keeps working when the function throws', () => {
    const clock = fakeTimers();
    const runs: string[] = [];
    const throttled = createThrottle(
      (value: string) => {
        runs.push(value);
        if (value.startsWith('bad')) {
          throw new Error(value);
        }
      },
      100,
      clock.timers,
    );
    expect(() => throttled('bad 1')).toThrow('bad 1');
    // The failed call still started an interval.
    throttled('b');
    expect(runs).toEqual(['bad 1']);
    clock.advance(100);
    expect(runs).toEqual(['bad 1', 'b']);
    clock.advance(10);
    throttled('bad 2');
    expect(() => throttled.flush()).toThrow('bad 2');
    clock.advance(1000);
    throttled('c');
    expect(runs).toEqual(['bad 1', 'b', 'bad 2', 'c']);
    expect(clock.count()).toBe(0);
  });

  it('passes every argument on, and none when there are none', () => {
    const clock = fakeTimers();
    const pairs: (readonly [string, number])[] = [];
    const pair = createThrottle(
      (name: string, bytes: number) => {
        pairs.push([name, bytes]);
      },
      100,
      clock.timers,
    );
    pair('a.zip', 1);
    pair('a.zip', 2);
    pair('b.zip', 3);
    clock.advance(100);
    expect(pairs).toEqual([
      ['a.zip', 1],
      ['b.zip', 3],
    ]);

    let count = 0;
    const plain = createThrottle(
      () => {
        count += 1;
      },
      100,
      clock.timers,
    );
    plain();
    plain();
    plain();
    clock.advance(100);
    expect(count).toBe(2);
  });

  it('keeps the state of each throttle to itself', () => {
    const clock = fakeTimers();
    const runs: string[] = [];
    const first = createThrottle((value: string) => runs.push(`first ${value}`), 100, clock.timers);
    const second = createThrottle(
      (value: string) => runs.push(`second ${value}`),
      100,
      clock.timers,
    );
    first('a');
    second('a');
    first('b');
    first.cancel();
    second('b');
    clock.advance(100);
    expect(runs).toEqual(['first a', 'second a', 'second b']);
  });

  it('works with timer handles of any value', () => {
    for (const handle of [0, undefined, null, '', false]) {
      let now = 0;
      let scheduled: (() => void) | null = null;
      const clearedWith: unknown[] = [];
      const runs: string[] = [];
      const throttled = createThrottle((value: string) => runs.push(value), 100, {
        now: () => now,
        setTimeout: (run) => {
          scheduled = run;
          return handle;
        },
        clearTimeout: (given) => {
          clearedWith.push(given);
          scheduled = null;
        },
      });
      throttled('a');
      throttled('b');
      throttled('c');
      expect(scheduled).not.toBeNull();
      throttled.cancel();
      expect(clearedWith).toEqual([handle]);
      now = 10;
      throttled('d');
      now = 100;
      (scheduled as (() => void) | null)?.();
      expect(runs).toEqual(['a', 'd']);
    }
  });

  it('uses the global clock and timers when it is given none', async () => {
    const runs: string[] = [];
    const throttled = createThrottle((value: string) => {
      runs.push(value);
    }, 20);
    throttled('a');
    throttled('b');
    throttled('c');
    expect(runs).toEqual(['a']);
    // Real time: wait for the call the interval ends with, for much longer than it should take.
    for (let waited = 0; runs.length < 2 && waited < 200; waited += 1) {
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
    }
    expect(runs).toEqual(['a', 'c']);
    throttled('d');
    throttled.cancel();
    throttled.flush();
    expect(runs.length).toBeLessThanOrEqual(3);
  });
});
