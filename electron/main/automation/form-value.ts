/**
 * `setValue` (plan A.7): one fixed function of Oriel's, run on a field with `Runtime.callFunctionOn`; a file
 * input is refused. Pure: the protocol comes in as a door.
 *
 * Lead commit: the signatures, with stand-ins that change nothing. U5 writes it.
 */
import type { ProtocolDoor, UiMethod } from './doors';
import type { RefEntry } from './refs';

/** The source of one fixed function of Oriel's, `function (value) { … }`. Lead commit: one that does nothing. */
export const FORM_VALUE_FUNCTION = 'function (value) { return null; }';

export type FormValueAnswer =
  | { readonly ok: true; readonly value: string | boolean }
  | { readonly ok: false; readonly why: 'file' | 'not-a-field' | 'disabled' | 'no-option' };

/** Lead commit: nothing passes. */
export function readFormAnswer(value: unknown): FormValueAnswer | null {
  void value;
  return null;
}

/** Lead commit: `gone`. */
export function setFormValue(
  protocol: ProtocolDoor<UiMethod>,
  entry: RefEntry,
  value: string | number | boolean,
  ms: number,
): Promise<FormValueAnswer | 'gone'> {
  void protocol;
  void entry;
  void value;
  void ms;
  return Promise.resolve('gone');
}
