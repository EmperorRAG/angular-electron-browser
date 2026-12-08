import {
  afterNextRender,
  DestroyRef,
  inject,
  InjectionToken,
  type Signal,
  signal,
} from '@angular/core';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * The clock of the pages that list things by day: the time "Today" and "Yesterday" are worked out from, and
 * the wait until they need working out again. A spec provides its own, so the headings it expects do not
 * depend on the day it runs, and midnight comes when the spec says.
 */
export interface DayClock {
  /** The time now, in milliseconds since the epoch. */
  readonly now: () => number;
  /** Calls `then` once, `ms` milliseconds from now. Returns a function that calls it off. */
  readonly after: (ms: number, then: () => void) => () => void;
}

export const DAY_CLOCK = new InjectionToken<DayClock>('DAY_CLOCK', {
  factory: () => ({
    now: () => Date.now(),
    after: (ms, then) => {
      const timer = setTimeout(then, ms);
      return () => clearTimeout(timer);
    },
  }),
});

/** The first millisecond of the local day that holds `time`. */
export function startOfDay(time: number): number {
  const day = new Date(time);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/** The first millisecond of the local day after the one that holds `time`. */
export function startOfNextDay(time: number): number {
  // A day is 23 to 25 hours long where clocks change, so a day and a half on is always inside the next day.
  return startOfDay(startOfDay(time) + 36 * HOUR);
}

/**
 * The first millisecond of the day it is, as a signal that moves on at midnight for as long as the page that
 * asked for it is open. "Today" and "Yesterday" are true until midnight; a page left open overnight would go
 * on calling yesterday today. Call it where `inject` works.
 */
export function today(): Signal<number> {
  const clock = inject(DAY_CLOCK);
  const destroyRef = inject(DestroyRef);
  const day = signal(startOfDay(clock.now()));

  afterNextRender(() => {
    let callOff = (): void => undefined;
    const wait = (): void => {
      const now = clock.now();
      // Never at once, whatever the clock says: a clock that stands still must not spin this.
      callOff = clock.after(Math.max(MINUTE, startOfNextDay(now) - now), () => {
        day.set(startOfDay(clock.now()));
        wait();
      });
    };
    wait();
    destroyRef.onDestroy(() => callOff());
  });

  return day.asReadonly();
}
