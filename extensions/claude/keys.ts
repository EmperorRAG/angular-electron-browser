/**
 * Key names as models write them for Claude in Chrome and xdotool (`ctrl+a`, `Return`, `Page_Down`), turned into
 * Oriel's chords (`Ctrl+A`, `Enter`, `PageDown`: modifiers and one `KeyboardEvent.key` name joined by `+`). Copy,
 * cut and paste are refused here as well as in main.
 *
 * Pure: imports nothing.
 */

/** `AUTOMATION_LIMITS.chords` and `.chord`. */
export const KEY_LIMITS = { chords: 50, chord: 40, modifiers: 40 } as const;

type ChordModifier = 'Ctrl' | 'Alt' | 'Shift' | 'Meta';
/** The order a chord's modifiers are written in. */
const MODIFIER_ORDER: readonly ChordModifier[] = ['Ctrl', 'Alt', 'Shift', 'Meta'];

const MODIFIERS: ReadonlyMap<string, ChordModifier> = new Map([
  ['ctrl', 'Ctrl'],
  ['control', 'Ctrl'],
  ['shift', 'Shift'],
  ['alt', 'Alt'],
  ['option', 'Alt'],
  ['cmd', 'Meta'],
  ['command', 'Meta'],
  ['meta', 'Meta'],
  ['super', 'Meta'],
  ['win', 'Meta'],
  ['windows', 'Meta'],
]);

/** Named keys, by their name in lower case. */
const NAMED: ReadonlyMap<string, string> = new Map([
  ['return', 'Enter'],
  ['enter', 'Enter'],
  ['kp_enter', 'Enter'],
  ['tab', 'Tab'],
  ['escape', 'Escape'],
  ['esc', 'Escape'],
  ['backspace', 'Backspace'],
  ['delete', 'Delete'],
  ['del', 'Delete'],
  ['insert', 'Insert'],
  ['space', 'Space'],
  ['up', 'ArrowUp'],
  ['down', 'ArrowDown'],
  ['left', 'ArrowLeft'],
  ['right', 'ArrowRight'],
  ['arrowup', 'ArrowUp'],
  ['arrowdown', 'ArrowDown'],
  ['arrowleft', 'ArrowLeft'],
  ['arrowright', 'ArrowRight'],
  ['home', 'Home'],
  ['end', 'End'],
  ['page_up', 'PageUp'],
  ['prior', 'PageUp'],
  ['pageup', 'PageUp'],
  ['page_down', 'PageDown'],
  ['next', 'PageDown'],
  ['pagedown', 'PageDown'],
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
]);

const FUNCTION_KEY = /^f([1-9]|1\d|2[0-4])$/i;
/** One character that prints: no control, no format character, no white space. */
const PRINTABLE = /^[^\p{C}\p{Z}]$/u;

export const CLIPBOARD_REFUSED =
  'Copy, cut and paste are not available to Claude in Oriel. Type text with the type action instead.';

export type ChordsRead =
  | { readonly chords: readonly string[] }
  /** `not-allowed` for copy, cut or paste; `arguments` for a name that is not known or a limit passed. */
  | { readonly refused: string; readonly code: 'not-allowed' | 'arguments' };

interface Chord {
  readonly modifiers: ReadonlySet<ChordModifier>;
  readonly key: string;
}

function keyOf(name: string, modified: boolean): string | null {
  const named = NAMED.get(name.toLowerCase());
  if (named !== undefined) {
    return named;
  }
  if (FUNCTION_KEY.test(name)) {
    return name.toUpperCase();
  }
  if ([...name].length === 1 && PRINTABLE.test(name)) {
    // As the library's grammar reads a combo: a letter under a modifier is its capital.
    return modified ? name.toUpperCase() : name;
  }
  return null;
}

/** One chord as a model wrote it (`ctrl+shift+t`, `ctrl++`), or null when it is not one. */
function chordOf(written: string): Chord | null {
  const parts = written.split('+');
  // `ctrl++` and a lone `+`: an empty last part (after an empty one) is the plus key itself.
  if (parts.length >= 2 && parts.at(-1) === '' && parts.at(-2) === '') {
    parts.splice(-2, 2, '+');
  }
  const name = parts.pop() ?? '';
  const modifiers = new Set<ChordModifier>();
  for (const part of parts) {
    const modifier = MODIFIERS.get(part.toLowerCase());
    if (modifier === undefined) {
      return null;
    }
    modifiers.add(modifier);
  }
  if (name === '') {
    return null;
  }
  const key = keyOf(name, modifiers.size > 0);
  return key === null ? null : { modifiers, key };
}

/** Whether the chord copies, cuts or pastes. */
function isClipboard(chord: Chord): boolean {
  const ctrlOrMeta = chord.modifiers.has('Ctrl') || chord.modifiers.has('Meta');
  const letter = chord.key.toLowerCase();
  if (ctrlOrMeta && (letter === 'c' || letter === 'x' || letter === 'v')) {
    return true;
  }
  if (chord.key === 'Insert' && (chord.modifiers.has('Shift') || chord.modifiers.has('Ctrl'))) {
    return true;
  }
  return chord.key === 'Delete' && chord.modifiers.has('Shift');
}

function written(chord: Chord): string {
  return [...MODIFIER_ORDER.filter((modifier) => chord.modifiers.has(modifier)), chord.key].join(
    '+',
  );
}

/** A model's text of chords, separated by spaces, as Oriel's chords; or why it is refused. */
export function chordsOf(text: string): ChordsRead {
  const each = text.split(' ').filter((part) => part !== '');
  if (each.length === 0) {
    return { refused: 'No key was given.', code: 'arguments' };
  }
  if (each.length > KEY_LIMITS.chords) {
    return {
      refused: `At most ${KEY_LIMITS.chords} chords are sent at once; ${each.length} were given.`,
      code: 'arguments',
    };
  }
  const chords: Chord[] = [];
  for (const part of each) {
    if (part.length > KEY_LIMITS.chord) {
      return {
        refused: `A chord holds at most ${KEY_LIMITS.chord} characters; one holds ${part.length}.`,
        code: 'arguments',
      };
    }
    const chord = chordOf(part);
    if (chord === null) {
      return {
        refused: `${JSON.stringify(part)} is not a key Oriel knows. Write keys as Return, Tab, Escape, BackSpace, Delete, Up, Page_Down, F5, a single character, or modifiers (ctrl, shift, alt, cmd) and a key joined by +.`,
        code: 'arguments',
      };
    }
    chords.push(chord);
  }
  if (chords.some(isClipboard)) {
    return { refused: CLIPBOARD_REFUSED, code: 'not-allowed' };
  }
  return { chords: chords.map(written) };
}

/** A.7's pointer modifiers. */
export type PointerModifier = 'shift' | 'control' | 'alt' | 'meta';

const POINTER_MODIFIER: Readonly<Record<ChordModifier, PointerModifier>> = {
  Ctrl: 'control',
  Alt: 'alt',
  Shift: 'shift',
  Meta: 'meta',
};

/** The `modifiers` argument of a click or a scroll (`ctrl+shift`), as A.7's modifiers; or null when a name is not one. */
export function modifiersOf(text: string): readonly PointerModifier[] | null {
  const found = new Set<ChordModifier>();
  for (const part of text.split('+')) {
    const modifier = MODIFIERS.get(part.trim().toLowerCase());
    if (modifier === undefined) {
      return null;
    }
    found.add(modifier);
  }
  return MODIFIER_ORDER.filter((modifier) => found.has(modifier)).map(
    (modifier) => POINTER_MODIFIER[modifier],
  );
}
