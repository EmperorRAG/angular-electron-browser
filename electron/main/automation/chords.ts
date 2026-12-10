/**
 * Chords an extension sends (`Mod+Shift+T`, `Enter`), read in the design system's grammar as the command table's
 * `keys` are: which command a chord is, and the events it becomes. Copy, cut and paste are refused everywhere.
 * Pure.
 *
 * Lead commit: the signatures, with stand-ins that read nothing. U6 writes it.
 */
import type { CommandId, OrielPlatform } from '@oriel/contract';
import type { Modifier, ViewInput } from './doors';

export interface Chord {
  /** The key as `KeyboardEvent.key` names it (`a`, `Enter`, `ArrowUp`, `,`), for matching. */
  readonly key: string;
  /** Its place on a US keyboard (`KeyA`, `Comma`, `Enter`), for matching. */
  readonly code: string;
  /** Electron's key code for `sendInputEvent` (an Accelerator key name: `A`, `Enter`, `Up`, `Plus`, `F5`). */
  readonly keyCode: string;
  readonly modifiers: readonly Modifier[];
  /** The character a `char` event types, or null (a named key, or a chord with Control, Alt or Meta). */
  readonly text: string | null;
}

export type ChordRefusal = 'invalid' | 'clipboard' | 'too-many';

/** Lead commit: none. */
export function parseChord(text: string, platform: OrielPlatform): Chord | null {
  void text;
  void platform;
  return null;
}

/** All or nothing: the first chord that is refused refuses the call, before any key is sent. Lead commit: refuses. */
export function readChords(
  texts: readonly string[],
  platform: OrielPlatform,
):
  | { readonly ok: true; readonly chords: readonly Chord[] }
  | { readonly ok: false; readonly why: ChordRefusal; readonly index: number } {
  void texts;
  void platform;
  return { ok: false, why: 'invalid', index: 0 };
}

/** Lead commit: every chord counts as one, so that nothing is sent. */
export function isClipboardChord(chord: Chord): boolean {
  void chord;
  return true;
}

/** Which command of the table a chord is, read as Oriel reads a person's key. Lead commit: none. */
export function createChordCommands(
  platform: OrielPlatform,
): (chord: Chord) => CommandId | undefined {
  void platform;
  return () => undefined;
}

/** The events of one chord: keyDown, char (when it types), keyUp; on macOS the editing chords as `edit`. Lead commit: none. */
export function chordInputs(chord: Chord, platform: OrielPlatform): readonly ViewInput[] {
  void chord;
  void platform;
  return [];
}
