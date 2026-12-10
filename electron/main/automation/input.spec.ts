import { describe, expect, it } from 'vitest';
import type { ViewInput } from './doors';
import { createHeld, inside, pointerInputs, sendAll, wheelInputs } from './input';

const LEFT = { button: 'left', clicks: 1, modifiers: [] } as const;

describe('pointerInputs', () => {
  it('a click moves there, then goes down and up', () => {
    expect(pointerInputs('click', { x: 10, y: 20.5 }, LEFT)).toEqual([
      { kind: 'move', x: 10, y: 20.5, held: [], modifiers: [] },
      { kind: 'down', x: 10, y: 20.5, button: 'left', clicks: 1, modifiers: [] },
      { kind: 'up', x: 10, y: 20.5, button: 'left', clicks: 1, modifiers: [] },
    ]);
  });

  it('a double and a triple click count up', () => {
    const double = pointerInputs('click', { x: 1, y: 2 }, { ...LEFT, clicks: 2 });
    expect(double.map((e) => [e.kind, 'clicks' in e ? e.clicks : null])).toEqual([
      ['move', null],
      ['down', 1],
      ['up', 1],
      ['down', 2],
      ['up', 2],
    ]);
    const triple = pointerInputs(
      'click',
      { x: 1, y: 2 },
      { ...LEFT, clicks: 3, modifiers: ['shift'] },
    );
    expect(triple.map((e) => [e.kind, 'clicks' in e ? e.clicks : null])).toEqual([
      ['move', null],
      ['down', 1],
      ['up', 1],
      ['down', 2],
      ['up', 2],
      ['down', 3],
      ['up', 3],
    ]);
    expect(triple.every((e) => 'modifiers' in e && e.modifiers.join() === 'shift')).toBe(true);
  });

  it('a right-click is a click with the right button', () => {
    expect(pointerInputs('click', { x: 5, y: 6 }, { ...LEFT, button: 'right' })).toEqual([
      { kind: 'move', x: 5, y: 6, held: [], modifiers: [] },
      { kind: 'down', x: 5, y: 6, button: 'right', clicks: 1, modifiers: [] },
      { kind: 'up', x: 5, y: 6, button: 'right', clicks: 1, modifiers: [] },
    ]);
  });

  // On Linux the middle button's release in an editable field pastes the PRIMARY selection, which holds what the
  // person last selected in any program: refused on every system, before any event is made.
  it.each(['click', 'drag', 'move'] as const)('refuses the middle button for a %s', (action) => {
    expect(() =>
      pointerInputs(
        action,
        { x: 5, y: 6 },
        { ...LEFT, button: 'middle', ...(action === 'drag' ? { from: { x: 0, y: 0 } } : {}) },
      ),
    ).toThrow(RangeError);
  });

  it('a hover is one move', () => {
    expect(pointerInputs('move', { x: 3, y: 4 }, { ...LEFT, modifiers: ['alt'] })).toEqual([
      { kind: 'move', x: 3, y: 4, held: [], modifiers: ['alt'] },
    ]);
  });

  it.each([1, 10, 50])('a drag of %i steps holds the button on every move', (steps) => {
    const events = pointerInputs(
      'drag',
      { x: 100, y: 50 },
      { ...LEFT, from: { x: 0, y: 0 }, steps },
    );
    expect(events[0]).toEqual({ kind: 'move', x: 0, y: 0, held: [], modifiers: [] });
    expect(events[1]).toEqual({
      kind: 'down',
      x: 0,
      y: 0,
      button: 'left',
      clicks: 1,
      modifiers: [],
    });
    const moves = events.slice(2, -1);
    expect(moves).toHaveLength(steps);
    for (const [i, move] of moves.entries()) {
      expect(move).toMatchObject({ kind: 'move', held: ['left'] });
      if (move.kind === 'move') {
        expect(move.x).toBeCloseTo((100 * (i + 1)) / steps);
        expect(move.y).toBeCloseTo((50 * (i + 1)) / steps);
      }
    }
    expect(moves.at(-1)).toMatchObject({ x: 100, y: 50 });
    expect(events.at(-1)).toEqual({
      kind: 'up',
      x: 100,
      y: 50,
      button: 'left',
      clicks: 1,
      modifiers: [],
    });
  });

  it('a drag takes ten steps when none is named', () => {
    const events = pointerInputs('drag', { x: 10, y: 0 }, { ...LEFT, from: { x: 0, y: 0 } });
    expect(events.filter((e) => e.kind === 'move')).toHaveLength(11);
  });

  it('refuses a drag without its start, and steps out of range', () => {
    expect(() => pointerInputs('drag', { x: 1, y: 1 }, LEFT)).toThrow();
    for (const steps of [0, 51, 2.5, Number.NaN]) {
      expect(() =>
        pointerInputs('drag', { x: 1, y: 1 }, { ...LEFT, from: { x: 0, y: 0 }, steps }),
      ).toThrow();
    }
  });

  it('refuses a coordinate that is not finite', () => {
    expect(() => pointerInputs('click', { x: Number.NaN, y: 1 }, LEFT)).toThrow();
    expect(() => pointerInputs('move', { x: 1, y: Number.POSITIVE_INFINITY }, LEFT)).toThrow();
    expect(() =>
      pointerInputs('drag', { x: 1, y: 1 }, { ...LEFT, from: { x: Number.NaN, y: 0 } }),
    ).toThrow();
  });
});

describe('wheelInputs', () => {
  it('one wheel at the point, its deltas as a page reports them', () => {
    expect(wheelInputs({ x: 10, y: 10 }, 0, 120, [])).toEqual([
      { kind: 'wheel', x: 10, y: 10, dx: 0, dy: 120, modifiers: [] },
    ]);
  });

  it('clamps the deltas', () => {
    expect(wheelInputs({ x: 0, y: 0 }, -1e9, 1e9, ['control'])).toEqual([
      { kind: 'wheel', x: 0, y: 0, dx: -16_384, dy: 16_384, modifiers: ['control'] },
    ]);
  });

  it('refuses what is not finite', () => {
    expect(() => wheelInputs({ x: 0, y: 0 }, Number.NaN, 0, [])).toThrow();
    expect(() => wheelInputs({ x: Number.NaN, y: 0 }, 0, 0, [])).toThrow();
  });
});

describe('inside', () => {
  const size = { width: 100, height: 50 };
  it('holds 0 and refuses the width and the height', () => {
    expect(inside({ x: 0, y: 0 }, size)).toBe(true);
    expect(inside({ x: 99.9, y: 49.9 }, size)).toBe(true);
    expect(inside({ x: 100, y: 10 }, size)).toBe(false);
    expect(inside({ x: 10, y: 50 }, size)).toBe(false);
    expect(inside({ x: -0.1, y: 10 }, size)).toBe(false);
    expect(inside({ x: 10, y: -1 }, size)).toBe(false);
  });

  it('refuses NaN and infinities', () => {
    expect(inside({ x: Number.NaN, y: 1 }, size)).toBe(false);
    expect(inside({ x: 1, y: Number.NaN }, size)).toBe(false);
    expect(inside({ x: 1, y: 1 }, { width: Number.POSITIVE_INFINITY, height: 5 })).toBe(false);
  });
});

describe('Held', () => {
  it('releases a held button where the pointer last was, and a held key', () => {
    const held = createHeld();
    held.note({ kind: 'move', x: 1, y: 1, held: [], modifiers: [] });
    held.note({ kind: 'down', x: 2, y: 3, button: 'right', clicks: 1, modifiers: [] });
    held.note({ kind: 'move', x: 7, y: 8, held: ['right'], modifiers: [] });
    held.note({ kind: 'keyDown', keyCode: 'A', modifiers: ['shift'] });
    expect(held.release()).toEqual([
      { kind: 'up', x: 7, y: 8, button: 'right', clicks: 1, modifiers: [] },
      { kind: 'keyUp', keyCode: 'A', modifiers: [] },
    ]);
    expect(held.release()).toEqual([]);
  });

  it('never holds a middle button, so never releases one', () => {
    const held = createHeld();
    held.note({ kind: 'down', x: 2, y: 3, button: 'middle', clicks: 1, modifiers: [] });
    expect(held.release()).toEqual([]);
  });

  it('forgets what was let go', () => {
    const held = createHeld();
    for (const event of pointerInputs('click', { x: 1, y: 1 }, LEFT)) {
      held.note(event);
    }
    held.note({ kind: 'keyDown', keyCode: 'Enter', modifiers: [] });
    held.note({ kind: 'char', keyCode: '\r', modifiers: [] });
    held.note({ kind: 'keyUp', keyCode: 'Enter', modifiers: [] });
    held.note({ kind: 'edit', command: 'selectAll' });
    expect(held.release()).toEqual([]);
  });
});

describe('sendAll', () => {
  const drag = pointerInputs('drag', { x: 10, y: 10 }, { ...LEFT, from: { x: 0, y: 0 }, steps: 4 });

  it('sends everything in order', () => {
    const sent: ViewInput[] = [];
    const held = createHeld();
    expect(sendAll((e) => (sent.push(e), true), drag, held, new AbortController().signal)).toBe(
      'sent',
    );
    expect(sent).toEqual(drag);
    expect(held.release()).toEqual([]);
  });

  it('stops at a false, then lets go of what it held', () => {
    const sent: ViewInput[] = [];
    const held = createHeld();
    let calls = 0;
    const input = (event: ViewInput): boolean => {
      calls++;
      sent.push(event);
      return calls <= 3; // the move, the down and one move go; the next is refused
    };
    expect(sendAll(input, drag, held, new AbortController().signal)).toBe('gone');
    expect(sent.slice(0, 4)).toEqual(drag.slice(0, 4));
    expect(sent.slice(4)).toEqual([
      { kind: 'up', x: 2.5, y: 2.5, button: 'left', clicks: 1, modifiers: [] },
    ]);
    expect(held.release()).toEqual([]);
  });

  it('stops when the signal is aborted, then lets go of what it held', () => {
    const sent: ViewInput[] = [];
    const held = createHeld();
    const controller = new AbortController();
    const input = (event: ViewInput): boolean => {
      sent.push(event);
      if (event.kind === 'down') {
        controller.abort();
      }
      return true;
    };
    expect(sendAll(input, drag, held, controller.signal)).toBe('aborted');
    expect(sent).toEqual([
      drag[0],
      drag[1],
      { kind: 'up', x: 0, y: 0, button: 'left', clicks: 1, modifiers: [] },
    ]);
    expect(held.release()).toEqual([]);
  });

  it('sends nothing when the signal is already aborted', () => {
    const sent: ViewInput[] = [];
    const controller = new AbortController();
    controller.abort();
    expect(sendAll((e) => (sent.push(e), true), drag, createHeld(), controller.signal)).toBe(
      'aborted',
    );
    expect(sent).toEqual([]);
  });

  it.each<[string, ViewInput]>([
    ['a middle press', { kind: 'down', x: 1, y: 1, button: 'middle', clicks: 1, modifiers: [] }],
    ['a middle release', { kind: 'up', x: 1, y: 1, button: 'middle', clicks: 1, modifiers: [] }],
    [
      'a move holding the middle button',
      { kind: 'move', x: 1, y: 1, held: ['middle'], modifiers: [] },
    ],
    ['Control and C', { kind: 'keyDown', keyCode: 'C', modifiers: ['control'] }],
    ['Meta and v', { kind: 'keyUp', keyCode: 'v', modifiers: ['meta'] }],
    ['Control, Shift and X', { kind: 'keyDown', keyCode: 'X', modifiers: ['shift', 'control'] }],
    ['Shift and Insert', { kind: 'keyDown', keyCode: 'Insert', modifiers: ['shift'] }],
    ['Control and Insert', { kind: 'keyDown', keyCode: 'Insert', modifiers: ['control'] }],
    ['Shift and Delete', { kind: 'keyDown', keyCode: 'Delete', modifiers: ['shift'] }],
    ['a char of c with Control', { kind: 'char', keyCode: 'c', modifiers: ['control'] }],
  ])('refuses %s among other events, before anything is sent', (_, event) => {
    const sent: ViewInput[] = [];
    const held = createHeld();
    const events: ViewInput[] = [{ kind: 'keyDown', keyCode: 'A', modifiers: [] }, event];
    expect(() =>
      sendAll((e) => (sent.push(e), true), events, held, new AbortController().signal),
    ).toThrow(RangeError);
    expect(sent).toEqual([]);
    expect(held.release()).toEqual([]);
  });

  it('sends a C, an X, a V, Insert and Delete that copy, cut and paste nothing', () => {
    const sent: ViewInput[] = [];
    const events: ViewInput[] = [
      { kind: 'keyDown', keyCode: 'C', modifiers: ['shift'] },
      { kind: 'char', keyCode: 'v', modifiers: [] },
      { kind: 'keyDown', keyCode: 'X', modifiers: ['alt'] },
      { kind: 'keyDown', keyCode: 'Insert', modifiers: [] },
      { kind: 'keyDown', keyCode: 'Delete', modifiers: ['control'] },
    ];
    expect(
      sendAll((e) => (sent.push(e), true), events, createHeld(), new AbortController().signal),
    ).toBe('sent');
    expect(sent).toEqual(events);
  });

  it('lets go of a held key too', () => {
    const sent: ViewInput[] = [];
    const held = createHeld();
    const keys: ViewInput[] = [
      { kind: 'keyDown', keyCode: 'B', modifiers: [] },
      { kind: 'keyUp', keyCode: 'B', modifiers: [] },
    ];
    expect(
      sendAll((e) => (sent.push(e), e.kind !== 'keyUp'), keys, held, new AbortController().signal),
    ).toBe('gone');
    // The key up was refused, so it is sent once more as the release (best effort).
    expect(sent).toEqual([keys[0], keys[1], { kind: 'keyUp', keyCode: 'B', modifiers: [] }]);
    expect(held.release()).toEqual([]);
  });
});
