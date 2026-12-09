/**
 * What the engine view's session serves at `oriel://engines/`: three fixed names from the engines' folder, and
 * nothing else. The binary is not among them: main reads it, checks its pin and sends its bytes over the port
 * (`translation/engine-pin.ts`).
 *
 * Pure: the session that uses this handler is made in `sessions.ts`.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ORIEL_SCHEME } from '@oriel/contract';
import { engineContentSecurityPolicy } from './csp';

/** The host the engine view's files are served at. No other session serves it, and no tab may load it. */
export const ENGINES_HOST = 'engines';
/** The engine view's page. */
export const ENGINE_PAGE_URL = `${ORIEL_SCHEME}://${ENGINES_HOST}/engine.html`;
/** The channel main hands the view its end of the port on, once, after the page has loaded. */
export { ENGINE_PORT_CHANNEL } from '../../engines/engine-protocol';

/** The names served, each with its type. */
const ENGINE_FILES: ReadonlyMap<string, string> = new Map([
  ['engine.html', 'text/html; charset=utf-8'],
  ['engine.js', 'text/javascript; charset=utf-8'],
  ['bergamot-translator.js', 'text/javascript; charset=utf-8'],
]);

export interface EngineFile {
  /** The file's absolute path under the root. */
  readonly file: string;
  readonly type: string;
}

/**
 * The file an `oriel://engines/…` address names, or `null` for anything else: another scheme or host, a port,
 * a user, a query, or a path that is not exactly one of the three names. `root` must be absolute.
 */
export function resolveEngineFile(root: string, requestUrl: string): EngineFile | null {
  if (!URL.canParse(requestUrl)) {
    return null;
  }
  const url = new URL(requestUrl);
  if (
    url.protocol !== `${ORIEL_SCHEME}:` ||
    url.hostname !== ENGINES_HOST ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== ''
  ) {
    return null;
  }
  // The path as it was written, undecoded: `/engine.html` and nothing that only decodes to it.
  const name = url.pathname.slice(1);
  const type = ENGINE_FILES.get(name);
  if (!url.pathname.startsWith('/') || type === undefined) {
    return null;
  }
  return { file: path.join(root, name), type };
}

function refused(status: number): Response {
  return new Response(null, { status, headers: { 'x-content-type-options': 'nosniff' } });
}

/** Serves the three files under `enginesRoot`, each with its type, `nosniff` and the engine's policy. */
export function createEngineProtocolHandler(
  enginesRoot: string,
  read: (file: string) => Promise<Uint8Array> = readFile,
): (request: Request) => Promise<Response> {
  const root = path.resolve(enginesRoot);
  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return refused(405);
    }
    const found = resolveEngineFile(root, request.url);
    if (found === null) {
      return refused(404);
    }
    let body: Uint8Array;
    try {
      body = await read(found.file);
    } catch {
      return refused(404);
    }
    return new Response(new Uint8Array(body), {
      headers: {
        'content-type': found.type,
        'x-content-type-options': 'nosniff',
        'content-security-policy': engineContentSecurityPolicy(),
        'cache-control': 'no-store',
      },
    });
  };
}
