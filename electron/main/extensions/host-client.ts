/**
 * Main's client of one extension's host (plan A.4, A.6), after `engine-client.ts`: it never trusts a message.
 * Every message is read through `isFromHost` and measured; a host that breaks the protocol is ended and marked
 * broken for the run.
 *
 * Lead commit: the signature, and a client that sends nothing. P3 writes it.
 */
import type { HostClient, HostLink } from './types';

/** What a client is made from. P3 gives it the rest (the start, the handlers, the clock). */
export interface HostClientDeps {
  readonly link: HostLink;
}

export function createHostClient(deps: HostClientDeps): HostClient {
  void deps;
  return {
    event: () => 'busy',
    hold: () => () => undefined,
    end: () => undefined,
  };
}
