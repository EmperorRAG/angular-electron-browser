import {
  COMMANDS,
  COMMAND_IDS,
  commandKeys,
  type CommandId,
  type CommandSpec,
  type OrielPlatform,
} from '@oriel/contract';
import { describe, expect, it } from 'vitest';

import {
  parseShortcut,
  parseShortcuts,
  type OriPlatform,
} from '../../../projects/oriel-ui/src/lib/shortcut/keys';
import { createKeyMatcher, matchesInput, movesFocus, type KeyInput } from './key-match';

type Modifier = 'shift' | 'control' | 'alt' | 'meta';

/** A key going down as Electron reports it: what it typed, where it sits, and the modifiers held. */
const press = (key: string, code: string, ...held: readonly Modifier[]): KeyInput => ({
  type: 'keyDown',
  key,
  code,
  shift: held.includes('shift'),
  control: held.includes('control'),
  alt: held.includes('alt'),
  meta: held.includes('meta'),
});

const PLATFORMS = ['other', 'mac'] as const;
/** The systems the command table knows. */
const SYSTEMS = ['windows', 'linux', 'mac'] as const satisfies readonly OrielPlatform[];
/** How a system reads `Mod`: Command on macOS, Control on the other two. */
const modOf = (system: OrielPlatform): OriPlatform => (system === 'mac' ? 'mac' : 'other');
const isReserved = (id: CommandId): boolean => (COMMANDS[id] as CommandSpec).reserved === true;
const commandMatcher = (
  system: OrielPlatform,
  ids: readonly CommandId[] = COMMAND_IDS,
): ((input: KeyInput) => CommandId | undefined) =>
  createKeyMatcher(
    ids.map((id) => ({ keys: commandKeys(id, system), value: id })),
    modOf(system),
  );

/** Where a row of `RESERVED` holds. `other` is Windows and Linux, which share every shortcut but one. */
type HeldOn = OriPlatform | 'linux';
const holdsOn = (on: HeldOn, system: OrielPlatform): boolean =>
  on === system || (on === 'other' && system !== 'mac');

/**
 * What Chromium reports for each reserved shortcut on a US keyboard, written out by hand. With Command held,
 * macOS reports the letter in lower case even when Shift is down.
 */
const RESERVED: readonly (readonly [CommandId, HeldOn, string, KeyInput])[] = [
  ['tab.new', 'other', 'Mod+T', press('t', 'KeyT', 'control')],
  ['tab.close', 'other', 'Mod+W', press('w', 'KeyW', 'control')],
  ['tab.reopen', 'other', 'Mod+Shift+T', press('T', 'KeyT', 'control', 'shift')],
  ['tab.next', 'other', 'Ctrl+Tab', press('Tab', 'Tab', 'control')],
  ['tab.next', 'other', 'Mod+PageDown', press('PageDown', 'PageDown', 'control')],
  ['tab.previous', 'other', 'Ctrl+Shift+Tab', press('Tab', 'Tab', 'control', 'shift')],
  ['tab.previous', 'other', 'Mod+PageUp', press('PageUp', 'PageUp', 'control')],
  ['window.new', 'other', 'Mod+N', press('n', 'KeyN', 'control')],
  ['window.newPrivate', 'other', 'Mod+Shift+N', press('N', 'KeyN', 'control', 'shift')],
  ['window.close', 'other', 'Mod+Shift+W', press('W', 'KeyW', 'control', 'shift')],
  // Windows has no shortcut for leaving the browser.
  ['app.quit', 'linux', 'Mod+Q', press('q', 'KeyQ', 'control')],
  ['address.focus', 'other', 'Mod+L', press('l', 'KeyL', 'control')],
  ['address.focus', 'other', 'Alt+D', press('d', 'KeyD', 'alt')],
  ['pane.next', 'other', 'F6', press('F6', 'F6')],
  ['pane.previous', 'other', 'Shift+F6', press('F6', 'F6', 'shift')],
  ['control.stop', 'other', 'Shift+Escape', press('Escape', 'Escape', 'shift')],
  ['tab.new', 'mac', 'Mod+T', press('t', 'KeyT', 'meta')],
  ['tab.close', 'mac', 'Mod+W', press('w', 'KeyW', 'meta')],
  ['tab.reopen', 'mac', 'Mod+Shift+T', press('t', 'KeyT', 'meta', 'shift')],
  ['tab.next', 'mac', 'Ctrl+Tab', press('Tab', 'Tab', 'control')],
  ['tab.next', 'mac', 'Alt+Mod+ArrowRight', press('ArrowRight', 'ArrowRight', 'alt', 'meta')],
  ['tab.previous', 'mac', 'Ctrl+Shift+Tab', press('Tab', 'Tab', 'control', 'shift')],
  ['tab.previous', 'mac', 'Alt+Mod+ArrowLeft', press('ArrowLeft', 'ArrowLeft', 'alt', 'meta')],
  ['window.new', 'mac', 'Mod+N', press('n', 'KeyN', 'meta')],
  ['window.newPrivate', 'mac', 'Mod+Shift+N', press('n', 'KeyN', 'meta', 'shift')],
  ['window.close', 'mac', 'Mod+Shift+W', press('w', 'KeyW', 'meta', 'shift')],
  ['app.quit', 'mac', 'Mod+Q', press('q', 'KeyQ', 'meta')],
  ['address.focus', 'mac', 'Mod+L', press('l', 'KeyL', 'meta')],
  ['pane.next', 'mac', 'F6', press('F6', 'F6')],
  ['pane.previous', 'mac', 'Shift+F6', press('F6', 'F6', 'shift')],
  ['control.stop', 'mac', 'Shift+Escape', press('Escape', 'Escape', 'shift')],
  ['tab.select1', 'other', 'Mod+1', press('1', 'Digit1', 'control')],
  ['tab.select2', 'other', 'Mod+2', press('2', 'Digit2', 'control')],
  ['tab.select3', 'other', 'Mod+3', press('3', 'Digit3', 'control')],
  ['tab.select4', 'other', 'Mod+4', press('4', 'Digit4', 'control')],
  ['tab.select5', 'other', 'Mod+5', press('5', 'Digit5', 'control')],
  ['tab.select6', 'other', 'Mod+6', press('6', 'Digit6', 'control')],
  ['tab.select7', 'other', 'Mod+7', press('7', 'Digit7', 'control')],
  ['tab.select8', 'other', 'Mod+8', press('8', 'Digit8', 'control')],
  ['tab.selectLast', 'other', 'Mod+9', press('9', 'Digit9', 'control')],
  ['tab.select1', 'mac', 'Mod+1', press('1', 'Digit1', 'meta')],
  ['tab.select2', 'mac', 'Mod+2', press('2', 'Digit2', 'meta')],
  ['tab.select3', 'mac', 'Mod+3', press('3', 'Digit3', 'meta')],
  ['tab.select4', 'mac', 'Mod+4', press('4', 'Digit4', 'meta')],
  ['tab.select5', 'mac', 'Mod+5', press('5', 'Digit5', 'meta')],
  ['tab.select6', 'mac', 'Mod+6', press('6', 'Digit6', 'meta')],
  ['tab.select7', 'mac', 'Mod+7', press('7', 'Digit7', 'meta')],
  ['tab.select8', 'mac', 'Mod+8', press('8', 'Digit8', 'meta')],
  ['tab.selectLast', 'mac', 'Mod+9', press('9', 'Digit9', 'meta')],
];

describe('matchesInput', () => {
  const modT = parseShortcut('Mod+T', 'other');

  it('matches the key that types the character, in either case', () => {
    expect(matchesInput(press('t', 'KeyT', 'control'), modT)).toBe(true);
    expect(matchesInput(press('T', 'KeyT', 'control'), modT)).toBe(true);
    expect(matchesInput(press('t', 'KeyT', 'control'), { ...modT, key: 't' })).toBe(true);
  });

  it.each(['keyUp', 'char', 'rawKeyDown', 'keydown', ''])(
    'does not match an input of type %j',
    (type) => {
      expect(matchesInput({ ...press('t', 'KeyT', 'control'), type }, modT)).toBe(false);
    },
  );

  it.each<[string, readonly Modifier[]]>([
    ['no modifier', []],
    ['Shift as well', ['control', 'shift']],
    ['Alt as well', ['control', 'alt']],
    ['Meta as well', ['control', 'meta']],
    ['every modifier', ['control', 'shift', 'alt', 'meta']],
    ['another modifier', ['meta']],
    ['Alt instead', ['alt']],
    ['Shift instead', ['shift']],
  ])('does not match Mod+T with %s', (_, held) => {
    expect(matchesInput(press('t', 'KeyT', ...held), modT)).toBe(false);
  });

  it('reads Mod as Command on macOS and as Control elsewhere', () => {
    const onMac = parseShortcut('Mod+T', 'mac');
    expect(matchesInput(press('t', 'KeyT', 'meta'), onMac)).toBe(true);
    expect(matchesInput(press('t', 'KeyT', 'control'), onMac)).toBe(false);
    expect(matchesInput(press('t', 'KeyT', 'meta'), modT)).toBe(false);
  });

  it.each<[string, OriPlatform, KeyInput]>([
    // A layout with other letters: the key at the position of T.
    ['Mod+T', 'other', press('е', 'KeyT', 'control')],
    ['Mod+T', 'other', press('τ', 'KeyT', 'control')],
    ['Mod+Shift+T', 'other', press('Е', 'KeyT', 'control', 'shift')],
    // An input method that has not said what the key types.
    ['Mod+T', 'other', press('Process', 'KeyT', 'control')],
    ['Mod+T', 'other', press('Unidentified', 'KeyT', 'control')],
    // macOS: Option makes a letter type something else, or nothing yet.
    ['Alt+Mod+I', 'mac', press('ˆ', 'KeyI', 'alt', 'meta')],
    ['Alt+Mod+I', 'mac', press('Dead', 'KeyI', 'alt', 'meta')],
    ['Alt+Mod+B', 'mac', press('∫', 'KeyB', 'alt', 'meta')],
    ['Alt+D', 'other', press('∂', 'KeyD', 'alt')],
    // Shift makes a punctuation key type another character.
    ['Mod+Shift+]', 'mac', press('}', 'BracketRight', 'meta', 'shift')],
    ['Mod+Shift+[', 'mac', press('{', 'BracketLeft', 'meta', 'shift')],
    ['Mod+Shift+=', 'other', press('+', 'Equal', 'control', 'shift')],
    ['Mod+Shift+-', 'other', press('_', 'Minus', 'control', 'shift')],
    ['Mod+Shift+,', 'other', press('<', 'Comma', 'control', 'shift')],
    ['Mod+Shift+.', 'other', press('>', 'Period', 'control', 'shift')],
    ['Mod+Shift+/', 'other', press('?', 'Slash', 'control', 'shift')],
    ['Mod+Shift+;', 'other', press(':', 'Semicolon', 'control', 'shift')],
    ["Mod+Shift+'", 'other', press('"', 'Quote', 'control', 'shift')],
    ['Mod+Shift+`', 'other', press('~', 'Backquote', 'control', 'shift')],
    ['Mod+Shift+\\', 'other', press('|', 'Backslash', 'control', 'shift')],
    // AZERTY: the digit keys type punctuation unless Shift is held.
    ['Mod+0', 'other', press('à', 'Digit0', 'control')],
    ['Mod+1', 'other', press('&', 'Digit1', 'control')],
    ['Mod+9', 'mac', press('ç', 'Digit9', 'meta')],
    // QWERTZ: the key at the position of the minus types a letter that is not ASCII.
    ['Mod+-', 'other', press('ß', 'Minus', 'control')],
  ])('matches %s on %s by the position of the key', (combo, platform, input) => {
    expect(matchesInput(input, parseShortcut(combo, platform))).toBe(true);
    // The same key with nothing to go by but another position is another key.
    expect(matchesInput({ ...input, code: 'KeyQ' }, parseShortcut(combo, platform))).toBe(false);
    expect(matchesInput({ ...input, code: '' }, parseShortcut(combo, platform))).toBe(false);
  });

  it.each<[string, OriPlatform, KeyInput]>([
    // Dvorak: the apostrophe and the comma are where a US keyboard has Q and W.
    ['Mod+Q', 'other', press("'", 'KeyQ', 'control')],
    ['Mod+Q', 'mac', press("'", 'KeyQ', 'meta')],
    ['Mod+W', 'other', press(',', 'KeyW', 'control')],
    ['Mod+W', 'mac', press(',', 'KeyW', 'meta')],
    ['Mod+Shift+W', 'other', press('<', 'KeyW', 'control', 'shift')],
    ['Mod+Shift+Q', 'mac', press('"', 'KeyQ', 'meta', 'shift')],
    // Colemak has the semicolon where P is, AZERTY the comma where M is.
    ['Mod+P', 'other', press(';', 'KeyP', 'control')],
    ['Mod+M', 'other', press(',', 'KeyM', 'control')],
    // Greek has the semicolon at Q, Hebrew the slash at Q and the apostrophe at W.
    ['Mod+Q', 'other', press(';', 'KeyQ', 'control')],
    ['Mod+Q', 'other', press('/', 'KeyQ', 'control')],
    ['Mod+W', 'other', press("'", 'KeyW', 'control')],
  ])(
    'does not match %s on %s by position when the key typed ASCII punctuation',
    (combo, platform, input) => {
      expect(matchesInput(input, parseShortcut(combo, platform))).toBe(false);
      // What only another script types there, or what has not been typed yet, still goes by the position.
      expect(matchesInput({ ...input, key: 'й' }, parseShortcut(combo, platform))).toBe(true);
      expect(matchesInput({ ...input, key: 'Dead' }, parseShortcut(combo, platform))).toBe(true);
    },
  );

  it.each<[string, KeyInput]>([
    // Dvorak: the key at the position of T types "y", the one at K types "t".
    ['Mod+T', press('y', 'KeyT', 'control')],
    ['Mod+K', press('t', 'KeyK', 'control')],
    ['Mod+Shift+T', press('Y', 'KeyT', 'control', 'shift')],
    // AZERTY: the key at the position of Q types "a".
    ['Mod+Q', press('a', 'KeyQ', 'control')],
    // The numeric keypad, and the digit row of a layout that swaps digits.
    ['Mod+1', press('2', 'Digit1', 'control')],
    ['Mod+=', press('9', 'Equal', 'control')],
  ])(
    'does not match %s by position when the key typed an ASCII letter or digit',
    (combo, input) => {
      expect(matchesInput(input, parseShortcut(combo, 'other'))).toBe(false);
    },
  );

  it('matches what the key typed wherever the key sits', () => {
    expect(matchesInput(press('t', 'KeyK', 'control'), modT)).toBe(true);
    expect(matchesInput(press('1', 'Numpad1', 'control'), parseShortcut('Mod+1', 'other'))).toBe(
      true,
    );
    expect(matchesInput(press(',', 'KeyW', 'control'), parseShortcut('Mod+,', 'other'))).toBe(true);
    expect(matchesInput(press('-', 'Digit6', 'control'), parseShortcut('Mod+-', 'other'))).toBe(
      true,
    );
  });

  it.each<[string, KeyInput]>([
    ['F6', press('F6', 'F6')],
    ['Shift+F6', press('F6', 'F6', 'shift')],
    ['Ctrl+Tab', press('Tab', 'Tab', 'control')],
    ['Alt+ArrowLeft', press('ArrowLeft', 'ArrowLeft', 'alt')],
    ['Alt+Home', press('Home', 'Home', 'alt')],
    ['Mod+Shift+Delete', press('Delete', 'Delete', 'control', 'shift')],
    ['Mod+PageDown', press('PageDown', 'PageDown', 'control')],
    ['Escape', press('Escape', 'Escape')],
    ['Mod+Enter', press('Enter', 'NumpadEnter', 'control')],
    ['Mod+Space', press(' ', 'Space', 'control')],
  ])('matches the named key in %s', (combo, input) => {
    expect(matchesInput(input, parseShortcut(combo, 'other'))).toBe(true);
  });

  it('does not take one named key for another', () => {
    expect(matchesInput(press('F5', 'F5'), parseShortcut('F6', 'other'))).toBe(false);
    expect(matchesInput(press('Tab', 'Tab', 'control'), modT)).toBe(false);
    expect(matchesInput(press('f6', 'F6'), parseShortcut('F6', 'other'))).toBe(false);
    expect(
      matchesInput(
        press('ArrowLeft', 'ArrowLeft', 'alt'),
        parseShortcut('Alt+ArrowRight', 'other'),
      ),
    ).toBe(false);
  });
});

describe('movesFocus', () => {
  it('is Tab going down, alone or with Shift', () => {
    expect(movesFocus(press('Tab', 'Tab'))).toBe(true);
    expect(movesFocus(press('Tab', 'Tab', 'shift'))).toBe(true);
  });

  it('is not Tab as part of a shortcut, another key, or a key coming up', () => {
    expect(movesFocus(press('Tab', 'Tab', 'control'))).toBe(false);
    expect(movesFocus(press('Tab', 'Tab', 'control', 'shift'))).toBe(false);
    expect(movesFocus(press('Tab', 'Tab', 'alt'))).toBe(false);
    expect(movesFocus(press('Tab', 'Tab', 'meta'))).toBe(false);
    expect(movesFocus(press('ArrowDown', 'ArrowDown'))).toBe(false);
    expect(movesFocus(press('t', 'KeyT'))).toBe(false);
    expect(movesFocus({ ...press('Tab', 'Tab'), type: 'keyUp' })).toBe(false);
  });
});

describe('createKeyMatcher', () => {
  describe.each(SYSTEMS)('with the reserved commands on %s', (system) => {
    const reserved = commandMatcher(system, COMMAND_IDS.filter(isReserved));
    const all = commandMatcher(system);
    const rows = RESERVED.filter(([, on]) => holdsOn(on, system));

    it('has a hand-written key press for every reserved shortcut', () => {
      const written = rows.map(([id, , combo]) => `${id} ${combo}`).sort();
      const wanted = COMMAND_IDS.filter(isReserved)
        .flatMap((id) =>
          commandKeys(id, system)
            .split(/\s+/)
            .filter(Boolean)
            .map((combo) => `${id} ${combo}`),
        )
        .sort();
      expect(written).toEqual(wanted);
    });

    it.each(rows)('%s: %s (%s)', (id, _, combo, input) => {
      expect(reserved(input)).toBe(id);
      // The other commands bind other keys: none of them gets in the way.
      expect(all(input)).toBe(id);
      expect(matchesInput(input, parseShortcut(combo, modOf(system)))).toBe(true);
    });

    it.each(rows)(
      '%s: not when the key comes up, or with a modifier too many (%s %s)',
      (_, __, ___, input) => {
        expect(reserved({ ...input, type: 'keyUp' })).toBeUndefined();
        for (const modifier of ['shift', 'control', 'alt', 'meta'] as const) {
          if (!input[modifier]) {
            const more = { ...input, [modifier]: true };
            // One modifier more is another shortcut or none: never this one by the same binding.
            const other = rows.find(([, , , known]) => sameInput(known, more));
            expect(reserved(more)).toBe(other?.[0]);
          }
        }
      },
    );
  });

  it.each(SYSTEMS)('finds no two commands on one shortcut on %s', (system) => {
    const seen = new Map<string, CommandId>();
    for (const id of COMMAND_IDS) {
      for (const shortcut of parseShortcuts(commandKeys(id, system), modOf(system))) {
        const key = JSON.stringify(shortcut);
        expect(seen.get(key), `${id} and ${seen.get(key)} share a shortcut`).toBeUndefined();
        seen.set(key, id);
      }
    }
  });

  it('prefers the binding for the character typed to one for the position of the key', () => {
    // Dvorak has the comma where a US keyboard has W, and "=" where it has "]".
    const dvorak = createKeyMatcher(
      [
        { keys: 'Mod+W', value: 'close' },
        { keys: 'Mod+]', value: 'forward' },
        { keys: 'Mod+,', value: 'settings' },
        { keys: 'Mod+=', value: 'zoom in' },
      ],
      'other',
    );
    expect(dvorak(press(',', 'KeyW', 'control'))).toBe('settings');
    expect(dvorak(press('=', 'BracketRight', 'control'))).toBe('zoom in');
    // AZERTY has the minus on the key of the digit 6, and the comma where a US keyboard has M.
    const azerty = createKeyMatcher(
      [
        { keys: 'Mod+6', value: 'tab 6' },
        { keys: 'Mod+M', value: 'mute' },
        { keys: 'Mod+-', value: 'zoom out' },
        { keys: 'Mod+,', value: 'settings' },
      ],
      'other',
    );
    expect(azerty(press('-', 'Digit6', 'control'))).toBe('zoom out');
    expect(azerty(press(',', 'KeyM', 'control'))).toBe('settings');
    // With no binding for the character, the position is all there is to go by.
    expect(azerty(press('è', 'Digit7', 'control'))).toBeUndefined();
    expect(azerty(press('§', 'Digit6', 'control'))).toBe('tab 6');
  });

  it('gives every command of the real table its key on Dvorak', () => {
    const other = commandMatcher('linux');
    expect(other(press(',', 'KeyW', 'control'))).toBe('open.settings');
    expect(other(press('w', 'Comma', 'control'))).toBe('tab.close');
    expect(other(press('=', 'BracketRight', 'control'))).toBe('zoom.in');
    expect(other(press('-', 'Quote', 'control'))).toBe('zoom.out');
    // The apostrophe is where a US keyboard has Q, and "q" where it has X.
    expect(other(press("'", 'KeyQ', 'control'))).toBeUndefined();
    expect(other(press('q', 'KeyX', 'control'))).toBe('app.quit');
    expect(commandMatcher('windows')(press('q', 'KeyX', 'control'))).toBeUndefined();
    const mac = commandMatcher('mac');
    expect(mac(press("'", 'KeyQ', 'meta'))).toBeUndefined();
    expect(mac(press('q', 'KeyX', 'meta'))).toBe('app.quit');
    expect(mac(press('=', 'BracketRight', 'meta'))).toBe('zoom.in');
    expect(mac(press(']', 'Equal', 'meta'))).toBe('nav.forward');
    expect(mac(press('[', 'Minus', 'meta'))).toBe('nav.back');
  });

  it('matches the commands of the real table on other layouts', () => {
    const other = commandMatcher('linux');
    expect(other(press('е', 'KeyT', 'control'))).toBe('tab.new');
    expect(other(press('Е', 'KeyT', 'control', 'shift'))).toBe('tab.reopen');
    expect(other(press('à', 'Digit0', 'control'))).toBe('zoom.reset');
    const mac = commandMatcher('mac');
    expect(mac(press('ˆ', 'KeyI', 'alt', 'meta'))).toBe('view.devtools');
    expect(mac(press('∫', 'KeyB', 'alt', 'meta'))).toBe('open.bookmarks');
    expect(mac(press('f', 'KeyF', 'control', 'meta'))).toBe('view.fullscreen');
    // The menu has no shortcut on macOS: Option+F types a character there.
    expect(mac(press('ƒ', 'KeyF', 'alt'))).toBeUndefined();
    expect(other(press('f', 'KeyF', 'alt'))).toBe('menu.open');
  });

  it('answers with the first binding when two bind one shortcut', () => {
    const matcher = createKeyMatcher(
      [
        { keys: 'Mod+T', value: 'first' },
        { keys: 'Ctrl+T', value: 'second' },
        { keys: 'ctrl+t F5', value: 'third' },
      ],
      'other',
    );
    expect(matcher(press('t', 'KeyT', 'control'))).toBe('first');
    expect(matcher(press('е', 'KeyT', 'control'))).toBe('first');
    expect(matcher(press('F5', 'F5'))).toBe('third');
  });

  it('matches every alternative of a binding', () => {
    const matcher = createKeyMatcher([{ keys: '  Mod+R   F5 ', value: 'reload' }], 'other');
    expect(matcher(press('r', 'KeyR', 'control'))).toBe('reload');
    expect(matcher(press('F5', 'F5'))).toBe('reload');
    expect(matcher(press('F5', 'F5', 'control'))).toBeUndefined();
    expect(matcher(press('r', 'KeyR'))).toBeUndefined();
  });

  it.each(['', '   ', '\t\n'])('binds nothing for the keys %j', (keys) => {
    const matcher = createKeyMatcher([{ keys, value: 'nothing' }], 'other');
    for (const input of [
      press('', ''),
      press('+', 'Equal', 'shift'),
      press('+', 'NumpadAdd'),
      press(' ', 'Space'),
      press('Unidentified', ''),
      press('t', 'KeyT', 'control'),
    ]) {
      expect(matcher(input)).toBeUndefined();
    }
  });

  it('binds nothing when there are no bindings', () => {
    expect(createKeyMatcher([], 'mac')(press('t', 'KeyT', 'meta'))).toBeUndefined();
  });

  it('gives back the very value that was bound', () => {
    const value = { run: (): void => undefined };
    const matcher = createKeyMatcher([{ keys: 'F6', value }], 'mac');
    expect(matcher(press('F6', 'F6'))).toBe(value);
  });

  it('throws on a modifier the grammar does not have, as parseShortcut does', () => {
    expect(() => createKeyMatcher([{ keys: 'Hyper+T', value: 1 }], 'other')).toThrow(
      /unknown modifier/,
    );
  });

  it('agrees with matchesInput on every key press', () => {
    const bindings = [
      { keys: 'Mod+T', value: 'a' },
      { keys: 'Mod+Shift+T Alt+D', value: 'b' },
      { keys: 'Mod+, Mod+= Mod+0 Mod+[', value: 'c' },
      { keys: 'F6 Shift+F6 Ctrl+Tab Mod+Space', value: 'd' },
      { keys: 'Alt+Mod+I', value: 'e' },
      { keys: 'Mod+Q Mod+W', value: 'f' },
    ];
    const keys = [
      't',
      'q',
      "'",
      ';',
      'T',
      'y',
      'd',
      'i',
      'е',
      'ˆ',
      ',',
      '=',
      '0',
      'à',
      '[',
      '{',
      'F6',
      'Tab',
      ' ',
      'Dead',
    ];
    const codes = [
      'KeyT',
      'KeyQ',
      'KeyK',
      'KeyD',
      'KeyI',
      'KeyW',
      'Comma',
      'Equal',
      'Digit0',
      'BracketLeft',
      'F6',
      '',
    ];
    for (const platform of PLATFORMS) {
      const matcher = createKeyMatcher(bindings, platform);
      const shortcuts = bindings.flatMap((binding) => parseShortcuts(binding.keys, platform));
      for (const type of ['keyDown', 'keyUp']) {
        for (const key of keys) {
          for (const code of codes) {
            for (let held = 0; held < 16; held += 1) {
              const input: KeyInput = {
                type,
                key,
                code,
                shift: (held & 1) !== 0,
                control: (held & 2) !== 0,
                alt: (held & 4) !== 0,
                meta: (held & 8) !== 0,
              };
              const expected = shortcuts.some((shortcut) => matchesInput(input, shortcut));
              expect(matcher(input) !== undefined, JSON.stringify(input)).toBe(expected);
            }
          }
        }
      }
    }
  });
});

function sameInput(a: KeyInput, b: KeyInput): boolean {
  return (
    a.key.toLowerCase() === b.key.toLowerCase() &&
    a.code === b.code &&
    a.shift === b.shift &&
    a.control === b.control &&
    a.alt === b.alt &&
    a.meta === b.meta
  );
}
