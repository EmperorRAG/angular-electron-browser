import {
  type AuthenticationResponseDetails,
  type AuthInfo,
  app as electronApp,
  type Event,
  type WebContents,
} from 'electron';
import type { PromptAnswers, PromptQueue, TabOwner } from '../services';

/** A listener of Electron's `login` event. */
export type LoginListener = (
  event: Event,
  contents: WebContents | null,
  details: AuthenticationResponseDetails,
  authInfo: AuthInfo,
  callback: (username?: string, password?: string) => void,
) => void;

export interface SignInDeps {
  readonly prompts: PromptQueue;
  /** The tab a page belongs to. A challenge from anything that is not a tab is cancelled. */
  readonly ownerOf: (contents: WebContents) => TabOwner | undefined;
  /** Where the `login` event comes from. Default: Electron's `app`. */
  readonly app?: { on(event: 'login', listener: LoginListener): unknown };
}

type SignIn = PromptAnswers['signIn'];

const MAX_REALM_LENGTH = 200;

/**
 * A realm is the server's own words, and the prompt shows them. Characters that draw nothing or turn the text
 * around are taken out and a long realm is cut: it may name the place, it may not rewrite the prompt.
 */
function shownRealm(realm: string): string {
  const plain = realm
    .replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return [...plain].slice(0, MAX_REALM_LENGTH).join('');
}

/**
 * Answers a server's or a proxy's request for a user name and password by asking the person. Only a tab is
 * answered: a challenge from anything else is left alone, and Electron then cancels it.
 */
export function watchSignIn(deps: SignInDeps): void {
  const source = deps.app ?? electronApp;
  /** For each tab, the question at the end of its line: the next one waits for it, so a tab asks one at a time. */
  const lines = new Map<string, Promise<unknown>>();
  /** The questions that are open or in line, by tab and challenge. The same challenge again shares the answer. */
  const asked = new Map<string, Promise<SignIn | null>>();

  function answerTo(
    contents: WebContents,
    tab: TabOwner,
    authInfo: AuthInfo,
  ): Promise<SignIn | null> {
    const { isProxy, scheme, host, port, realm } = authInfo;
    const key = JSON.stringify([tab.tabId, isProxy, scheme, host, port, realm]);
    const same = asked.get(key);
    if (same) {
      return same;
    }
    const before = lines.get(tab.tabId) ?? Promise.resolve();
    const mine: Promise<SignIn | null> = before
      .then(() => {
        // While it stood in line the tab may have closed or gone to another page: nobody is left to ask for.
        const now = deps.ownerOf(contents);
        return now?.tabId === tab.tabId && now.url === tab.url
          ? deps.prompts.ask<'signIn'>({
              kind: 'signIn',
              tabId: tab.tabId,
              host: `${host}:${port}`,
              realm: shownRealm(realm),
              proxy: isProxy,
            })
          : null;
      })
      .catch(() => null)
      .finally(() => {
        asked.delete(key);
        if (lines.get(tab.tabId) === mine) {
          lines.delete(tab.tabId);
        }
      });
    asked.set(key, mine);
    lines.set(tab.tabId, mine);
    return mine;
  }

  source.on('login', (event, contents, _details, authInfo, callback) => {
    const tab = contents ? deps.ownerOf(contents) : undefined;
    if (!contents || !tab) {
      return;
    }
    event.preventDefault();
    // Once taken, a challenge is answered whatever happens: a request left unanswered would hang its page.
    void Promise.resolve()
      .then(() => answerTo(contents, tab, authInfo))
      .catch(() => null)
      .then((answer) => {
        try {
          // Without a name and a password the challenge is cancelled, and the page gets the server's refusal.
          if (answer) {
            callback(answer.username, answer.password);
          } else {
            callback();
          }
        } catch {
          // The request went away with its page.
        }
      });
  });
}
