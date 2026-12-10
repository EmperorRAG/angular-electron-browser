/**
 * The questions main puts about extensions, in boxes of the system's, in the plan's Appendix C words to the
 * letter. The second button, `no`, is the default. Pure.
 *
 * Lead commit: the signatures, with stand-ins that say nothing. P1 writes the words.
 */
import type { ExtensionPermission, ExtensionSwitch } from '@oriel/contract';
import type { Question } from './types';

const NOTHING: Question = { message: '', detail: '', yes: '', no: '' };

/** `Turn on "{name}"?`. Lead commit: empty. */
export function enableQuestion(
  name: string,
  permissions: readonly ExtensionPermission[],
): Question {
  void name;
  void permissions;
  return NOTHING;
}

/** The window switch, or every site. Lead commit: empty. */
export function switchQuestion(name: string, which: ExtensionSwitch): Question {
  void name;
  void which;
  return NOTHING;
}

/** `Let {name} use {site}?`, with "Remember for this site". Lead commit: empty. */
export function siteQuestion(name: string, origin: string): Question {
  void name;
  void origin;
  return NOTHING;
}

/** `Let a program use the {name} extension?`, with "Don't ask again until Oriel quits". Lead commit: empty. */
export function programQuestion(name: string, client: string): Question {
  void name;
  void client;
  return NOTHING;
}

/** `{name} controls this window. {what}?`, for a vouched request. Lead commit: empty. */
export function vouchedQuestion(name: string, what: string, action: string): Question {
  void name;
  void what;
  void action;
  return NOTHING;
}
