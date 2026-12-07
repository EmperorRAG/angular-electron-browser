import { InjectionToken } from '@angular/core';

/**
 * The time now, in milliseconds since the epoch. Pages ask this instead of the system clock, so that a spec can
 * fix the moment and "Today" means the same day every time it runs.
 */
export const CLOCK = new InjectionToken<() => number>('CLOCK', {
  factory: () => () => Date.now(),
});
