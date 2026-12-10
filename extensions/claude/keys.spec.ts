import { describe, expect, it } from 'vitest';
import { chordsOf, CLIPBOARD_REFUSED, modifiersOf } from './keys';

function chords(text: string): readonly string[] {
  const read = chordsOf(text);
  if ('refused' in read) {
    throw new Error(`refused: ${read.refused}`);
  }
  return read.chords;
}

describe('chordsOf', () => {
  it('reads every key name of the list', () => {
    const table: [string, string][] = [
      ['Return', 'Enter'],
      ['Enter', 'Enter'],
      ['KP_Enter', 'Enter'],
      ['Tab', 'Tab'],
      ['Escape', 'Escape'],
      ['Esc', 'Escape'],
      ['BackSpace', 'Backspace'],
      ['Backspace', 'Backspace'],
      ['Delete', 'Delete'],
      ['Del', 'Delete'],
      ['Insert', 'Insert'],
      ['space', 'Space'],
      ['Up', 'ArrowUp'],
      ['Down', 'ArrowDown'],
      ['Left', 'ArrowLeft'],
      ['Right', 'ArrowRight'],
      ['ArrowUp', 'ArrowUp'],
      ['ArrowDown', 'ArrowDown'],
      ['ArrowLeft', 'ArrowLeft'],
      ['ArrowRight', 'ArrowRight'],
      ['Home', 'Home'],
      ['End', 'End'],
      ['Page_Up', 'PageUp'],
      ['Prior', 'PageUp'],
      ['PageUp', 'PageUp'],
      ['Page_Down', 'PageDown'],
      ['Next', 'PageDown'],
      ['PageDown', 'PageDown'],
      ['F1', 'F1'],
      ['f5', 'F5'],
      ['F12', 'F12'],
      ['F24', 'F24'],
      ['minus', '-'],
      ['plus', '+'],
      ['equal', '='],
      ['comma', ','],
      ['period', '.'],
      ['slash', '/'],
      ['backslash', '\\'],
      ['semicolon', ';'],
      ['apostrophe', "'"],
      ['grave', '`'],
      ['bracketleft', '['],
      ['bracketright', ']'],
      ['a', 'a'],
      ['A', 'A'],
      ['7', '7'],
      ['é', 'é'],
    ];
    for (const [written, key] of table) {
      expect(chords(written), written).toEqual([key]);
    }
  });

  it('reads modifiers in any case and order, and writes them in one order', () => {
    expect(chords('ctrl+a')).toEqual(['Ctrl+A']);
    expect(chords('CONTROL+a')).toEqual(['Ctrl+A']);
    expect(chords('shift+ctrl+t')).toEqual(['Ctrl+Shift+T']);
    expect(chords('Alt+Left')).toEqual(['Alt+ArrowLeft']);
    expect(chords('option+f')).toEqual(['Alt+F']);
    for (const meta of ['cmd', 'Command', 'META', 'super', 'win', 'Windows']) {
      expect(chords(`${meta}+l`), meta).toEqual(['Meta+L']);
    }
    expect(chords('meta+shift+alt+ctrl+z')).toEqual(['Ctrl+Alt+Shift+Meta+Z']);
    expect(chords('ctrl+ctrl+a')).toEqual(['Ctrl+A']);
    expect(chords('ctrl++')).toEqual(['Ctrl++']);
    expect(chords('ctrl+plus')).toEqual(['Ctrl++']);
    expect(chords('shift+Tab')).toEqual(['Shift+Tab']);
  });

  it('reads a sequence separated by spaces', () => {
    expect(chords('ctrl+a Delete  Return')).toEqual(['Ctrl+A', 'Delete', 'Enter']);
  });

  it('refuses 51 chords and a chord of 41 characters', () => {
    expect(chords(Array(50).fill('a').join(' '))).toHaveLength(50);
    const many = chordsOf(Array(51).fill('a').join(' '));
    expect(many).toMatchObject({ code: 'arguments' });
    const long = `ctrl+${'shift+'.repeat(5)}abcdefghi`;
    expect(long.length).toBeGreaterThan(40);
    expect(chordsOf(long)).toMatchObject({ code: 'arguments' });
    const forty = `ctrl+shift+alt+cmd+ctrl+shift+alt+cmd+F1`;
    expect(forty.length).toBe(40);
    expect(chords(forty)).toEqual(['Ctrl+Alt+Shift+Meta+F1']);
    expect(chordsOf(`${forty}0`)).toMatchObject({ code: 'arguments' });
  });

  it('refuses unknown names, naming the chord', () => {
    for (const text of ['hyper+a', 'F25', 'Enterr', 'ctrl+', 'ab', 'ctrl+shift', '', ' ']) {
      const read = chordsOf(text);
      expect(read, text).toMatchObject({ code: 'arguments' });
    }
    expect(chordsOf('ctrl+Bogus')).toMatchObject({
      refused: expect.stringContaining('ctrl+Bogus'),
    });
  });

  it('refuses every clipboard chord, the whole call', () => {
    for (const text of [
      'ctrl+c',
      'cmd+v',
      'Meta+X',
      'shift+Insert',
      'ctrl+Insert',
      'shift+Delete',
      'ctrl+shift+v',
      'Return ctrl+v',
      'super+c',
    ]) {
      expect(chordsOf(text), text).toEqual({ refused: CLIPBOARD_REFUSED, code: 'not-allowed' });
    }
    expect(chords('alt+c')).toEqual(['Alt+C']);
    expect(chords('Insert Delete c v x')).toEqual(['Insert', 'Delete', 'c', 'v', 'x']);
  });
});

describe('modifiersOf', () => {
  it('maps the same names to A.7 modifiers', () => {
    expect(modifiersOf('ctrl')).toEqual(['control']);
    expect(modifiersOf('shift+CMD')).toEqual(['shift', 'meta']);
    expect(modifiersOf('option+control+win')).toEqual(['control', 'alt', 'meta']);
    expect(modifiersOf('hyper')).toBeNull();
    expect(modifiersOf('ctrl+')).toBeNull();
  });
});
