/**
 * Matches the key presses Electron reports (`before-input-event`) against shortcuts written in the design
 * system's grammar. Pure: it reads the input it is given and nothing else.
 */
import {
  parseShortcuts,
  type OriParsedShortcut,
  type OriPlatform,
} from '../../../projects/oriel-ui/src/lib/shortcut/keys';

/** The part of Electron's `Input` that says which key went down, and with which modifiers. */
export interface KeyInput {
  readonly type: string;
  readonly key: string;
  readonly code: string;
  readonly shift: boolean;
  readonly control: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
}

/**
 * Whether a key press moves keyboard focus to the next or the previous thing in a page: Tab, alone or with
 * Shift. With another modifier Tab is a shortcut (`Ctrl+Tab` changes tab), not a step through the page.
 */
export function movesFocus(input: KeyInput): boolean {
  return (
    input.type === 'keyDown' && input.key === 'Tab' && !input.control && !input.alt && !input.meta
  );
}

/** Where a US keyboard has each punctuation key of the grammar: the `KeyboardEvent.code` of its position. */
const PUNCTUATION_CODES: ReadonlyMap<string, string> = new Map([
  ['[', 'BracketLeft'],
  [']', 'BracketRight'],
  ['=', 'Equal'],
  ['-', 'Minus'],
  [',', 'Comma'],
  ['.', 'Period'],
  ['/', 'Slash'],
  [';', 'Semicolon'],
  ["'", 'Quote'],
  ['`', 'Backquote'],
  ['\\', 'Backslash'],
]);
// Spelled out, not matched with the `i` flag: only these fifty-two characters are ASCII letters.
const ASCII_LETTER = /^[A-Za-z]$/;
const ASCII_DIGIT = /^[0-9]$/;

/**
 * Whether a key press is the shortcut.
 *
 * - Only a key going down matches, and the four modifiers must be exactly those of the shortcut.
 * - The key is compared by what it types, a single character in either case: `Mod+T` is the key that types "t"
 *   on the layout in use.
 * - When that fails and the press typed no ASCII letter or digit, the key is compared by its position (`code`).
 *   That is what makes `Mod+T` work on a Cyrillic layout, `Alt+Mod+I` on macOS (Option turns "i" into a dead key)
 *   and `Mod+0` on AZERTY, where the digits need Shift.
 * - A press that typed an ASCII letter or digit is never compared by position: on Dvorak the key at the position
 *   of T types "y", and it must not close a tab.
 */
export function matchesInput(input: KeyInput, shortcut: OriParsedShortcut): boolean {
  if (
    input.type !== 'keyDown' ||
    input.control !== shortcut.ctrl ||
    input.alt !== shortcut.alt ||
    input.shift !== shortcut.shift ||
    input.meta !== shortcut.meta
  ) {
    return false;
  }
  return (
    keyName(input.key) === keyName(shortcut.key) ||
    (isReadByPosition(input.key) && input.code === codeOf(shortcut.key))
  );
}

/**
 * Builds one matcher for many bindings. `keys` holds alternatives separated by spaces, in the library's grammar.
 *
 * - The matcher answers with the value of the binding a key press matches, as `matchesInput` defines it, or with
 *   `undefined`. Empty `keys` bind nothing.
 * - A binding for the character the press typed comes before one that only shares the key's position: on Dvorak
 *   the comma sits where a US keyboard has W, and `Mod+,` must not be taken for `Mod+W`.
 * - Otherwise the first binding wins.
 *
 * Throws, as `parseShortcut` does, when `keys` names a modifier the grammar does not have.
 */
export function createKeyMatcher<T>(
  bindings: readonly { readonly keys: string; readonly value: T }[],
  platform: OriPlatform,
): (input: KeyInput) => T | undefined {
  const byKey = new Map<string, T>();
  const byCode = new Map<string, T>();
  for (const binding of bindings) {
    for (const shortcut of parseShortcuts(binding.keys, platform)) {
      const modifiers = modifiersId(shortcut.ctrl, shortcut.alt, shortcut.shift, shortcut.meta);
      addFirst(byKey, modifiers + keyName(shortcut.key), binding.value);
      const code = codeOf(shortcut.key);
      if (code !== undefined) {
        addFirst(byCode, modifiers + code, binding.value);
      }
    }
  }
  return (input) => {
    if (input.type !== 'keyDown') {
      return undefined;
    }
    const modifiers = modifiersId(input.control, input.alt, input.shift, input.meta);
    const typed = modifiers + keyName(input.key);
    if (byKey.has(typed)) {
      return byKey.get(typed);
    }
    return isReadByPosition(input.key) ? byCode.get(modifiers + input.code) : undefined;
  };
}

function addFirst<T>(map: Map<string, T>, id: string, value: T): void {
  if (!map.has(id)) {
    map.set(id, value);
  }
}

/** The four modifiers as one prefix for a map key. */
function modifiersId(ctrl: boolean, alt: boolean, shift: boolean, meta: boolean): string {
  return `${ctrl ? 'C' : '-'}${alt ? 'A' : '-'}${shift ? 'S' : '-'}${meta ? 'M' : '-'}:`;
}

/** A key as it is compared: one character in upper case, the space bar by the name the grammar gives it. */
function keyName(key: string): string {
  if (key === ' ') {
    return 'Space';
  }
  return key.length === 1 ? key.toUpperCase() : key;
}

/** A press that typed an ASCII letter or digit says which key it is. Any other may be a layout's doing. */
function isReadByPosition(key: string): boolean {
  return !ASCII_LETTER.test(key) && !ASCII_DIGIT.test(key);
}

/** The position of a shortcut's key on a US keyboard, for the keys that have one character there. */
function codeOf(key: string): string | undefined {
  if (ASCII_LETTER.test(key)) {
    return `Key${key.toUpperCase()}`;
  }
  return ASCII_DIGIT.test(key) ? `Digit${key}` : PUNCTUATION_CODES.get(key);
}
