/**
 * Pointer and wheel input as a view's events, and what is held down, so that Stop and a time limit let go of it.
 * Pure: events go out through a door's `input`.
 *
 * Lead commit: the signatures, with stand-ins that send nothing. U6 writes it.
 */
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

/** `0 <= x < width`, `0 <= y < height`, finite. Lead commit: never. */
export function inside(point: Point, size: Size): boolean {
  void point;
  void size;
  return false;
}

/** Lead commit: none. */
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
  void action;
  void at;
  void options;
  return [];
}

/** Lead commit: none. */
export function wheelInputs(
  at: Point,
  dx: number,
  dy: number,
  modifiers: readonly Modifier[],
): readonly ViewInput[] {
  void at;
  void dx;
  void dy;
  void modifiers;
  return [];
}

/** Lead commit: holds nothing. */
export function createHeld(): Held {
  return { note: () => undefined, release: () => [] };
}

/**
 * Sends the events in order through `input` (a door's `input`), noting each; stops at the first `false` (`gone`)
 * or when the signal is aborted (`aborted`), and then lets go of what it held. Lead commit: sends nothing.
 */
export function sendAll(
  input: (event: ViewInput) => boolean,
  events: readonly ViewInput[],
  held: Held,
  signal: AbortSignal,
): 'sent' | 'gone' | 'aborted' {
  void input;
  void events;
  void held;
  void signal;
  return 'gone';
}
