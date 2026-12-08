import { describe, expect, it } from 'vitest';
import type { KeyInput } from './key-match';
import { createReservedMatcher } from './shortcuts';

type Modifier = 'shift' | 'control' | 'alt' | 'meta';
const press = (key: string, code: string, ...held: readonly Modifier[]): KeyInput => ({
  type: 'keyDown',
  key,
  code,
  shift: held.includes('shift'),
  control: held.includes('control'),
  alt: held.includes('alt'),
  meta: held.includes('meta'),
});

describe('createReservedMatcher', () => {
  it('knows the reserved shortcuts of Windows and Linux', () => {
    for (const platform of ['windows', 'linux'] as const) {
      const match = createReservedMatcher(platform);
      expect(match(press('t', 'KeyT', 'control'))).toBe('tab.new');
      expect(match(press('w', 'KeyW', 'control'))).toBe('tab.close');
      expect(match(press('l', 'KeyL', 'control'))).toBe('address.focus');
      expect(match(press('d', 'KeyD', 'alt'))).toBe('address.focus');
      expect(match(press('F6', 'F6'))).toBe('pane.next');
      expect(match(press('F6', 'F6', 'shift'))).toBe('pane.previous');
      expect(match(press('3', 'Digit3', 'control'))).toBe('tab.select3');
      expect(match(press('Tab', 'Tab', 'control', 'shift'))).toBe('tab.previous');
    }
  });

  it('reads Mod as Command on macOS', () => {
    const match = createReservedMatcher('mac');
    expect(match(press('t', 'KeyT', 'meta'))).toBe('tab.new');
    expect(match(press('t', 'KeyT', 'control'))).toBeUndefined();
    expect(match(press('9', 'Digit9', 'meta'))).toBe('tab.selectLast');
  });

  it('knows the way out of the browser where it has a shortcut: not on Windows', () => {
    expect(createReservedMatcher('mac')(press('q', 'KeyQ', 'meta'))).toBe('app.quit');
    expect(createReservedMatcher('linux')(press('q', 'KeyQ', 'control'))).toBe('app.quit');
    // Control+Q on macOS and Command+Q elsewhere are no shortcut of the browser's.
    expect(createReservedMatcher('mac')(press('q', 'KeyQ', 'control'))).toBeUndefined();
    expect(createReservedMatcher('linux')(press('q', 'KeyQ', 'meta'))).toBeUndefined();
    // Windows gives the page the key: there a browser ends with its last window.
    const windows = createReservedMatcher('windows');
    expect(windows(press('q', 'KeyQ', 'control'))).toBeUndefined();
    expect(windows(press('q', 'KeyQ', 'meta'))).toBeUndefined();
    expect(windows(press('q', 'KeyQ'))).toBeUndefined();
  });

  it('takes no key press that is another command’s, wherever its key sits', () => {
    const linux = createReservedMatcher('linux');
    const mac = createReservedMatcher('mac');
    // Dvorak has the comma where a US keyboard has W: Mod+, opens the settings and must not close the tab.
    expect(linux(press(',', 'KeyW', 'control'))).toBeUndefined();
    expect(mac(press(',', 'KeyW', 'meta'))).toBeUndefined();
    // AZERTY has the minus on the key of the digit 6: Mod+- zooms out and must not go to the sixth tab.
    expect(linux(press('-', 'Digit6', 'control'))).toBeUndefined();
    // A layout with "[" on the key of a digit: on macOS Mod+[ goes back.
    expect(mac(press('[', 'Digit2', 'meta'))).toBeUndefined();
    // A press that types what no command binds still counts by the position of its key.
    expect(linux(press('&', 'Digit1', 'control'))).toBe('tab.select1');
    expect(mac(press('ç', 'Digit9', 'meta'))).toBe('tab.selectLast');
    expect(linux(press('е', 'KeyT', 'control'))).toBe('tab.new');
  });

  it.each(['mac', 'windows', 'linux'] as const)(
    'never closes a tab or a window, or leaves the browser, for punctuation where a letter would be on %s',
    (platform) => {
      const match = createReservedMatcher(platform);
      const mod: Modifier = platform === 'mac' ? 'meta' : 'control';
      // Dvorak: the apostrophe and the quotation mark at Q, the comma and "<" at W.
      expect(match(press("'", 'KeyQ', mod))).toBeUndefined();
      expect(match(press('"', 'KeyQ', mod, 'shift'))).toBeUndefined();
      expect(match(press(',', 'KeyW', mod))).toBeUndefined();
      expect(match(press('<', 'KeyW', mod, 'shift'))).toBeUndefined();
      // Greek has the semicolon at Q and Hebrew the apostrophe at W: left to the page and the menu as well.
      expect(match(press(';', 'KeyQ', mod))).toBeUndefined();
      expect(match(press("'", 'KeyW', mod))).toBeUndefined();
      // The key that types the letter is the shortcut's, wherever it sits: Dvorak's W is at the comma.
      expect(match(press('w', 'Comma', mod))).toBe('tab.close');
      expect(match(press('W', 'Comma', mod, 'shift'))).toBe('window.close');
      // A layout of another script has only the position to go by.
      expect(match(press('ц', 'KeyW', mod))).toBe('tab.close');
    },
  );

  it('leaves the browser for the key that types "q", and for the key at its position on another script', () => {
    // Dvorak types "q" where a US keyboard has X.
    expect(createReservedMatcher('linux')(press('q', 'KeyX', 'control'))).toBe('app.quit');
    expect(createReservedMatcher('mac')(press('q', 'KeyX', 'meta'))).toBe('app.quit');
    expect(createReservedMatcher('linux')(press('й', 'KeyQ', 'control'))).toBe('app.quit');
    expect(createReservedMatcher('mac')(press('й', 'KeyQ', 'meta'))).toBe('app.quit');
    // AZERTY types "a" at the position of Q: no shortcut of the browser's.
    expect(createReservedMatcher('linux')(press('a', 'KeyQ', 'control'))).toBeUndefined();
    expect(createReservedMatcher('windows')(press('й', 'KeyQ', 'control'))).toBeUndefined();
  });

  it('leaves everything else to the page: reload, find, plain typing', () => {
    const match = createReservedMatcher('linux');
    expect(match(press('r', 'KeyR', 'control'))).toBeUndefined();
    expect(match(press('f', 'KeyF', 'control'))).toBeUndefined();
    expect(match(press('t', 'KeyT'))).toBeUndefined();
    expect(match({ ...press('t', 'KeyT', 'control'), type: 'keyUp' })).toBeUndefined();
  });
});
