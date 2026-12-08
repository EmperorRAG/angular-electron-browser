import { COMMAND_IDS, commandKeys } from '@oriel/contract';
import { describe, expect, it } from 'vitest';

import { parseShortcut, type OriPlatform } from '../../../projects/oriel-ui/src/lib/shortcut/keys';
import { toAccelerator } from './accelerator';

/**
 * What Electron's accelerator parser knows, copied from `shell/common/keyboard_util.cc` at the tag v45.6.1 (the
 * names are matched in lower case). Besides these, any one printable ASCII character is a key.
 */
const ELECTRON_MODIFIERS = new Set([
  'alt',
  'altgr',
  'cmd',
  'cmdorctrl',
  'command',
  'commandorcontrol',
  'control',
  'ctrl',
  'meta',
  'option',
  'shift',
  'super',
]);
const ELECTRON_KEYS = new Set([
  'backspace',
  'capslock',
  'delete',
  'down',
  'end',
  'enter',
  'esc',
  'escape',
  ...Array.from({ length: 24 }, (_, index) => `f${index + 1}`),
  'home',
  'insert',
  'left',
  'medianexttrack',
  'mediaplaypause',
  'mediaprevioustrack',
  'mediastop',
  ...Array.from({ length: 10 }, (_, index) => `num${index}`),
  'numadd',
  'numdec',
  'numdiv',
  'numlock',
  'nummult',
  'numsub',
  'pagedown',
  'pageup',
  'plus',
  'printscreen',
  'return',
  'right',
  'scrolllock',
  'space',
  'tab',
  'up',
  'volumedown',
  'volumemute',
  'volumeup',
]);

/** Whether Electron's parser reads `accelerator` as some modifiers and then exactly one key. */
function isElectronAccelerator(accelerator: string): boolean {
  const tokens = accelerator.split('+');
  const key = tokens.pop() ?? '';
  return (
    /^[\x20-\x7e]+$/.test(accelerator) &&
    tokens.every((token) => ELECTRON_MODIFIERS.has(token.toLowerCase())) &&
    (ELECTRON_KEYS.has(key.toLowerCase()) || /^[!-~]$/.test(key))
  );
}

/** The modifiers Electron holds an accelerator to on one platform, in the shape `parseShortcut` gives. */
function modifiersOf(accelerator: string, platform: OriPlatform): Record<string, boolean> {
  const tokens = accelerator.split('+').slice(0, -1);
  const mod = tokens.includes('CommandOrControl');
  return {
    ctrl: tokens.includes('Control') || (mod && platform === 'other'),
    alt: tokens.includes('Alt'),
    shift: tokens.includes('Shift'),
    meta: tokens.includes('Meta') || (mod && platform === 'mac'),
  };
}

describe('toAccelerator', () => {
  it.each([
    ['Mod+Shift+T', 'CommandOrControl+Shift+T'],
    ['Alt+ArrowLeft', 'Alt+Left'],
    ['F6', 'F6'],
    ['Shift+F6', 'Shift+F6'],
    ['Mod+=', 'CommandOrControl+='],
    ['Mod+-', 'CommandOrControl+-'],
    ['Mod+0', 'CommandOrControl+0'],
    ['Mod+,', 'CommandOrControl+,'],
    ['Mod+[', 'CommandOrControl+['],
    ['Mod+]', 'CommandOrControl+]'],
    ['Ctrl+Tab', 'Control+Tab'],
    ['Ctrl+Shift+Tab', 'Control+Shift+Tab'],
    ['Mod+Shift+Delete', 'CommandOrControl+Shift+Delete'],
    ['Mod+Shift+Backspace', 'CommandOrControl+Shift+Backspace'],
    ['Alt+Home', 'Alt+Home'],
    ['Ctrl+Mod+F', 'Control+CommandOrControl+F'],
    ['Alt+Mod+ArrowRight', 'Alt+CommandOrControl+Right'],
    ['Mod+PageDown', 'CommandOrControl+PageDown'],
    ['Ctrl+Shift+I', 'Control+Shift+I'],
    ['F12', 'F12'],
  ])('%s becomes %s', (combo, accelerator) => {
    expect(toAccelerator(combo)).toBe(accelerator);
  });

  it.each([
    ['Mod', 'CommandOrControl'],
    ['mod', 'CommandOrControl'],
    ['MOD', 'CommandOrControl'],
    ['Control', 'Control'],
    ['Ctrl', 'Control'],
    ['ctrl', 'Control'],
    ['Alt', 'Alt'],
    ['Option', 'Alt'],
    ['OPTION', 'Alt'],
    ['Shift', 'Shift'],
    ['shift', 'Shift'],
    ['Meta', 'Meta'],
    ['Cmd', 'Meta'],
    ['Command', 'Meta'],
    ['command', 'Meta'],
  ])('reads the modifier %s as %s', (modifier, name) => {
    expect(toAccelerator(`${modifier}+K`)).toBe(`${name}+K`);
  });

  it.each([
    ['ArrowUp', 'Up'],
    ['ArrowDown', 'Down'],
    ['ArrowLeft', 'Left'],
    ['ArrowRight', 'Right'],
    ['Enter', 'Enter'],
    ['Escape', 'Escape'],
    ['Tab', 'Tab'],
    ['Space', 'Space'],
    ['Backspace', 'Backspace'],
    ['Delete', 'Delete'],
    ['Insert', 'Insert'],
    ['Home', 'Home'],
    ['End', 'End'],
    ['PageUp', 'PageUp'],
    ['PageDown', 'PageDown'],
    ['CapsLock', 'Capslock'],
    ['NumLock', 'Numlock'],
    ['ScrollLock', 'Scrolllock'],
    ['PrintScreen', 'PrintScreen'],
    ['AudioVolumeUp', 'VolumeUp'],
    ['AudioVolumeDown', 'VolumeDown'],
    ['AudioVolumeMute', 'VolumeMute'],
    ['MediaTrackNext', 'MediaNextTrack'],
    ['MediaTrackPrevious', 'MediaPreviousTrack'],
    ['MediaStop', 'MediaStop'],
    ['MediaPlayPause', 'MediaPlayPause'],
    ['F1', 'F1'],
    ['F9', 'F9'],
    ['F10', 'F10'],
    ['F19', 'F19'],
    ['F24', 'F24'],
  ])('names the key %s as %s', (key, name) => {
    expect(toAccelerator(key)).toBe(name);
    expect(toAccelerator(`Mod+Shift+${key}`)).toBe(`CommandOrControl+Shift+${name}`);
    expect(isElectronAccelerator(`CommandOrControl+Shift+${name}`)).toBe(true);
  });

  it('takes every printable ASCII character as a key, a letter in upper case', () => {
    for (let code = 0x21; code <= 0x7e; code += 1) {
      const key = String.fromCharCode(code);
      // "+" joins the parts: the plus key is the "+" that ends a combo, and Electron has a name for it.
      const combo = key === '+' ? 'Mod+' : `Mod+${key}`;
      const expected = key === '+' ? 'Plus' : key.toUpperCase();
      expect(toAccelerator(combo)).toBe(`CommandOrControl+${expected}`);
      expect(isElectronAccelerator(`CommandOrControl+${expected}`)).toBe(true);
    }
    expect(toAccelerator('a')).toBe('A');
    expect(toAccelerator('mod+shift+t')).toBe('CommandOrControl+Shift+T');
  });

  it('writes the plus key by its name', () => {
    expect(toAccelerator('Mod+')).toBe('CommandOrControl+Plus');
    expect(toAccelerator('Mod+Shift+')).toBe('CommandOrControl+Shift+Plus');
  });

  it('allows spaces around the parts, as the grammar does', () => {
    expect(toAccelerator(' Mod + Shift + T ')).toBe('CommandOrControl+Shift+T');
    expect(toAccelerator('Alt + ArrowLeft')).toBe('Alt+Left');
  });

  it('names a modifier once, in the order it was written', () => {
    expect(toAccelerator('Ctrl+Control+T')).toBe('Control+T');
    expect(toAccelerator('Shift+Alt+Shift+Option+T')).toBe('Shift+Alt+T');
    expect(toAccelerator('Shift+Mod+T')).toBe('Shift+CommandOrControl+T');
    expect(toAccelerator('Cmd+Meta+Command+T')).toBe('Meta+T');
  });

  it.each([
    // No combo.
    '',
    '   ',
    '+',
    // Modifiers the grammar does not have.
    'Hyper+T',
    'Super+T',
    'AltGr+T',
    'CommandOrControl+T',
    'Win+T',
    'Shift++',
    '+T',
    'Mod++T',
    // Keys Electron has no name for.
    'Mod+Dead',
    'Mod+Unidentified',
    'Mod+ContextMenu',
    'Mod+Pause',
    'Mod+Clear',
    'Mod+F0',
    'Mod+F25',
    'Mod+F100',
    'Mod+Shift',
    'Shift',
    'Mod',
    // Electron's own names are not the grammar's: the window would never match them.
    'Mod+Left',
    'Mod+Plus',
    'Mod+Esc',
    'Mod+Return',
    'Mod+VolumeUp',
    // Key names are spelled as `KeyboardEvent.key` spells them.
    'Mod+arrowleft',
    'Mod+ENTER',
    'Mod+f6',
    'Mod+pagedown',
    // An accelerator is ASCII only.
    'Mod+é',
    'Mod+ß',
    'Mod+я',
    'Mod+😀',
    // Several alternatives are several combos.
    'Mod+R F5',
    'Mod+T Mod+N',
    // Names every object has.
    'constructor+T',
    '__proto__+T',
    'Mod+constructor',
    'Mod+toString',
    'Mod+__proto__',
    'hasOwnProperty',
  ])('has no accelerator for %j', (combo) => {
    expect(toAccelerator(combo)).toBeNull();
  });

  describe('for the shortcuts of every command', () => {
    const shortcuts = COMMAND_IDS.flatMap((id) =>
      (['windows', 'linux', 'mac'] as const).flatMap((system) =>
        commandKeys(id, system)
          .split(/\s+/)
          .filter(Boolean)
          .map((combo) => [id, system, combo] as const),
      ),
    );

    it('has shortcuts to check on every system', () => {
      for (const system of ['windows', 'linux', 'mac']) {
        expect(shortcuts.filter(([, on]) => on === system).length).toBeGreaterThan(0);
      }
    });

    it.each(shortcuts)('%s on %s: %s is an accelerator Electron reads', (_, system, combo) => {
      const accelerator = toAccelerator(combo);
      expect(accelerator).not.toBeNull();
      expect(isElectronAccelerator(accelerator ?? '')).toBe(true);
      // The menu must ask for the very modifiers the window's own matcher asks for.
      const platform = system === 'mac' ? 'mac' : 'other';
      const parsed = parseShortcut(combo, platform);
      expect(modifiersOf(accelerator ?? '', platform)).toEqual({
        ctrl: parsed.ctrl,
        alt: parsed.alt,
        shift: parsed.shift,
        meta: parsed.meta,
      });
    });
  });
});
