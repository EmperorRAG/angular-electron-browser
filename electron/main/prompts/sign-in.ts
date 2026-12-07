import type { WebContents } from 'electron';
import type { PromptQueue, TabOwner } from '../services';

export interface SignInDeps {
  readonly prompts: PromptQueue;
  /** The tab a page belongs to. A challenge from anything that is not a tab is cancelled. */
  readonly ownerOf: (contents: WebContents) => TabOwner | undefined;
}

/**
 * Answers a server's or a proxy's request for a user name and password by asking the person. Not built yet:
 * every such request is cancelled, which is what Electron does when nobody listens.
 */
export function watchSignIn(_deps: SignInDeps): void {
  // Nothing yet.
}
