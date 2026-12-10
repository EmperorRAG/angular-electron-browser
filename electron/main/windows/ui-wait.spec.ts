import { describe, expect, it } from 'vitest';
import { createUiWait, UI_DRAW_LIMIT_MS } from './ui-wait';

/** Timers that run when they are told to. */
function fakeTimers() {
  let handles = 0;
  const waiting = new Map<number, { readonly ms: number; readonly run: () => void }>();
  return {
    timers: {
      setTimeout: (run: () => void, ms: number): unknown => {
        handles += 1;
        waiting.set(handles, { ms, run });
        return handles;
      },
      clearTimeout: (handle: unknown): void => {
        waiting.delete(handle as number);
      },
    },
    /** The delays of the timers that are waiting. */
    delays: () => [...waiting.values()].map((timer) => timer.ms),
    /** How many timers were ever started. */
    started: () => handles,
    /** Runs every timer that is waiting, as if its time had come. */
    fire(): void {
      for (const [handle, timer] of [...waiting]) {
        waiting.delete(handle);
        timer.run();
      }
    },
  };
}

/** A page area as far as the wait reads it: what is owed, and whether a page is held for it. */
function setup() {
  const clock = fakeTimers();
  const drawn: number[] = [];
  const throttling: boolean[] = [];
  const area = {
    owed: false,
    held: false,
    viewChange: 0,
    setDrawn(change: number): void {
      drawn.push(change);
      if (change === area.viewChange) {
        area.owed = false;
        area.held = false;
      }
    },
  };
  const wait = createUiWait({
    area,
    setThrottling: (allowed) => throttling.push(allowed),
    timers: clock.timers,
  });
  return {
    area,
    wait,
    clock,
    drawn,
    throttling,
    /** The UI's view changes size: a picture is owed, and a page that has given the screen back is held. */
    change(held: boolean): void {
      area.viewChange += 1;
      area.owed = true;
      area.held = held;
      wait.sync();
    },
  };
}

describe('waiting for the window UI to draw', () => {
  it('waits for nothing while nothing is owed', () => {
    const { wait, clock, throttling } = setup();
    wait.sync();
    expect(throttling).toEqual([]);
    expect(clock.delays()).toEqual([]);
  });

  it('keeps the UI drawing for as long as it owes a picture, and no longer', () => {
    const { area, wait, change, throttling } = setup();
    change(false);
    expect(throttling).toEqual([false]);
    wait.sync();
    wait.sync();
    expect(throttling).toEqual([false]);

    area.setDrawn(area.viewChange);
    wait.sync();
    expect(throttling).toEqual([false, true]);
    wait.sync();
    expect(throttling).toEqual([false, true]);
  });

  it('gives a notice that is coming all the time it takes', () => {
    const { change, clock, drawn } = setup();
    change(false);
    expect(clock.delays()).toEqual([]);
    clock.fire();
    expect(drawn).toEqual([]);
  });

  it('takes the picture as drawn when a page has been held for it long enough', () => {
    const { change, clock, drawn, throttling } = setup();
    change(true);
    expect(clock.delays()).toEqual([UI_DRAW_LIMIT_MS]);
    expect(drawn).toEqual([]);

    clock.fire();
    expect(drawn).toEqual([1]);
    // And the UI is no longer kept drawing for it.
    expect(throttling).toEqual([false, true]);
    expect(clock.delays()).toEqual([]);
  });

  it('counts the time from when the page gave the screen back, whatever happens meanwhile', () => {
    const { wait, change, clock } = setup();
    change(true);
    wait.sync();
    wait.sync();
    expect(clock.delays()).toEqual([UI_DRAW_LIMIT_MS]);
    // The one timer, and not a new one at each look: that would move the end of the wait.
    expect(clock.started()).toBe(1);
  });

  it('starts the time when a page is held for a picture that was owed before', () => {
    const { area, wait, change, clock, drawn } = setup();
    // The notice went at a press: the UI owes the window's parts, behind the page that still has the screen.
    change(false);
    expect(clock.delays()).toEqual([]);
    // Then the page gives the screen back before the UI has drawn them.
    area.held = true;
    wait.sync();
    expect(clock.delays()).toEqual([UI_DRAW_LIMIT_MS]);
    clock.fire();
    expect(drawn).toEqual([1]);
  });

  it('stops counting when the UI has drawn in time', () => {
    const { area, wait, change, clock, drawn } = setup();
    change(true);
    area.setDrawn(area.viewChange);
    wait.sync();
    expect(clock.delays()).toEqual([]);
    clock.fire();
    expect(drawn).toEqual([1]);
  });

  it('counts anew for a new change of the view', () => {
    const { change, clock, drawn } = setup();
    change(true);
    change(true);
    expect(clock.delays()).toEqual([UI_DRAW_LIMIT_MS]);
    clock.fire();
    // Only the last change is taken as drawn: the one before it is nobody's any more.
    expect(drawn).toEqual([2]);
  });

  it('stops counting when the page takes the screen again', () => {
    const { area, wait, change, clock, drawn } = setup();
    change(true);
    area.held = false;
    wait.sync();
    expect(clock.delays()).toEqual([]);
    clock.fire();
    expect(drawn).toEqual([]);
  });

  it('waits for nothing once the window is gone', () => {
    const { wait, change, clock, drawn } = setup();
    change(true);
    wait.stop();
    expect(clock.delays()).toEqual([]);
    clock.fire();
    expect(drawn).toEqual([]);
  });
});

describe('keeping the window UI drawing for a picture', () => {
  it('stops the throttling while kept, and allows it again when the last hold is let go', () => {
    const { wait, throttling } = setup();
    const first = wait.keepDrawing();
    const second = wait.keepDrawing();
    expect(throttling).toEqual([false]);
    first();
    first();
    expect(throttling).toEqual([false]);
    second();
    expect(throttling).toEqual([false, true]);
  });

  it('leaves the throttling off while a picture is still owed after the hold is let go', () => {
    const { wait, throttling, change, area } = setup();
    const release = wait.keepDrawing();
    change(false);
    release();
    expect(throttling).toEqual([false]);
    area.setDrawn(area.viewChange);
    wait.sync();
    expect(throttling).toEqual([false, true]);
  });
});
