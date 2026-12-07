/** A clock for specs of what works by the day. Only specs import this file. */
import type { DayClock } from '../app/shared/today';

/**
 * A clock a spec moves by hand: the page reads `now`, and what the page waits for runs only when the spec says
 * that the time has come.
 */
export function handClock(start: number) {
  let now = start;
  let waiting: (() => void) | null = null;
  const waits: number[] = [];
  const clock: DayClock = {
    now: () => now,
    after: (ms, then) => {
      waits.push(ms);
      waiting = then;
      return () => {
        if (waiting === then) {
          waiting = null;
        }
      };
    },
  };
  return {
    clock,
    /** How long the page asked to wait each time, oldest first. */
    waits,
    /** Whether something is waiting for its time to come. */
    isWaiting: (): boolean => waiting !== null,
    /** Sets the time and runs what was waiting for it. */
    passTo(time: number): void {
      now = time;
      const run = waiting;
      waiting = null;
      run?.();
    },
  };
}
