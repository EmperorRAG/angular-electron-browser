/**
 * Keeps a stream of updates (download progress, a window being resized) to one message per interval without
 * losing the last one. The clock and the timers are passed in, so the rule can be tested without waiting.
 */

export interface Timers {
  readonly now: () => number;
  readonly setTimeout: (run: () => void, ms: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
}

export interface Throttled<A extends readonly unknown[]> {
  (...args: A): void;
  /** Runs a waiting call now. */
  readonly flush: () => void;
  /** Drops a waiting call. */
  readonly cancel: () => void;
}

/** The longest delay a timer takes: Node and Chromium read a longer one as 1 ms. */
const MAX_DELAY_MS = 2 ** 31 - 1;

/** The global clock and timers. The clock is the monotonic one: setting the system time does not move it. */
export const GLOBAL_TIMERS: Timers = {
  now: () => performance.now(),
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (handle) => {
    clearTimeout(handle as Parameters<typeof clearTimeout>[0]);
  },
};

/**
 * Leading and trailing: the first call runs at once; calls inside `intervalMs` collapse into one call, made when
 * the interval ends, with the latest arguments.
 *
 * - Every call that runs starts a new interval, so two runs are never closer than `intervalMs`, and the last
 *   call is never lost: it runs when its interval ends, or at once when the interval is already over.
 * - `flush` runs the waiting call now and starts a new interval. `cancel` drops it and leaves the interval as it
 *   is.
 * - An interval that is not above zero throttles nothing: every call runs at once.
 * - `run` may call the throttle again, and may throw: the throttle has settled its state before it calls `run`.
 */
export function createThrottle<A extends readonly unknown[]>(
  run: (...args: A) => void,
  intervalMs: number,
  timers: Timers = GLOBAL_TIMERS,
): Throttled<A> {
  const interval = intervalMs > 0 ? Math.min(intervalMs, MAX_DELAY_MS) : 0;
  let lastRun: number | null = null;
  let waiting: A | null = null;
  // Wrapped, because a timer handle may be any value, 0 and undefined included.
  let timer: { readonly handle: unknown } | null = null;

  const stopTimer = (): void => {
    if (timer) {
      timers.clearTimeout(timer.handle);
      timer = null;
    }
  };
  const runNow = (args: A, now: number): void => {
    stopTimer();
    waiting = null;
    lastRun = now;
    run(...args);
  };
  const flush = (): void => {
    if (waiting) {
      runNow(waiting, timers.now());
    }
  };
  const cancel = (): void => {
    stopTimer();
    waiting = null;
  };
  const onTimer = (): void => {
    timer = null;
    flush();
  };
  const call = (...args: A): void => {
    const now = timers.now();
    const elapsed = lastRun === null ? interval : now - lastRun;
    if (elapsed >= 0 && elapsed < interval) {
      waiting = args;
      timer ??= { handle: timers.setTimeout(onTimer, interval - elapsed) };
    } else {
      // The interval is over. So it is when the clock went backwards: a clock that was set back must not hold
      // calls for as long as it jumped. A call that was still waiting for a late timer is older than this one.
      runNow(args, now);
    }
  };
  return Object.assign(call, { flush, cancel });
}
