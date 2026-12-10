/**
 * What each request and command that may be `vouched` or `leaves` (`contract/person-only.ts`) is called in the
 * question main puts to the person while an extension controls the window: P1's `vouchedQuestion(name, what,
 * action)`, whose message is `{name} controls this window. {what}?` and whose first button is `{action}`. Pure.
 *
 * Appendix C has no words for these: they are U2's defaults, in sentence case, with the typographic apostrophe.
 */
import type { CommandId, InvokeArg, InvokeChannel } from '@oriel/contract';

export interface VouchWords {
  /** What the request does, as a question without its question mark: `Clear browsing data`. */
  readonly what: string;
  /** The first button: what pressing it does. */
  readonly action: string;
}

/** The words of every request that `reachOf` can class `vouched` or `leaves`. */
export const VOUCH_WORDS: Partial<Readonly<Record<InvokeChannel, VouchWords>>> = {
  'prompt:permission': { what: 'Allow what the site asked for', action: 'Allow' },
  'prompt:sign-in': { what: 'Sign in to the site', action: 'Sign in' },
  'prompt:external': { what: 'Open another app', action: 'Open' },
  'permissions:set': { what: 'Change a site’s permissions', action: 'Change' },
  'permissions:clear': { what: 'Reset site permissions', action: 'Reset' },
  'site:clear-data': { what: 'Delete a site’s data', action: 'Delete' },
  'data:clear': { what: 'Clear browsing data', action: 'Clear' },
  'history:remove': { what: 'Remove pages from your history', action: 'Remove' },
  'nav:proceed': { what: 'Go on to a site whose certificate is not valid', action: 'Go on' },
  'settings:reset': { what: 'Reset all settings', action: 'Reset' },
  'settings:set': { what: 'Change your settings', action: 'Change' },
  'ai:download': { what: 'Download a language model', action: 'Download' },
  'ai:remove': { what: 'Remove a language model', action: 'Remove' },
  'languages:download': { what: 'Download a language for translation', action: 'Download' },
  'languages:remove': { what: 'Remove a language', action: 'Remove' },
  'readers:download': { what: 'Download a picture reader', action: 'Download' },
  'readers:remove': { what: 'Remove a picture reader', action: 'Remove' },
  // `free` in the table: its handler vouches only when the press would fetch files (`vouch` in `register.ts`).
  'pictures:translate': { what: 'Download files to translate pictures', action: 'Download' },
  'downloads:open': { what: 'Open a downloaded file', action: 'Open' },
  'downloads:show': { what: 'Show a downloaded file in its folder', action: 'Show' },
};

/** The words of every command that `reachOfCommand` can class `vouched` or `leaves`. */
export const COMMAND_WORDS: Partial<Readonly<Record<CommandId, VouchWords>>> = {
  'app.quit': { what: 'Quit Oriel', action: 'Quit' },
  'window.close': { what: 'Close this window', action: 'Close' },
  'view.devtools': { what: 'Open the developer tools', action: 'Open' },
  'page.print': { what: 'Print the page', action: 'Print' },
  'view.fullscreen': { what: 'Show the window on the whole screen', action: 'Full screen' },
};

/**
 * Words for a request that has none in the table: one that a later change classes without adding its words. It
 * still asks, in words that promise nothing; `vouch-words.spec.ts` fails for any such request of the contract.
 */
export const FALLBACK_WORDS: VouchWords = { what: 'Go on with what was pressed', action: 'Go on' };

export function vouchWords<K extends InvokeChannel>(channel: K, arg: InvokeArg<K>): VouchWords {
  // Every request of one channel is called the same: the argument says which site, which file, which setting,
  // and none of that is put in the question (it is the page's or the extension's text, not Oriel's).
  void arg;
  return VOUCH_WORDS[channel] ?? FALLBACK_WORDS;
}

export function commandWords(id: CommandId): VouchWords {
  return COMMAND_WORDS[id] ?? FALLBACK_WORDS;
}
