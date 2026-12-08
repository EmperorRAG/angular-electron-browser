/**
 * The design system writes shortcuts in its own grammar (`projects/oriel-ui/src/lib/shortcut/keys.ts`); the
 * application menu needs them as Electron accelerators. Pure: this module only translates the text.
 *
 * Electron's names are the ones its parser knows (`shell/common/keyboard_util.cc`, Electron 45): they are matched
 * in any case, and an accelerator may hold ASCII only.
 */

/** The grammar's modifiers, in lower case, and Electron's name for each. The aliases are those of `parseShortcut`. */
const MODIFIERS: ReadonlyMap<string, string> = new Map([
  // `Mod` stays the one name for "Command on macOS, Control elsewhere": Electron settles it on each platform.
  ['mod', 'CommandOrControl'],
  ['control', 'Control'],
  ['ctrl', 'Control'],
  ['alt', 'Alt'],
  ['option', 'Alt'],
  ['shift', 'Shift'],
  // Electron's `Meta` is Command on macOS and the Windows key elsewhere, as `metaKey` is. Its `Command` does
  // nothing off macOS.
  ['meta', 'Meta'],
  ['cmd', 'Meta'],
  ['command', 'Meta'],
]);

/** Keys the grammar names as `KeyboardEvent.key` does, and Electron's name for each. */
const NAMED_KEYS: ReadonlyMap<string, string> = new Map([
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
]);

const FUNCTION_KEY = /^F(?:[1-9]|1\d|2[0-4])$/;
/** Every ASCII character that prints, the space aside: Electron takes each of them as a key. */
const PRINTABLE_ASCII = /^[!-~]$/;

/**
 * The Electron accelerator for one combo in the design system's grammar, or `null` when Electron has no name for
 * it.
 *
 * - Modifiers take the aliases of `parseShortcut`, in any case, and keep their order: `Mod` becomes
 *   `CommandOrControl`, `Ctrl` `Control`, `Option` `Alt`, and `Cmd` `Meta`.
 * - A key is one printable ASCII character (a letter in upper case) or a `KeyboardEvent.key` name, spelled as the
 *   grammar spells it: `ArrowLeft` becomes `Left`. A combo that ends with `+` means the plus key, `Plus`.
 * - Anything else gives `null` and never throws: no combo, an unknown modifier or key, a key outside ASCII, or
 *   several alternatives at once.
 */
export function toAccelerator(combo: string): string | null {
  const parts = combo.split('+').map((part) => part.trim());
  const last = parts.pop();
  if (!combo.trim() || last === undefined) {
    return null;
  }
  // As in `parseShortcut`, an empty last part is the plus key itself ("Mod+").
  const key = keyName(last || '+');
  if (key === null) {
    return null;
  }
  const names: string[] = [];
  for (const part of parts) {
    const name = MODIFIERS.get(part.toLowerCase());
    if (name === undefined) {
      return null;
    }
    if (!names.includes(name)) {
      names.push(name);
    }
  }
  return [...names, key].join('+');
}

/** Electron's name for one key of the grammar, or `null` when it has none. */
function keyName(key: string): string | null {
  if (key === '+') {
    return 'Plus'; // "+" separates the parts of an accelerator, so the key has a name
  }
  if (PRINTABLE_ASCII.test(key)) {
    return key.toUpperCase();
  }
  return FUNCTION_KEY.test(key) ? key : (NAMED_KEYS.get(key) ?? null);
}
