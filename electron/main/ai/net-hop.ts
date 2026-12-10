/**
 * The one request `model-download.ts` makes at a time, on Electron's network: it follows no redirect (the download
 * holds each hop to its rule and asks for the next itself), sends and keeps no cookie, uses no cache, and names
 * itself as its identity says (`hop-identity.ts`: Chrome's name for models and picture readers, Oriel's own for
 * language files). Each identity's session is its own and lives in memory: nothing of a download is kept, and
 * nothing of the person's browsing, or of the other identity's downloads, goes along.
 *
 * Thin on purpose: the rules are in `download-rules.ts`, and the end-to-end test is this file's test.
 */
import { type IncomingMessage, net, type Session, session } from 'electron';
import { on } from 'node:events';
import { type HopIdentity, inMemory } from './hop-identity';
import type { Hop, HopAnswer } from './model-download';

/** Chunks of a body waiting to be written before the network is asked to wait. */
const WAITING_CHUNKS = 64;

const NO_BODY: AsyncIterable<Uint8Array> = {
  [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true, value: undefined }) }),
};

/**
 * The download's session: no page ever runs in it, and it may be asked for nothing. Its partition is never
 * `persist:`, so it is held in memory and gone when the browser quits.
 */
function downloadSession(identity: HopIdentity): Session {
  if (!inMemory(identity.partition)) {
    throw new Error('A download’s session is held in memory.');
  }
  const own = session.fromPartition(identity.partition, { cache: false });
  own.setUserAgent(identity.userAgent(own.getUserAgent()));
  own.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  own.setPermissionCheckHandler(() => false);
  return own;
}

/** A header as one string. Electron gives some as lists. */
function headerIn(
  headers: Readonly<Record<string, string | readonly string[]>>,
  name: string,
): string | null {
  const value = headers[name];
  if (value === undefined) {
    return null;
  }
  return typeof value === 'string' ? value : value.join(', ');
}

/**
 * The body of an answer, chunk by chunk. It ends when the answer does, also when its request was aborted (a body
 * that ends early is one the download asks again for), and throws when the connection fails. Electron's message is
 * a readable stream, so when the disk falls behind the network is asked to wait.
 */
async function* chunksOf(response: IncomingMessage): AsyncGenerator<Uint8Array> {
  for await (const event of on(response, 'data', {
    close: ['end', 'aborted'],
    highWaterMark: WAITING_CHUNKS,
  })) {
    const [chunk]: readonly unknown[] = event;
    if (chunk instanceof Uint8Array) {
      yield chunk;
    }
  }
}

/**
 * Makes the hop for `identity`. The session is made with the first request: nothing is set up for a download
 * nobody asks for.
 */
export function createNetHop(identity: HopIdentity): Hop {
  let own: Session | undefined;
  return (url, { headers, signal }) =>
    new Promise<HopAnswer>((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      own ??= downloadSession(identity);
      const request = net.request({
        url,
        method: 'GET',
        session: own,
        redirect: 'manual',
        credentials: 'omit',
        useSessionCookies: false,
        cache: 'no-store',
      });
      for (const [name, value] of Object.entries(headers)) {
        request.setHeader(name, value);
      }
      let answered = false;
      const abort = (): void => {
        try {
          request.abort();
        } catch {
          // Over already.
        }
      };
      signal.addEventListener('abort', abort, { once: true });
      request.on('redirect', (status, _method, redirectUrl, responseHeaders) => {
        answered = true;
        // Not followed: not calling `followRedirect` cancels it. The download asks the next address itself.
        abort();
        resolve({
          status,
          header: (name) =>
            headerIn(responseHeaders, name) ?? (name === 'location' ? redirectUrl : null),
          body: NO_BODY,
          cancel: () => undefined,
        });
      });
      request.on('response', (response) => {
        answered = true;
        // An error nobody listens for would be thrown in the main process. The body's reader hears it too.
        response.on('error', () => undefined);
        resolve({
          status: response.statusCode,
          header: (name) => headerIn(response.headers, name),
          body: chunksOf(response),
          cancel: abort,
        });
      });
      request.on('error', (error) => {
        if (!answered) {
          reject(error);
        }
      });
      request.on('abort', () => {
        if (!answered) {
          reject(new Error('The request was aborted.'));
        }
      });
      request.end();
    });
}
