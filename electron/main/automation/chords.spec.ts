import { describe, expect, it } from 'vitest';
import type { OrielPlatform } from '@oriel/contract';
import {
  type Chord,
  chordInputs,
  createChordCommands,
  isClipboardChord,
  parseChord,
  readChords,
} from './chords';

const PLATFORMS: readonly OrielPlatform[] = ['mac', 'windows', 'linux'];

function chord(text: string, platform: OrielPlatform = 'linux'): Chord {
  const parsed = parseChord(text, platform);
  if (parsed === null) {
    throw new Error(`"${text}" is no chord`);
  }
  return parsed;
}

describe('parseChord: the names of the grammar', () => {
  it.each([
    ['Enter', 'Enter', 'Enter', 'Enter'],
    ['Return', 'Enter', 'Enter', 'Enter'],
    ['Tab', 'Tab', 'Tab', 'Tab'],
    ['Escape', 'Escape', 'Escape', 'Escape'],
    ['Esc', 'Escape', 'Escape', 'Escape'],
    ['Backspace', 'Backspace', 'Backspace', 'Backspace'],
    ['Delete', 'Delete', 'Delete', 'Delete'],
    ['Insert', 'Insert', 'Insert', 'Insert'],
    ['Space', ' ', 'Space', 'Space'],
    ['ArrowUp', 'ArrowUp', 'ArrowUp', 'Up'],
    ['ArrowDown', 'ArrowDown', 'ArrowDown', 'Down'],
    ['ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'Left'],
    ['ArrowRight', 'ArrowRight', 'ArrowRight', 'Right'],
    ['Up', 'ArrowUp', 'ArrowUp', 'Up'],
    ['Down', 'ArrowDown', 'ArrowDown', 'Down'],
    ['Left', 'ArrowLeft', 'ArrowLeft', 'Left'],
    ['Right', 'ArrowRight', 'ArrowRight', 'Right'],
    ['Home', 'Home', 'Home', 'Home'],
    ['End', 'End', 'End', 'End'],
    ['PageUp', 'PageUp', 'PageUp', 'PageUp'],
    ['PageDown', 'PageDown', 'PageDown', 'PageDown'],
    ['F1', 'F1', 'F1', 'F1'],
    ['F12', 'F12', 'F12', 'F12'],
    ['F24', 'F24', 'F24', 'F24'],
  ])('%s is a key', (text, key, code, keyCode) => {
    expect(parseChord(text, 'linux')).toMatchObject({ key, code, keyCode, modifiers: [] });
  });

  // Electron's `sendInputEvent` adds Shift to the key it sends for `Plus` (`KeyboardCodeFromStr`).
  it('Plus is a key that holds Shift, as Electron sends it', () => {
    expect(parseChord('Plus', 'linux')).toEqual({
      key: '+',
      code: 'Equal',
      keyCode: 'Plus',
      modifiers: ['shift'],
      text: '+',
    });
    expect(parseChord('Shift+Plus', 'linux')).toEqual(parseChord('Plus', 'linux'));
  });

  it('reads key names in any case', () => {
    for (const text of ['enter', 'ENTER', 'eScApE', 'arrowup', 'pagedown', 'f5', 'plus', 'SPACE']) {
      expect(parseChord(text, 'linux')).not.toBeNull();
    }
    expect(parseChord('pageup', 'mac')).toEqual(parseChord('PageUp', 'mac'));
  });

  it('reads one printable ASCII character as a key, a letter in either case as the same key', () => {
    expect(chord('a')).toEqual({ key: 'a', code: 'KeyA', keyCode: 'A', modifiers: [], text: 'a' });
    expect(chord('A')).toEqual(chord('a'));
    expect(chord('7')).toEqual({
      key: '7',
      code: 'Digit7',
      keyCode: '7',
      modifiers: [],
      text: '7',
    });
    expect(chord(',')).toEqual({ key: ',', code: 'Comma', keyCode: ',', modifiers: [], text: ',' });
    expect(chord('!')).toMatchObject({
      key: '!',
      code: 'Digit1',
      keyCode: '!',
      modifiers: ['shift'],
      text: '!',
    });
    expect(chord('~')).toMatchObject({ code: 'Backquote', text: '~' });
    for (let c = 0x21; c <= 0x7e; c++) {
      const text = String.fromCodePoint(c);
      if (text !== '+') {
        expect(parseChord(text, 'linux'), text).not.toBeNull();
      }
    }
  });

  it('a capital letter adds no Shift: Shift is named', () => {
    expect(chord('T').modifiers).toEqual([]);
    expect(chord('Shift+t')).toMatchObject({ key: 'T', modifiers: ['shift'], text: 'T' });
  });

  it('reads the modifiers in any case and order, Mod as the platform has it', () => {
    expect(chord('Mod+T', 'mac').modifiers).toEqual(['meta']);
    expect(chord('Mod+T', 'linux').modifiers).toEqual(['control']);
    expect(chord('Mod+T', 'windows').modifiers).toEqual(['control']);
    expect(chord('shift+MOD+t', 'mac')).toEqual(chord('Mod+Shift+T', 'mac'));
    expect(chord('Ctrl+Alt+Shift+Meta+X', 'linux').modifiers).toEqual([
      'shift',
      'control',
      'alt',
      'meta',
    ]);
    expect(chord('Meta+Shift+Alt+Ctrl+X', 'linux')).toEqual(chord('Ctrl+Alt+Shift+Meta+X'));
    expect(chord('Control+a').modifiers).toEqual(['control']);
    expect(chord('Option+a').modifiers).toEqual(['alt']);
    expect(chord('Cmd+a').modifiers).toEqual(['meta']);
    expect(chord('COMMAND+a').modifiers).toEqual(['meta']);
    expect(chord('Mod+Plus', 'linux')).toMatchObject({
      key: '+',
      keyCode: 'Plus',
      modifiers: ['shift', 'control'],
      text: null,
    });
  });

  it.each([
    ['an unknown name', 'Enterr'],
    ['an unknown modifier', 'Hyper+A'],
    ['a modifier alone', 'Shift'],
    ['two keys', 'A+B'],
    ['a doubled modifier', 'Ctrl+Ctrl+A'],
    ['a doubled modifier by two names', 'Ctrl+Control+A'],
    ['Mod with the modifier it stands for (mac)', 'Mod+Meta+A'],
    ['an empty chord', ''],
    ['an empty part', 'Ctrl++A'],
    ['an empty key', 'Ctrl+'],
    ['an empty modifier', '+A'],
    ['a plus alone', '+'],
    ['leading white space', ' A'],
    ['trailing white space', 'A '],
    ['white space between', 'Ctrl + A'],
    ['a space as the key', ' '],
    ['a tab character', '\t'],
    ['a non-ASCII key', 'é'],
    ['a non-ASCII letter that looks like one', 'а'],
    ['a fullwidth letter', 'Ａ'],
    // The Kelvin sign (U+212A) lowercases to an ASCII k: the only character from U+0080 to U+FFFF that turns into
    // an ASCII letter of a key's name.
    ['a name with a Kelvin sign for its k', 'Bac\u212Aspace'],
    ['a modifier before a name with a Kelvin sign', 'Ctrl+Bac\u212Aspace'],
    ['a modifier outside ASCII', 'Ｃtrl+a'],
    ['F0', 'F0'],
    ['F25', 'F25'],
    ['a control character', 'Ctrl+\u0007'],
  ])('refuses %s', (_, text) => {
    expect(parseChord(text, 'mac')).toBeNull();
  });

  it('checks the whole chord for ASCII before it lowercases a name', () => {
    // What the refusal above guards against: lowercased, the Kelvin sign's name is Backspace's.
    expect('Bac\u212Aspace'.toLowerCase()).toBe('backspace');
    expect(parseChord('Bac\u212Aspace', 'linux')).toBeNull();
    expect(readChords(['a', 'Bac\u212Aspace'], 'linux')).toEqual({
      ok: false,
      why: 'invalid',
      index: 1,
    });
  });

  it('takes Mod and Meta together where Mod is Control', () => {
    expect(chord('Mod+Meta+A', 'linux').modifiers).toEqual(['control', 'meta']);
  });

  it('refuses a chord over 40 characters', () => {
    // The longest chord of the grammar has 39.
    const longest = 'Control+Option+Command+Shift+ArrowRight';
    expect(longest).toHaveLength(39);
    expect(parseChord(longest, 'linux')).not.toBeNull();
    expect(parseChord('a'.repeat(41), 'linux')).toBeNull();
    expect(parseChord(`${'Shift+'.repeat(6)}a`, 'linux')).toBeNull();
  });
});

describe('readChords', () => {
  it('reads every chord, or refuses the call at the first that is refused, with its index', () => {
    expect(readChords(['Mod+T', 'a', 'Enter'], 'linux')).toEqual({
      ok: true,
      chords: [chord('Mod+T'), chord('a'), chord('Enter')],
    });
    expect(readChords(['a', 'b', 'Nope', 'Ctrl+C'], 'linux')).toEqual({
      ok: false,
      why: 'invalid',
      index: 2,
    });
    expect(readChords(['a', ' b'], 'linux')).toEqual({ ok: false, why: 'invalid', index: 1 });
    expect(readChords(['a'.repeat(41)], 'linux')).toEqual({ ok: false, why: 'invalid', index: 0 });
  });

  it('takes 50 chords and refuses 51 as too many', () => {
    expect(
      readChords(
        Array.from({ length: 50 }, () => 'a'),
        'mac',
      ),
    ).toMatchObject({ ok: true });
    expect(
      readChords(
        Array.from({ length: 51 }, () => 'a'),
        'mac',
      ),
    ).toEqual({
      ok: false,
      why: 'too-many',
      index: 50,
    });
  });
});

describe('the clipboard is refused', () => {
  const CLIPBOARD = [
    'Mod+C',
    'Ctrl+C',
    'Meta+C',
    'Mod+X',
    'Mod+V',
    'Mod+Shift+V',
    'Mod+Alt+Shift+V',
    'Shift+Insert',
    'Ctrl+Insert',
    'Shift+Delete',
    'ctrl+c',
    'CMD+v',
    'Ctrl+x',
    'Meta+Shift+X',
    'Ctrl+Meta+c',
    'Alt+Ctrl+V',
  ];

  it.each(PLATFORMS)('on %s, alone and among other chords, before anything is sent', (platform) => {
    for (const text of CLIPBOARD) {
      expect(isClipboardChord(chord(text, platform)), text).toBe(true);
      expect(readChords([text], platform), text).toEqual({ ok: false, why: 'clipboard', index: 0 });
      const call = readChords(['a', 'Mod+T', text, 'b'], platform);
      expect(call, text).toEqual({ ok: false, why: 'clipboard', index: 2 });
      expect(call).not.toHaveProperty('chords');
      expect(() => chordInputs(chord(text, platform), platform), text).toThrow();
    }
  });

  it('leaves the letters alone without Control or Meta', () => {
    for (const text of ['c', 'Shift+C', 'Alt+V', 'x', 'Delete', 'Insert', 'Ctrl+Delete']) {
      expect(isClipboardChord(chord(text, 'windows')), text).toBe(false);
    }
  });

  it('never makes an edit command, nor a key, of a copy, cut or paste', () => {
    const forged: Chord = { key: 'c', code: 'KeyC', keyCode: 'C', modifiers: ['meta'], text: null };
    expect(() => chordInputs(forged, 'mac')).toThrow();
    const byPlace: Chord = {
      key: 'j',
      code: 'KeyC',
      keyCode: 'J',
      modifiers: ['control'],
      text: null,
    };
    expect(isClipboardChord(byPlace)).toBe(true);
  });
});

describe('createChordCommands: commands found', () => {
  const commandOf = (text: string, platform: OrielPlatform) =>
    createChordCommands(platform)(chord(text, platform));

  it.each(PLATFORMS)('on %s', (platform) => {
    expect(commandOf('Mod+T', platform)).toBe('tab.new');
    expect(commandOf('Ctrl+Tab', platform)).toBe('tab.next');
    expect(commandOf('Mod+,', platform)).toBe('open.settings');
    expect(commandOf('Mod+W', platform)).toBe('tab.close');
    expect(commandOf('Shift+Escape', platform)).toBe('control.stop');
    expect(commandOf('a', platform)).toBeUndefined();
    expect(commandOf('Enter', platform)).toBeUndefined();
    expect(commandOf('Shift+a', platform)).toBeUndefined();
  });

  it('on macOS', () => {
    expect(commandOf('Mod+Y', 'mac')).toBe('open.history');
    expect(commandOf('Meta+[', 'mac')).toBe('nav.back');
    expect(commandOf('Cmd+]', 'mac')).toBe('nav.forward');
    expect(commandOf('F5', 'mac')).toBeUndefined();
    expect(commandOf('Ctrl+T', 'mac')).toBeUndefined();
  });

  it('on Linux and Windows', () => {
    for (const platform of ['linux', 'windows'] as const) {
      expect(commandOf('F5', platform)).toBe('nav.reload');
      expect(commandOf('Mod+H', platform)).toBe('open.history');
      expect(commandOf('Alt+Left', platform)).toBe('nav.back');
      expect(commandOf('Meta+T', platform)).toBeUndefined();
    }
  });

  // Dvorak has the comma where a US keyboard has W: a chord names the character it types, and a person's comma
  // there is "Settings" too (`createKeyMatcher`), never "Close tab".
  it('Mod+, is Settings and never Close tab, whatever its place', () => {
    for (const platform of PLATFORMS) {
      const mod = platform === 'mac' ? 'meta' : 'control';
      const commandsOf = createChordCommands(platform);
      const dvorakComma: Chord = {
        key: ',',
        code: 'KeyW',
        keyCode: ',',
        modifiers: [mod],
        text: null,
      };
      expect(commandsOf(dvorakComma), platform).toBe('open.settings');
      // A W at the comma's place is still "Close tab": the character decides, not the place.
      const wAtComma: Chord = {
        key: 'w',
        code: 'Comma',
        keyCode: 'W',
        modifiers: [mod],
        text: null,
      };
      expect(commandsOf(wAtComma), platform).toBe('tab.close');
    }
  });

  // Electron adds Shift to the key it sends for a shifted character, so Oriel's own `before-input-event` sees
  // `Ctrl+Shift+1` for `Mod+!`: the chord is matched as that, and is no command the unshifted key is.
  it('a shifted character is matched with Shift held, as Electron sends it', () => {
    for (const platform of PLATFORMS) {
      expect(commandOf('Mod+1', platform), platform).toBe('tab.select1');
      expect(commandOf('Mod+!', platform), platform).toBeUndefined();
      expect(commandOf('Mod+-', platform), platform).toBe('zoom.out');
      expect(commandOf('Mod+_', platform), platform).toBeUndefined();
      expect(commandOf('Mod+=', platform), platform).toBe('zoom.in');
      expect(commandOf('Mod+Shift+=', platform), platform).toBe('zoom.in');
      expect(commandOf('Mod+Plus', platform), platform).toBe('zoom.in');
    }
    expect(commandOf('Meta+[', 'mac')).toBe('nav.back');
    expect(commandOf('Meta+{', 'mac')).toBeUndefined();
    expect(chordInputs(chord('Mod+!', 'linux'), 'linux')).toEqual([
      { kind: 'keyDown', keyCode: '!', modifiers: ['shift', 'control'] },
      { kind: 'keyUp', keyCode: '!', modifiers: ['shift', 'control'] },
    ]);
  });
});

describe('chordInputs: the events', () => {
  it('a letter: keyDown, char, keyUp', () => {
    expect(chordInputs(chord('a'), 'linux')).toEqual([
      { kind: 'keyDown', keyCode: 'A', modifiers: [] },
      { kind: 'char', keyCode: 'a', modifiers: [] },
      { kind: 'keyUp', keyCode: 'A', modifiers: [] },
    ]);
  });

  it('Shift+a types A', () => {
    expect(chordInputs(chord('Shift+a'), 'mac')).toEqual([
      { kind: 'keyDown', keyCode: 'A', modifiers: ['shift'] },
      { kind: 'char', keyCode: 'A', modifiers: ['shift'] },
      { kind: 'keyUp', keyCode: 'A', modifiers: ['shift'] },
    ]);
  });

  it('Shift with a digit or punctuation types what it gives on a US keyboard', () => {
    expect(chord('Shift+1')).toMatchObject({ key: '!', code: 'Digit1', keyCode: '1', text: '!' });
    expect(chord('Shift+,').text).toBe('<');
    expect(chord('Shift+=').text).toBe('+');
    expect(chord('Shift+!').text).toBe('!');
    expect(chord('Shift+Space').text).toBe(' ');
    expect(chordInputs(chord('Shift+1'), 'linux')).toEqual([
      { kind: 'keyDown', keyCode: '1', modifiers: ['shift'] },
      { kind: 'char', keyCode: '!', modifiers: ['shift'] },
      { kind: 'keyUp', keyCode: '1', modifiers: ['shift'] },
    ]);
  });

  it('a chord with Control, Alt or Meta types nothing', () => {
    expect(chordInputs(chord('Mod+T', 'mac'), 'mac')).toEqual([
      { kind: 'keyDown', keyCode: 'T', modifiers: ['meta'] },
      { kind: 'keyUp', keyCode: 'T', modifiers: ['meta'] },
    ]);
    expect(chordInputs(chord('Mod+T', 'linux'), 'linux').map((e) => e.kind)).toEqual([
      'keyDown',
      'keyUp',
    ]);
    expect(chordInputs(chord('Alt+a'), 'linux').map((e) => e.kind)).toEqual(['keyDown', 'keyUp']);
  });

  // Electron makes a key press (`keypress`) only of a `char` event, and a form is sent by the key press of a
  // carriage return. Tried in Electron 45.6.1 on macOS: `keyDown` and `keyUp` of `Enter` alone sent no form; with a
  // `char` of `\r` between them it was sent (and Shift with it broke a text area's line).
  it('Enter: keyDown and keyUp Enter, and a char of \\r', () => {
    expect(chordInputs(chord('Enter'), 'linux')).toEqual([
      { kind: 'keyDown', keyCode: 'Enter', modifiers: [] },
      { kind: 'char', keyCode: '\r', modifiers: [] },
      { kind: 'keyUp', keyCode: 'Enter', modifiers: [] },
    ]);
    expect(chordInputs(chord('Ctrl+Enter'), 'linux').map((e) => e.kind)).toEqual([
      'keyDown',
      'keyUp',
    ]);
  });

  it('named keys that type nothing have no char; Space and Plus type theirs', () => {
    for (const text of ['Tab', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'Home', 'F5']) {
      expect(
        chordInputs(chord(text), 'mac').map((e) => e.kind),
        text,
      ).toEqual(['keyDown', 'keyUp']);
    }
    expect(chordInputs(chord('Space'), 'mac')).toContainEqual({
      kind: 'char',
      keyCode: ' ',
      modifiers: [],
    });
    expect(chordInputs(chord('Plus'), 'mac')).toEqual([
      { kind: 'keyDown', keyCode: 'Plus', modifiers: ['shift'] },
      { kind: 'char', keyCode: '+', modifiers: ['shift'] },
      { kind: 'keyUp', keyCode: 'Plus', modifiers: ['shift'] },
    ]);
    expect(chordInputs(chord('Up'), 'mac')[0]).toEqual({
      kind: 'keyDown',
      keyCode: 'Up',
      modifiers: [],
    });
  });

  it('on macOS Meta+A, Meta+Z and Meta+Shift+Z are edits', () => {
    expect(chordInputs(chord('Meta+A', 'mac'), 'mac')).toEqual([
      { kind: 'edit', command: 'selectAll' },
    ]);
    expect(chordInputs(chord('Mod+a', 'mac'), 'mac')).toEqual([
      { kind: 'edit', command: 'selectAll' },
    ]);
    expect(chordInputs(chord('Meta+Z', 'mac'), 'mac')).toEqual([{ kind: 'edit', command: 'undo' }]);
    expect(chordInputs(chord('Meta+Shift+Z', 'mac'), 'mac')).toEqual([
      { kind: 'edit', command: 'redo' },
    ]);
    // Only exactly those three.
    expect(chordInputs(chord('Meta+Alt+A', 'mac'), 'mac').map((e) => e.kind)).toEqual([
      'keyDown',
      'keyUp',
    ]);
    expect(chordInputs(chord('Ctrl+A', 'mac'), 'mac').map((e) => e.kind)).toEqual([
      'keyDown',
      'keyUp',
    ]);
  });

  it.each(['linux', 'windows'] as const)('on %s they are keys', (platform) => {
    for (const text of ['Meta+A', 'Meta+Z', 'Meta+Shift+Z', 'Ctrl+A', 'Ctrl+Z']) {
      const events = chordInputs(chord(text, platform), platform);
      expect(
        events.map((e) => e.kind),
        text,
      ).toEqual(['keyDown', 'keyUp']);
    }
  });

  it('refuses a chord that parseChord could not have given', () => {
    const base = chord('a');
    expect(() => chordInputs({ ...base, keyCode: 'MediaPlayPause' }, 'linux')).toThrow();
    expect(() => chordInputs({ ...base, text: 'ab' }, 'linux')).toThrow();
    expect(() => chordInputs({ ...base, text: '‮' }, 'linux')).toThrow();
  });
});
