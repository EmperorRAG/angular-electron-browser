import {
  type ExtensionItem,
  type ExtensionPermission,
  type ExtensionStatus,
  type ExtensionsState,
  type ExtensionSwitch,
  STORAGE_PERMISSION_WORDS,
} from '@oriel/contract';
import { DAMAGED_WORDS, ORIGIN_WORDS } from './folder-words';

/**
 * The words of the Extensions page (`oriel://extensions`), apart from Angular so that each is proved word for word.
 * The plan's Appendix C holds most of them; the few it does not are this page's own, and say no more than the
 * slice does.
 */

/** The page's lead, under its title. */
export const INTRO =
  'Extensions add to what Oriel does. Each runs apart from your pages and does only what you let it.';

/** Why this window may change no extension, as the slice's `locked` says. */
export const LOCKED: Readonly<Record<NonNullable<ExtensionsState['locked']>, string>> = {
  private:
    'This is a private window. Extensions are changed in another window, and none of them sees this one.',
  controlled:
    'An extension controls this window. Only you can change extensions: press Stop, or use another window.',
};

/** What each permission lets an extension do, in the order the manifest names them. */
export const PERMISSION_WORDS: Readonly<Record<ExtensionPermission, string>> = {
  automation:
    'Open tabs of its own, and see and control them and the tabs you hand it, asking first for each site',
  interface:
    'See and control Oriel’s own window, its menus and pages included, while its own switch is on',
  endpoint: 'Talk with programs on this computer that you let connect',
  storage: STORAGE_PERMISSION_WORDS,
};

/** The label of each of an extension's own switches. */
export const SWITCH_LABELS: Readonly<Record<ExtensionSwitch, string>> = {
  interface: 'Let it control Oriel’s own window',
  'every-site': 'Use every site without asking',
};

/** The lead of the list of what an extension may do. */
export const MAY = 'It may:';

/** What an extension without permissions may do. */
export const ONLY_A_BUTTON = 'It may only show a button.';

/** The button that starts an extension again once Oriel has stopped it. */
export const START_AGAIN = 'Start again';

/** The button that forgets the sites the person chose for an extension. */
export const FORGET_SITES = 'Forget them';

/** Where an extension came from. */
export function originWords(origin: ExtensionItem['origin']): string {
  return ORIGIN_WORDS[origin];
}

/** An extension's version and who made it, as its manifest says. */
export function metaWords(item: Pick<ExtensionItem, 'version' | 'author'>): string {
  return `Version ${item.version}, by ${item.author}`;
}

/** The label of the switch that turns an extension on and off. */
export function turnOnLabel(name: string): string {
  return `Turn on ${name}`;
}

/** What is announced once main has turned an extension on or off at the person's word. */
export function turnedWords(name: string, on: boolean): string {
  return on ? `${name} is on.` : `${name} is off.`;
}

/** What an extension's status line says, and whether "Start again" goes with it. */
export interface StatusWords {
  readonly text: string;
  readonly again: boolean;
}

/**
 * The words of each status. Exhaustive: a status the contract gains (part C's `damaged`) fails to compile here
 * until it has words of its own.
 */
export function statusWords(status: ExtensionStatus): StatusWords {
  switch (status.kind) {
    case 'off':
      return { text: 'Off', again: false };
    case 'idle':
      return { text: 'On. It starts when it is needed.', again: false };
    case 'starting':
      return { text: 'Starting…', again: false };
    case 'running':
      return { text: 'Running', again: false };
    case 'waiting':
      return { text: 'It stopped. Oriel starts it again when it is needed.', again: false };
    case 'stopped':
      return { text: `It stopped ${status.deaths} times in 10 minutes.`, again: true };
    case 'broken':
      switch (status.why) {
        case 'message':
          return {
            text: 'Oriel stopped it: it sent a message no extension may send.',
            again: true,
          };
        case 'flood':
          return { text: 'Oriel stopped it: it sent too many messages.', again: true };
        case 'start':
          return { text: 'Oriel stopped it: it did not start within 30 seconds.', again: true };
        case 'script':
          return { text: 'Its script failed as it started.', again: true };
      }
    // Part C's: only loading it again, or Remove, mends it, so there is no "Start again".
    case 'damaged':
      return { text: DAMAGED_WORDS, again: false };
  }
}

/** What the sites line says of the sites the person chose for an extension, or nothing when there are none. */
export function sitesWords(sites: number): string | null {
  if (sites <= 0) {
    return null;
  }
  return sites === 1 ? 'It may use 1 site you chose.' : `It may use ${sites} sites you chose.`;
}
