import { InjectionToken } from '@angular/core';

/**
 * The Downloads page's clock: the time "Today" and "Yesterday" are worked out from, and the wait until they need
 * working out again. A spec provides its own, so the headings it expects do not depend on the day it runs, and
 * midnight comes when the spec says.
 */
export interface DownloadsClock {
  /** The time now, in milliseconds since the epoch. */
  readonly now: () => number;
  /** Calls `then` once, `ms` milliseconds from now. Returns a function that calls it off. */
  readonly after: (ms: number, then: () => void) => () => void;
}

export const DOWNLOADS_CLOCK = new InjectionToken<DownloadsClock>('DOWNLOADS_CLOCK', {
  factory: () => ({
    now: () => Date.now(),
    after: (ms, then) => {
      const timer = setTimeout(then, ms);
      return () => clearTimeout(timer);
    },
  }),
});
