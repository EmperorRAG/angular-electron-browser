/**
 * The endpoint's protocol (plan A.8): lines of JSON over a Unix socket in a folder of mode 0700 (a named pipe on
 * Windows), never TCP. Each side proves by HMAC that it holds the token of `<userData>/oriel/endpoint.json`; the
 * token never crosses the socket. Imports nothing: the bridge shares this file.
 */

export const ENDPOINT_LIMITS = {
  helloLine: 4_096,
  inLine: 1_048_576,
  outLine: 8_388_608,
  outQueue: 16_777_216,
  helloMs: 10_000,
  perExtension: 4,
  clients: 8,
  name: 64,
  session: 32,
  pauseAfterNoMs: 30_000,
} as const;

export type FromClient =
  | {
      t: 'hello';
      v: 1;
      extension: string;
      client: { name: string; version: string };
      session: string;
      nonce: string;
      proof: string;
    }
  | { t: 'msg'; data: unknown }
  | { t: 'bye' };

export type FromOriel =
  | { t: 'welcome'; v: 1; nonce: string }
  | { t: 'ok'; client: string; proof: string }
  | {
      t: 'refused';
      reason: 'version' | 'token' | 'extension' | 'person' | 'busy' | 'full' | 'paused';
    }
  | { t: 'msg'; data: unknown }
  | {
      t: 'end';
      reason: 'extension-off' | 'host-ended' | 'quitting' | 'too-large' | 'slow-reader' | 'broken';
    };

/** proof = base64url(HMAC-SHA256(token, `${label}\n${serverNonce}\n${clientNonce}`)): the token never crosses the socket. */
export const PROOF = {
  client: 'oriel-endpoint/1/client',
  server: 'oriel-endpoint/1/server',
} as const;

/** <userData>/oriel/endpoint.json, mode 0600, written whole by rename, new each run, removed at quit. */
export interface Rendezvous {
  v: 1;
  pid: number;
  path: string;
  token: string;
  since: string;
  packaged: boolean;
  version: string;
}
