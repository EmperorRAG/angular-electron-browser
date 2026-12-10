/**
 * The questions main puts about extensions, in boxes of the system's, in the plan's Appendix C words to the
 * letter, with the repository's typography (’ and “ ”). The second button, `no`, is the default. Pure.
 *
 * `name` is a manifest's name, which `readManifest` holds to printable ASCII; `client` comes from the endpoint,
 * already cut to letters, digits, spaces and `.-_`; `what` and `action` are Oriel's own words for a vouched
 * request. Each goes in as it is given.
 */
import {
  EXTENSION_PERMISSIONS,
  type ExtensionPermission,
  type ExtensionSwitch,
  STORAGE_PERMISSION_WORDS,
} from '@oriel/contract';
import { originLabel } from '../permissions/origin';
import type { Question } from './types';

/**
 * What each permission lets an extension do, as the question to turn it on and the Extensions page say it. A
 * permission without words here does not compile. The Extensions page holds the same words (P6).
 */
export const PERMISSION_WORDS: { readonly [P in ExtensionPermission]: string } = {
  automation:
    'Open tabs of its own, and see and control them and the tabs you hand it, asking first for each site',
  interface:
    'See and control Oriel’s own window, its menus and pages included, while its own switch is on',
  endpoint: 'Talk with programs on this computer that you let connect',
  // Part C's: the contract holds its words, so that the page says the same.
  storage: STORAGE_PERMISSION_WORDS,
};

/** The words of `permissions`, in the order of `EXTENSION_PERMISSIONS`, joined by `; `. */
export function permissionWords(permissions: readonly ExtensionPermission[]): string {
  return EXTENSION_PERMISSIONS.filter((name) => permissions.includes(name))
    .map((name) => PERMISSION_WORDS[name])
    .join('; ');
}

/** `Turn on “{name}”?`. An extension that asks for no permission may only show its button. */
export function enableQuestion(
  name: string,
  permissions: readonly ExtensionPermission[],
): Question {
  const words = permissionWords(permissions);
  return {
    message: `Turn on “${name}”?`,
    detail: words
      ? `It may: ${words}. It never sees a private window.`
      : 'It may only show a button. It never sees a private window.',
    yes: 'Turn on',
    no: 'Cancel',
  };
}

/** The window switch, or every site. */
export function switchQuestion(name: string, which: ExtensionSwitch): Question {
  return which === 'interface'
    ? {
        message: `Let “${name}” control Oriel’s own window?`,
        detail:
          'It sees every window that is not private as you see it, your history and bookmarks included, ' +
          'and presses and types in it. Pages show only for sites it may use. ' +
          'It can never change what extensions may do.',
        yes: 'Let it',
        no: 'Cancel',
      }
    : {
        message: `Let “${name}” use every site without asking?`,
        detail: 'It then sees and controls any page in its tabs, also where you are signed in.',
        yes: 'Let it',
        no: 'Cancel',
      };
}

/** `Let {name} use {site}?`, with “Remember for this site”. */
export function siteQuestion(name: string, origin: string): Question {
  return {
    message: `Let ${name} use ${originLabel(origin)}?`,
    detail: 'It can then see this site’s pages in its tabs and press and type in them.',
    yes: 'Allow',
    no: 'Don’t allow',
    checkbox: 'Remember for this site',
  };
}

/** `Let a program use the {name} extension?`, with “Don’t ask again until Oriel quits”. */
export function programQuestion(name: string, client: string): Question {
  return {
    message: `Let a program use the ${name} extension?`,
    detail:
      `It calls itself “${client}” (a program can give itself any name). ` +
      `If you allow it, it can use what ${name} may use until it disconnects.`,
    yes: 'Allow',
    no: 'Don’t allow',
    checkbox: 'Don’t ask again until Oriel quits',
  };
}

/** `{name} controls this window. {what}?`, for a vouched request. */
export function vouchedQuestion(name: string, what: string, action: string): Question {
  return {
    message: `${name} controls this window. ${what}?`,
    detail: 'An extension may have pressed this. It happens only if you say so.',
    yes: action,
    no: 'Cancel',
  };
}

/** The longest tab title a question names, in characters. */
export const QUESTION_TITLE_MAX = 80;

/**
 * A page's title as a question names it: its control and format characters dropped (a page cannot break the
 * box's lines or turn its text round), then cut to `QUESTION_TITLE_MAX` characters.
 */
export function questionTitle(title: string): string {
  return [...title.replace(/[\p{Cc}\p{Cf}]/gu, '')].slice(0, QUESTION_TITLE_MAX).join('');
}

/** `Let {name} use this tab?`: the person hands a tab of theirs to an extension (`control:hand-over`). */
export function handOverQuestion(name: string, title: string): Question {
  return {
    message: `Let ${name} use this tab?`,
    detail:
      `It can then see and control “${questionTitle(title)}” where it may use the site, ` +
      'until you take it back.',
    yes: 'Let it',
    no: 'Cancel',
  };
}

/** `Let {name} continue?`: the person lets an extension they stopped control again (`control:allow-again`). */
export function allowAgainQuestion(name: string): Question {
  return {
    message: `Let ${name} continue?`,
    detail: 'You stopped it. It can then control its tabs and windows again, as before.',
    yes: 'Let it',
    no: 'Cancel',
  };
}
