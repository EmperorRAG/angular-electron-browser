import { Component, type Signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { handClock } from '../../testing/hand-clock';
import { DAY_CLOCK, startOfDay, startOfNextDay, today } from './today';

/** A moment in local time, so the spec means the same days in every time zone. */
function at(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): number {
  return new Date(year, month - 1, day, hour, minute, second).getTime();
}

@Component({ template: '' })
class ListsByDay {
  readonly today: Signal<number> = today();
}

async function render(start: number) {
  const time = handClock(start);
  TestBed.configureTestingModule({ providers: [{ provide: DAY_CLOCK, useValue: time.clock }] });
  const fixture = TestBed.createComponent(ListsByDay);
  await fixture.whenStable();
  return { time, fixture, day: fixture.componentInstance.today };
}

describe('the days of a page that lists by day', () => {
  it('finds where a day starts and where the next one does', () => {
    expect(startOfDay(at(2026, 12, 7, 23, 59))).toBe(at(2026, 12, 7));
    expect(startOfDay(at(2026, 12, 7))).toBe(at(2026, 12, 7));
    expect(startOfNextDay(at(2026, 12, 7))).toBe(at(2026, 12, 8));
    expect(startOfNextDay(at(2026, 12, 7, 23, 59))).toBe(at(2026, 12, 8));
    expect(startOfNextDay(at(2026, 12, 31, 18))).toBe(at(2027, 1, 1));
  });

  it('finds the next day where the clocks change, whichever way they go', () => {
    // Late March and late October: wherever the specs run, a day that is 23 or 25 hours long is among them.
    for (const month of [3, 10, 11]) {
      for (let day = 1; day <= 30; day++) {
        expect(startOfNextDay(at(2026, month, day, 12))).toBe(at(2026, month, day + 1));
        expect(startOfNextDay(at(2026, month, day))).toBe(at(2026, month, day + 1));
      }
    }
  });

  describe('today', () => {
    it('is the day the clock says, from its first millisecond', async () => {
      const { day } = await render(at(2026, 12, 7, 14, 30));

      expect(day()).toBe(at(2026, 12, 7));
    });

    it('waits until midnight, and is the next day then', async () => {
      const { time, day } = await render(at(2026, 12, 7, 14, 30));
      expect(time.waits).toEqual([9.5 * 3_600_000]);

      time.passTo(at(2026, 12, 8));

      expect(day()).toBe(at(2026, 12, 8));
      // And waits for the midnight after that, a day away.
      expect(time.waits).toEqual([9.5 * 3_600_000, 24 * 3_600_000]);
    });

    it('never asks to be woken at once, whatever the clock says', async () => {
      // A tenth of a second before midnight.
      const { time } = await render(at(2026, 12, 8) - 100);

      expect(time.waits).toEqual([60_000]);
    });

    it('stays the same day when it is woken early', async () => {
      const { time, day } = await render(at(2026, 12, 7, 23, 59, 30));

      // A timer may fire a moment before its time.
      time.passTo(at(2026, 12, 7, 23, 59, 59));

      expect(day()).toBe(at(2026, 12, 7));
      expect(time.isWaiting()).toBe(true);
    });

    it('stops waiting when the page that asked has gone', async () => {
      const { time, fixture } = await render(at(2026, 12, 7, 14, 30));
      expect(time.isWaiting()).toBe(true);

      fixture.destroy();

      expect(time.isWaiting()).toBe(false);
    });
  });
});
