/**
 * Pointer and wheel input as a view's events, and what is held down, so that Stop and a time limit let go of it.
 * Pure: events go out through a door's `input`. Nothing here focuses anything or waits on a timer.
 *
 * The middle button is never pressed, on any system: on Linux its release in an editable field pastes the PRIMARY
 * selection, which holds whatever the person last selected in any program, and an agent never pastes. Refused
 * everywhere, as the clipboard's chords are, so that no platform lets one through.
 */
import { AUTOMATION_LIMITS } from '../../extension-host/api-automation';
import type { Button, Modifier, ViewInput } from './doors';

export type Point = { readonly x: number; readonly y: number };
export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Held {
  /** Notes what an event holds down or lets go (buttons by `down`/`up`, keys by `keyDown`/`keyUp`). */
  note(event: ViewInput): void;
  /** The events that let go of everything still held, as Stop sends them; afterwards nothing is held. */
  release(): readonly ViewInput[];
}

/** A drag's moves when the caller names none. */
const DRAG_STEPS = 10;

/**
 * Whether an event copies, cuts or pastes on some system: any press, release or hold of the middle button (Linux
 * pastes the PRIMARY selection with it), and a key event of C, X or V with Control or Meta, of Insert with Shift or
 * Control, or of Delete with Shift (`isClipboardChord`'s rule, read off the event).
 */
function pastes(event: ViewInput): boolean {
  switch (event.kind) {
    case 'down':
    case 'up':
      return event.button === 'middle';
    case 'move':
      return event.held.includes('middle');
    case 'keyDown':
    case 'keyUp':
    case 'char': {
      const key = event.keyCode.toUpperCase();
      const has = (modifier: Modifier): boolean => event.modifiers.includes(modifier);
      return (
        ((key === 'C' || key === 'X' || key === 'V') && (has('control') || has('meta'))) ||
        (key === 'INSERT' && (has('shift') || has('control'))) ||
        (key === 'DELETE' && has('shift'))
      );
    }
    case 'wheel':
    case 'edit':
      return false;
  }
}

/** `0 <= x < width`, `0 <= y < height`, finite. */
export function inside(point: Point, size: Size): boolean {
  return (
    Number.isFinite(point.x) &&
    Number.isFinite(point.y) &&
    Number.isFinite(size.width) &&
    Number.isFinite(size.height) &&
    point.x >= 0 &&
    point.y >= 0 &&
    point.x < size.width &&
    point.y < size.height
  );
}

function finitePoint(point: Point, what: string): void {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new RangeError(`The ${what} point is not finite.`);
  }
}

/**
 * The events of a press: `move` hovers; `click` moves there, then goes down and up `clicks` times with a rising
 * count (a right-click is a click with the right button); `drag` moves to `from`, goes down there, moves `steps`
 * times evenly to `at` with the button held, and comes up at `at`. Throws on a coordinate that is not finite, a
 * drag without `from`, steps that are not a whole number from 1 to `AUTOMATION_LIMITS.dragSteps`, and the middle
 * button (above).
 */
export function pointerInputs(
  action: 'move' | 'click' | 'drag',
  at: Point,
  options: {
    readonly from?: Point;
    readonly button: Button;
    readonly clicks: 1 | 2 | 3;
    readonly modifiers: readonly Modifier[];
    readonly steps?: number;
  },
): readonly ViewInput[] {
  finitePoint(at, 'target');
  const { button, modifiers } = options;
  if (button !== 'left' && button !== 'right') {
    throw new RangeError('Only the left and the right button are pressed.');
  }
  if (options.clicks !== 1 && options.clicks !== 2 && options.clicks !== 3) {
    throw new RangeError('A click is single, double or triple.');
  }
  const move = (point: Point, held: readonly Button[]): ViewInput => ({
    kind: 'move',
    x: point.x,
    y: point.y,
    held: [...held],
    modifiers: [...modifiers],
  });
  const press = (kind: 'down' | 'up', point: Point, clicks: 1 | 2 | 3): ViewInput => ({
    kind,
    x: point.x,
    y: point.y,
    button,
    clicks,
    modifiers: [...modifiers],
  });
  if (action === 'move') {
    return [move(at, [])];
  }
  if (action === 'click') {
    const events: ViewInput[] = [move(at, [])];
    for (const clicks of ([1, 2, 3] as const).slice(0, options.clicks)) {
      events.push(press('down', at, clicks), press('up', at, clicks));
    }
    return events;
  }
  const from = options.from;
  if (from === undefined) {
    throw new RangeError('A drag needs the point it starts from.');
  }
  finitePoint(from, 'starting');
  const steps = options.steps ?? DRAG_STEPS;
  if (!Number.isInteger(steps) || steps < 1 || steps > AUTOMATION_LIMITS.dragSteps) {
    throw new RangeError('A drag takes from 1 to 50 steps.');
  }
  const events: ViewInput[] = [move(from, []), press('down', from, 1)];
  for (let step = 1; step <= steps; step++) {
    const point =
      step === steps
        ? at
        : {
            x: from.x + ((at.x - from.x) * step) / steps,
            y: from.y + ((at.y - from.y) * step) / steps,
          };
    events.push(move(point, [button]));
  }
  events.push(press('up', at, 1));
  return events;
}

const clamp = (value: number): number =>
  Math.min(AUTOMATION_LIMITS.coordinate, Math.max(-AUTOMATION_LIMITS.coordinate, value));

/**
 * One wheel event at a point. `dx` and `dy` are as a page's `WheelEvent` reports them (a positive `dy` scrolls
 * down), each clamped to ±`AUTOMATION_LIMITS.coordinate`; the door turns them into Electron's signs. Throws on a
 * number that is not finite.
 */
export function wheelInputs(
  at: Point,
  dx: number,
  dy: number,
  modifiers: readonly Modifier[],
): readonly ViewInput[] {
  finitePoint(at, 'target');
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    throw new RangeError('A wheel delta is not finite.');
  }
  return [
    { kind: 'wheel', x: at.x, y: at.y, dx: clamp(dx), dy: clamp(dy), modifiers: [...modifiers] },
  ];
}

/** What is held down: buttons by the place the pointer was last sent to, keys by their key code. */
export function createHeld(): Held {
  const buttons = new Set<Button>();
  const keys = new Set<string>();
  let at: Point = { x: 0, y: 0 };
  return {
    note(event) {
      switch (event.kind) {
        case 'move':
        case 'wheel':
          at = { x: event.x, y: event.y };
          return;
        case 'down':
          at = { x: event.x, y: event.y };
          // A middle button is never held, so that no release of it is ever sent (above).
          if (event.button !== 'middle') {
            buttons.add(event.button);
          }
          return;
        case 'up':
          at = { x: event.x, y: event.y };
          buttons.delete(event.button);
          return;
        case 'keyDown':
          keys.add(event.keyCode);
          return;
        case 'keyUp':
          keys.delete(event.keyCode);
          return;
        case 'char':
        case 'edit':
          return;
      }
    },
    release() {
      const events: ViewInput[] = [
        ...[...buttons].map((button): ViewInput => ({
          kind: 'up',
          x: at.x,
          y: at.y,
          button,
          clicks: 1,
          modifiers: [],
        })),
        ...[...keys].map((keyCode): ViewInput => ({ kind: 'keyUp', keyCode, modifiers: [] })),
      ];
      buttons.clear();
      keys.clear();
      return events;
    },
  };
}

/**
 * Sends the events in order through `input` (a door's `input`), noting each; stops at the first `false` (`gone`)
 * or when the signal is aborted (`aborted`), and then lets go of what it held, through the same `input` and as
 * best it can. Synchronous: it never waits and never focuses anything. Throws, before it sends anything, when an
 * event copies, cuts or pastes (`pastes`): the functions above never make one, so that is a fault upstream.
 */
export function sendAll(
  input: (event: ViewInput) => boolean,
  events: readonly ViewInput[],
  held: Held,
  signal: AbortSignal,
): 'sent' | 'gone' | 'aborted' {
  if (events.some(pastes)) {
    throw new RangeError('An event that copies, cuts or pastes is never sent.');
  }
  const letGo = (outcome: 'gone' | 'aborted'): 'gone' | 'aborted' => {
    for (const event of held.release()) {
      if (!pastes(event)) {
        input(event);
      }
    }
    return outcome;
  };
  for (const event of events) {
    if (signal.aborted) {
      return letGo('aborted');
    }
    if (!input(event)) {
      return letGo('gone');
    }
    held.note(event);
  }
  return 'sent';
}
