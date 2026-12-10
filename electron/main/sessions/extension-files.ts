/**
 * What an extension host's session serves at `oriel://ext-host/`: Oriel's `host.html`, `host.js` and
 * `runtime.js` from `root`, and the extension's own files (`ext/<name>`) from the bytes main checked when the host
 * started, never from disk, each under the host's policy, with `nosniff`, `no-store` and
 * `X-DNS-Prefetch-Control: off`. The host is `ext-host`, never `extension`: that is one letter from the page
 * `oriel://extensions/`.
 *
 * Lead commit: the names and the signature, with a handler that serves nothing. P4 writes it.
 */
import { ORIEL_SCHEME } from '@oriel/contract';
import type { ServedFiles } from '../extensions/types';

export type { ServedFiles };

export const EXTENSION_HOST = 'ext-host';
export const EXTENSION_HOST_URL = `${ORIEL_SCHEME}://${EXTENSION_HOST}/host.html`;

/** Lead commit: 404 for everything. */
export function createExtensionProtocolHandler(
  root: string,
  served: () => ServedFiles | null,
  read?: (file: string) => Promise<Uint8Array>,
): (request: Request) => Promise<Response> {
  void root;
  void served;
  void read;
  return () =>
    Promise.resolve(
      new Response(null, { status: 404, headers: { 'x-content-type-options': 'nosniff' } }),
    );
}
