/**
 * Main's handlers for the `endpoint` namespace of the API table: an extension answers the programs at the
 * endpoint, and ends their connections. Each call reaches only that extension's own clients: the caller's id
 * goes with it, and a client of another extension is `gone` to it. The arguments passed their guards
 * (`api-endpoint.ts`) and the permission check in main's call path before they come here. Pure.
 */
import type { NamespaceHandlers } from '../extensions/types';
import type { Endpoint } from './endpoint';

export function createEndpointApi(deps: {
  readonly endpoint: Pick<Endpoint, 'send' | 'end'>;
}): NamespaceHandlers<'endpoint'> {
  return {
    send: (args, caller) => ({
      ok: true,
      value: deps.endpoint.send(caller.id, args.client, args.data),
    }),
    end: (args, caller) => {
      // The protocol has no reason of its own for an end the extension asked for (plan A.8): `broken`.
      deps.endpoint.end(caller.id, args.client, 'broken');
      return { ok: true, value: null };
    },
  };
}
