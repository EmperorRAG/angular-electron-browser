/**
 * Main's client of one extension's host (plan A.4, A.6), after `engine-client.ts`: it never trusts a message.
 * Every message is read through `isFromHost` and measured; a host that breaks the protocol is ended and marked
 * broken for the run.
 *
 * Lead commit: the signature, and a client that opens nothing and sends nothing. P3 writes it.
 */
import type { HostClient, HostClientDeps } from './types';

export type { HostClientDeps };

export function createHostClient(deps: HostClientDeps): HostClient {
  void deps;
  return {
    event: () => 'busy',
    hold: () => () => undefined,
    end: () => undefined,
  };
}
