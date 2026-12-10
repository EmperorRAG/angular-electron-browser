/**
 * Chords an extension sends (`Mod+Shift+T`, `Enter`), read in the design system's grammar as the command table's
 * `keys` are: which command a chord is, and the events it becomes. Copy, cut and paste are refused everywhere.
 * Pure.
 *
 * The grammar: modifiers and one key joined by `+`. Modifier names, in any case: `Mod` (Command on macOS, Control
 * elsewhere), `Ctrl`, `Control`, `Alt`, `Option`, `Shift`, `Meta`, `Cmd`, `Command`; each modifier at most once.
 * The key, the last part: one printable ASCII character (a letter in either case names the same key, and a capital
 * does not add Shift), or one of the names of `NAMED_KEYS` in any case. Nothing else is a chord: no white space, no
 * empty part, nothing outside ASCII, nothing over `AUTOMATION_LIMITS.chord` characters. What reaches Electron is
 * only ever a key code and a text from the closed lists below, never the chord's own text.
 *
 * A character that Shift types on a US keyboard (`!`, `{`, `_`, and `Plus` for `+`) holds Shift, named or not:
 * Electron's `sendInputEvent` adds Shift itself to the key it sends for one (`KeyboardCodeFromStr`), so `Mod+!` goes
 * down as `Ctrl+Shift+1`, and the chord says so, for the command it is matched to as for the events it becomes.
 */
import { COMMAND_IDS, type CommandId, commandKeys, type OrielPlatform } from '@oriel/contract';
import { AUTOMATION_LIMITS } from '../../extension-host/api-automation';
import { createKeyMatcher } from '../commands/key-match';
import type { Modifier, ViewInput } from './doors';

export interface Chord {
  /** The key as `KeyboardEvent.key` names it (`a`, `Enter`, `ArrowUp`, `,`), for matching. */
  readonly key: string;
  /** Its place on a US keyboard (`KeyA`, `Comma`, `Enter`), for matching. */
  readonly code: string;
  /** Electron's key code for `sendInputEvent` (an Accelerator key name: `A`, `Enter`, `Up`, `Plus`, `F5`). */
  readonly keyCode: string;
  readonly modifiers: readonly Modifier[];
  /**
   * The character a `char` event types, or null (a named key that types nothing, or a chord with Control, Alt or
   * Meta). Three named keys type: `Space` a space, `Plus` a plus, and `Enter` a carriage return (below).
   */
  readonly text: string | null;
}

export type ChordRefusal = 'invalid' | 'clipboard' | 'too-many';

/** A named key: what `KeyboardEvent.key` and `code` say of it, Electron's name for it, and what it types. */
interface NamedKey {
  readonly key: string;
  readonly code: string;
  readonly keyCode: string;
  readonly types: string | null;
}

const named = (key: string, keyCode = key, code = key, types: string | null = null): NamedKey => ({
  key,
  code,
  keyCode,
  types,
});

/**
 * The names of keys the grammar has, in lower case.
 *
 * Enter types `\r`. A page's form is sent by the `keypress` of a carriage return (Blink's implicit submission reads
 * the key press's character, not its key down), and a text area breaks its line on it; `sendInputEvent` makes no
 * key press of a key down, only of a `char`. Tried in Electron 45.6.1 (macOS, 10 December): `keyDown` and `keyUp`
 * of `Enter` alone sent no form; with a `char` of `\r` between them the form was sent, and Shift with it broke a
 * text area's line. Tab, Backspace, Delete and Escape act on their key down and type nothing.
 */
const NAMED_KEYS: ReadonlyMap<string, NamedKey> = new Map([
  ['enter', named('Enter', 'Enter', 'Enter', '\r')],
  ['return', named('Enter', 'Enter', 'Enter', '\r')],
  ['tab', named('Tab')],
  ['escape', named('Escape')],
  ['esc', named('Escape')],
  ['backspace', named('Backspace')],
  ['delete', named('Delete')],
  ['insert', named('Insert')],
  ['space', named(' ', 'Space', 'Space', ' ')],
  ['arrowup', named('ArrowUp', 'Up')],
  ['arrowdown', named('ArrowDown', 'Down')],
  ['arrowleft', named('ArrowLeft', 'Left')],
  ['arrowright', named('ArrowRight', 'Right')],
  ['up', named('ArrowUp', 'Up')],
  ['down', named('ArrowDown', 'Down')],
  ['left', named('ArrowLeft', 'Left')],
  ['right', named('ArrowRight', 'Right')],
  ['home', named('Home')],
  ['end', named('End')],
  ['pageup', named('PageUp')],
  ['pagedown', named('PageDown')],
  ['plus', named('+', 'Plus', 'Equal', '+')],
  ...Array.from({ length: 24 }, (_, i): [string, NamedKey] => [`f${i + 1}`, named(`F${i + 1}`)]),
]);

/** Each modifier name of the grammar, in lower case; `mod` is the platform's. */
const MODIFIER_NAMES: ReadonlyMap<string, Modifier | 'mod'> = new Map([
  ['mod', 'mod'],
  ['ctrl', 'control'],
  ['control', 'control'],
  ['alt', 'alt'],
  ['option', 'alt'],
  ['shift', 'shift'],
  ['meta', 'meta'],
  ['cmd', 'meta'],
  ['command', 'meta'],
]);

/** The order a chord's modifiers are kept in, whatever order it named them in. */
const MODIFIER_ORDER: readonly Modifier[] = ['shift', 'control', 'alt', 'meta'];

/** Where a US keyboard has each ASCII character that is neither a letter nor a digit (shifted ones included). */
const PUNCTUATION_CODES: ReadonlyMap<string, string> = new Map([
  ['!', 'Digit1'],
  ['@', 'Digit2'],
  ['#', 'Digit3'],
  ['$', 'Digit4'],
  ['%', 'Digit5'],
  ['^', 'Digit6'],
  ['&', 'Digit7'],
  ['*', 'Digit8'],
  ['(', 'Digit9'],
  [')', 'Digit0'],
  ['-', 'Minus'],
  ['_', 'Minus'],
  ['=', 'Equal'],
  ['[', 'BracketLeft'],
  ['{', 'BracketLeft'],
  [']', 'BracketRight'],
  ['}', 'BracketRight'],
  ['\\', 'Backslash'],
  ['|', 'Backslash'],
  [';', 'Semicolon'],
  [':', 'Semicolon'],
  ["'", 'Quote'],
  ['"', 'Quote'],
  [',', 'Comma'],
  ['<', 'Comma'],
  ['.', 'Period'],
  ['>', 'Period'],
  ['/', 'Slash'],
  ['?', 'Slash'],
  ['`', 'Backquote'],
  ['~', 'Backquote'],
]);

/** What Shift types on a US keyboard for a digit or a punctuation key that is not already shifted. */
const SHIFTED: ReadonlyMap<string, string> = new Map([
  ['1', '!'],
  ['2', '@'],
  ['3', '#'],
  ['4', '$'],
  ['5', '%'],
  ['6', '^'],
  ['7', '&'],
  ['8', '*'],
  ['9', '('],
  ['0', ')'],
  ['-', '_'],
  ['=', '+'],
  ['[', '{'],
  [']', '}'],
  ['\\', '|'],
  [';', ':'],
  ["'", '"'],
  [',', '<'],
  ['.', '>'],
  ['/', '?'],
  ['`', '~'],
]);

/** The characters Shift types on a US keyboard: one of them as a key holds Shift. */
const SHIFTED_CHARACTERS: ReadonlySet<string> = new Set(SHIFTED.values());

const ASCII_LETTER = /^[A-Za-z]$/;
const ASCII_DIGIT = /^[0-9]$/;
/**
 * A chord's whole text: visible ASCII only. Checked before any part is read, since a lower-case conversion turns
 * some characters outside ASCII into ASCII letters (the Kelvin sign U+212A into `k`).
 */
const CHORD_TEXT = /^[\x21-\x7e]+$/;

/** The key part of a chord, as a key, or null when it is not one of the grammar's. */
function readKey(part: string): NamedKey | null {
  if (ASCII_LETTER.test(part)) {
    const upper = part.toUpperCase();
    return named(part.toLowerCase(), upper, `Key${upper}`, part.toLowerCase());
  }
  if (ASCII_DIGIT.test(part)) {
    return named(part, part, `Digit${part}`, part);
  }
  // `+` itself cannot be a part (it joins them), and every other visible ASCII character has a place here.
  const code = PUNCTUATION_CODES.get(part);
  if (code !== undefined) {
    return named(part, part, code, part);
  }
  return NAMED_KEYS.get(part.toLowerCase()) ?? null;
}

/** One chord of the grammar, or null when it is not one. */
export function parseChord(text: string, platform: OrielPlatform): Chord | null {
  if (
    typeof text !== 'string' ||
    text.length === 0 ||
    text.length > AUTOMATION_LIMITS.chord ||
    !CHORD_TEXT.test(text)
  ) {
    return null;
  }
  const parts = text.split('+');
  const last = parts.pop();
  if (last === undefined) {
    return null;
  }
  const held = new Set<Modifier>();
  for (const part of parts) {
    const name = MODIFIER_NAMES.get(part.toLowerCase());
    if (name === undefined) {
      return null;
    }
    const modifier = name === 'mod' ? (platform === 'mac' ? 'meta' : 'control') : name;
    if (held.has(modifier)) {
      return null;
    }
    held.add(modifier);
  }
  const key = readKey(last);
  if (key === null) {
    return null;
  }
  // A shifted character holds Shift, as Electron sends it (above).
  if (SHIFTED_CHARACTERS.has(key.key)) {
    held.add('shift');
  }
  const modifiers = MODIFIER_ORDER.filter((modifier) => held.has(modifier));
  const shift = held.has('shift');
  // Only Shift may be held for a key to type; a letter with Shift types its capital.
  const types = !held.has('control') && !held.has('alt') && !held.has('meta');
  // A letter with Shift types its capital, and a digit or punctuation what Shift gives it on a US keyboard, as
  // Electron's key down of it already says (`Shift+1` goes down as `!`); the key is named by what it types, as
  // `KeyboardEvent.key` names it.
  const capital = shift && ASCII_LETTER.test(last);
  const shifted = shift && !capital ? SHIFTED.get(key.key) : undefined;
  const typed = capital
    ? key.types?.toUpperCase()
    : shift && key.types !== null
      ? (shifted ?? key.types)
      : key.types;
  return {
    key: capital ? key.key.toUpperCase() : (shifted ?? key.key),
    code: key.code,
    keyCode: key.keyCode,
    modifiers,
    text: types ? (typed ?? null) : null,
  };
}

const CLIPBOARD_LETTERS: ReadonlySet<string> = new Set(['C', 'X', 'V']);

/**
 * Whether a chord copies, cuts or pastes on some platform or layout: C, X or V held with Control or Meta, whatever
 * else is held; Insert with Shift or Control; Delete with Shift. Read by the key code and by the key's place, so
 * that neither alone lets one through. Stricter than any one platform: `Ctrl+Shift+Delete` counts too.
 */
export function isClipboardChord(chord: Chord): boolean {
  const has = (modifier: Modifier): boolean => chord.modifiers.includes(modifier);
  const keyCode = chord.keyCode.toUpperCase();
  const letter = CLIPBOARD_LETTERS.has(keyCode) || /^Key[CXV]$/.test(chord.code);
  if (letter && (has('control') || has('meta'))) {
    return true;
  }
  const insert = keyCode === 'INSERT' || chord.code === 'Insert';
  if (insert && (has('shift') || has('control'))) {
    return true;
  }
  const del = keyCode === 'DELETE' || chord.code === 'Delete';
  return del && has('shift');
}

/** All or nothing: the first chord that is refused refuses the call, before any key is sent. */
export function readChords(
  texts: readonly string[],
  platform: OrielPlatform,
):
  | { readonly ok: true; readonly chords: readonly Chord[] }
  | { readonly ok: false; readonly why: ChordRefusal; readonly index: number } {
  if (texts.length > AUTOMATION_LIMITS.chords) {
    return { ok: false, why: 'too-many', index: AUTOMATION_LIMITS.chords };
  }
  const chords: Chord[] = [];
  for (const [index, text] of texts.entries()) {
    const chord = parseChord(text, platform);
    if (chord === null) {
      return { ok: false, why: 'invalid', index };
    }
    if (isClipboardChord(chord)) {
      return { ok: false, why: 'clipboard', index };
    }
    chords.push(chord);
  }
  return { ok: true, chords };
}

/**
 * Which command of the table a chord is, read as Oriel reads a person's key (`createKeyMatcher`: Dvorak's rules
 * included), reserved or not. A chord names the character it types, so `Mod+,` is "Settings" and never "Close tab".
 */
export function createChordCommands(
  platform: OrielPlatform,
): (chord: Chord) => CommandId | undefined {
  const match = createKeyMatcher(
    COMMAND_IDS.map((id) => ({ keys: commandKeys(id, platform), value: id })),
    platform === 'mac' ? 'mac' : 'other',
  );
  return (chord) =>
    match({
      type: 'keyDown',
      key: chord.key,
      code: chord.code,
      shift: chord.modifiers.includes('shift'),
      control: chord.modifiers.includes('control'),
      alt: chord.modifiers.includes('alt'),
      meta: chord.modifiers.includes('meta'),
    });
}

/** Every key code `parseChord` can give: a chord that names another did not come from it. */
const KEY_CODES: ReadonlySet<string> = new Set([
  ...[...NAMED_KEYS.values()].map((key) => key.keyCode),
  ...[...PUNCTUATION_CODES.keys()],
  ...'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ',
]);
/** Every text `parseChord` can give. */
const TEXTS = /^[\x20-\x7e\r]$/;

/** On macOS, the editing chords that a synthetic key does nothing for: the page's own methods do them. */
function macEdit(chord: Chord): 'selectAll' | 'undo' | 'redo' | null {
  const modifiers = chord.modifiers.join('+');
  if (chord.keyCode === 'A' && modifiers === 'meta') {
    return 'selectAll';
  }
  if (chord.keyCode === 'Z' && modifiers === 'meta') {
    return 'undo';
  }
  return chord.keyCode === 'Z' && modifiers === 'shift+meta' ? 'redo' : null;
}

/**
 * The events of one chord: keyDown, char (when it types), keyUp; on macOS exactly `Meta+A`, `Meta+Z` and
 * `Meta+Shift+Z` as `edit` (a synthetic Command chord selects and undoes nothing there). Throws for a chord that
 * copies, cuts or pastes, or that `parseChord` could not have given: neither ever becomes an event.
 */
export function chordInputs(chord: Chord, platform: OrielPlatform): readonly ViewInput[] {
  if (
    isClipboardChord(chord) ||
    !KEY_CODES.has(chord.keyCode) ||
    (chord.text !== null && !TEXTS.test(chord.text)) ||
    chord.modifiers.some((modifier) => !MODIFIER_ORDER.includes(modifier))
  ) {
    throw new Error('Not a chord that may be sent.');
  }
  const modifiers = [...chord.modifiers];
  if (platform === 'mac') {
    const command = macEdit(chord);
    if (command !== null) {
      return [{ kind: 'edit', command }];
    }
  }
  return [
    { kind: 'keyDown', keyCode: chord.keyCode, modifiers },
    ...(chord.text === null
      ? []
      : [{ kind: 'char' as const, keyCode: chord.text, modifiers: [...modifiers] }]),
    { kind: 'keyUp', keyCode: chord.keyCode, modifiers: [...modifiers] },
  ];
}
