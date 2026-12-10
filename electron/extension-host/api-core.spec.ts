import { describe, expect, it } from 'vitest';
import { isCommandEvent, isViewRequest } from './api-core';

const VIEW = {
  lines: [
    { text: 'Connected', tone: 'normal' },
    { text: 'Two tabs', tone: 'muted' },
    { text: 'Slow', tone: 'warning' },
  ],
  buttons: [{ command: 'open-panel' }, { command: 'stop' }],
  badge: '3',
};

const lines = (count: number): unknown[] =>
  Array.from({ length: count }, (_, index) => ({ text: `Line ${index}`, tone: 'normal' }));
const buttons = (count: number): unknown[] =>
  Array.from({ length: count }, (_, index) => ({ command: `c${index}` }));

describe('isViewRequest', () => {
  it('takes a valid view, an empty one too', () => {
    expect(isViewRequest(VIEW)).toBe(true);
    expect(isViewRequest({ lines: [], buttons: [], badge: null })).toBe(true);
  });

  it('takes every limit exactly', () => {
    expect(
      isViewRequest({
        lines: [...lines(11), { text: 'x'.repeat(200), tone: 'normal' }],
        buttons: buttons(6),
        badge: '99+!',
      }),
    ).toBe(true);
  });

  it.each<[string, unknown]>([
    ['an extra key', { ...VIEW, title: 'x' }],
    ['no badge', { lines: VIEW.lines, buttons: VIEW.buttons }],
    ['an array', [VIEW]],
    ['null', null],
    ['13 lines', { ...VIEW, lines: lines(13) }],
    ['a line of 201', { ...VIEW, lines: [{ text: 'x'.repeat(201), tone: 'normal' }] }],
    ['an empty line', { ...VIEW, lines: [{ text: '', tone: 'normal' }] }],
    ['a bare string for a line', { ...VIEW, lines: ['Connected'] }],
    ['a line without a tone', { ...VIEW, lines: [{ text: 'a' }] }],
    ['a line with an extra key', { ...VIEW, lines: [{ text: 'a', tone: 'normal', x: 1 }] }],
    ['an unknown tone', { ...VIEW, lines: [{ text: 'a', tone: 'loud' }] }],
    ['a line with a control character', { ...VIEW, lines: [{ text: 'a\u0007', tone: 'normal' }] }],
    ['a line with a new line', { ...VIEW, lines: [{ text: 'a\nb', tone: 'normal' }] }],
    ['a line with a format character', { ...VIEW, lines: [{ text: 'a‮b', tone: 'normal' }] }],
    ['a line with a zero-width joiner', { ...VIEW, lines: [{ text: 'a‍b', tone: 'normal' }] }],
    ['a line with a line separator', { ...VIEW, lines: [{ text: 'a b', tone: 'normal' }] }],
    ['a line with a paragraph separator', { ...VIEW, lines: [{ text: 'a b', tone: 'normal' }] }],
    ['7 buttons', { ...VIEW, buttons: buttons(7) }],
    ['a duplicated button', { ...VIEW, buttons: [{ command: 'a' }, { command: 'a' }] }],
    ['a button off the pattern', { ...VIEW, buttons: [{ command: 'Open' }] }],
    ['a button with a label', { ...VIEW, buttons: [{ command: 'a', label: 'Delete all' }] }],
    ['a button as a string', { ...VIEW, buttons: ['a'] }],
    ['a badge of 5', { ...VIEW, badge: '12345' }],
    ['an empty badge', { ...VIEW, badge: '' }],
    ['a badge with a space', { ...VIEW, badge: '1 2' }],
    ['a badge with a letter outside ASCII', { ...VIEW, badge: 'é' }],
    ['a badge as a number', { ...VIEW, badge: 3 }],
    ['lines not an array', { ...VIEW, lines: { 0: { text: 'a', tone: 'normal' } } }],
  ])('refuses %s', (_, value) => {
    expect(isViewRequest(value)).toBe(false);
  });

  it('never runs a getter', () => {
    let ran = false;
    const view = {
      lines: [],
      buttons: [],
      get badge(): null {
        ran = true;
        return null;
      },
    };
    expect(isViewRequest(view)).toBe(false);
    expect(ran).toBe(false);
  });
});

describe('isCommandEvent', () => {
  it('takes a command id at its limits', () => {
    expect(isCommandEvent({ id: 'a' })).toBe(true);
    expect(isCommandEvent({ id: 'a'.repeat(32) })).toBe(true);
  });

  it.each<[string, unknown]>([
    ['an id of 33', { id: 'a'.repeat(33) }],
    ['an empty id', { id: '' }],
    ['an id off the pattern', { id: 'Open' }],
    ['an id starting with a digit', { id: '1a' }],
    ['an extra key', { id: 'a', more: 1 }],
    ['no id', {}],
    ['a string', 'a'],
  ])('refuses %s', (_, value) => {
    expect(isCommandEvent(value)).toBe(false);
  });
});
