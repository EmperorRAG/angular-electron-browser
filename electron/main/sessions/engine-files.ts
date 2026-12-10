/**
 * What the hidden views' sessions serve, each at a host of its own: the translation engine's three names at
 * `oriel://engines/`, and the picture reader's three at `oriel://reader/`, all from the engines' folder, and
 * nothing else. Neither handler serves the other's host. No binary is among the names: main reads each one,
 * checks its pin and sends its bytes over the port (`translation/engine-pin.ts`, `pictures/reader-pin.ts`).
 *
 * Pure: the sessions that use these handlers are made in `sessions.ts`.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ORIEL_SCHEME } from '@oriel/contract';
import { engineContentSecurityPolicy } from './csp';

/** The host the engine view's files are served at. No other session serves it, and no tab may load it. */
export const ENGINES_HOST = 'engines';
/** The engine view's page. */
export const ENGINE_PAGE_URL = `${ORIEL_SCHEME}://${ENGINES_HOST}/engine.html`;
/** The host the reader view's files are served at. No other session serves it, and no tab may load it. */
export const READER_HOST = 'reader';
/** The reader view's page. */
export const READER_PAGE_URL = `${ORIEL_SCHEME}://${READER_HOST}/reader.html`;
/**
 * The channel main hands a view its end of the port on, once, after the page has loaded. The reader's view
 * takes it on the same channel, through the same preload.
 */
export { ENGINE_PORT_CHANNEL } from '../../engines/engine-protocol';

const HTML = 'text/html; charset=utf-8';
const SCRIPT = 'text/javascript; charset=utf-8';

/** The names served at `oriel://engines/`, each with its type. */
const ENGINE_FILES: ReadonlyMap<string, string> = new Map([
  ['engine.html', HTML],
  ['engine.js', SCRIPT],
  ['bergamot-translator.js', SCRIPT],
]);

/**
 * The names served at `oriel://reader/`, each with its type: the page, its module, and ONNX Runtime's own
 * script, which the module imports. ONNX Runtime's binary is not served.
 */
const READER_FILES: ReadonlyMap<string, string> = new Map([
  ['reader.html', HTML],
  ['reader.js', SCRIPT],
  ['ort.js', SCRIPT],
]);

export interface EngineFile {
  /** The file's absolute path under the root. */
  readonly file: string;
  readonly type: string;
}

/**
 * The file an `oriel://<host>/…` address names among `names`, or `null` for anything else: another scheme or
 * host, a port, a user, a query, or a path that is not exactly one of the names. `root` must be absolute. The
 * extension host's files are named by the same rules (`extension-files.ts`).
 */
export function resolveServedFile(
  host: string,
  names: ReadonlyMap<string, string>,
  root: string,
  requestUrl: string,
): EngineFile | null {
  if (!URL.canParse(requestUrl)) {
    return null;
  }
  const url = new URL(requestUrl);
  if (
    url.protocol !== `${ORIEL_SCHEME}:` ||
    url.hostname !== host ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== ''
  ) {
    return null;
  }
  // The path as it was written, undecoded: `/engine.html` and nothing that only decodes to it.
  const name = url.pathname.slice(1);
  const type = names.get(name);
  if (!url.pathname.startsWith('/') || type === undefined) {
    return null;
  }
  return { file: path.join(root, name), type };
}

/**
 * The file an `oriel://engines/…` address names, or `null` for anything else: another scheme or host, a port,
 * a user, a query, or a path that is not exactly one of the three names. `root` must be absolute.
 */
export function resolveEngineFile(root: string, requestUrl: string): EngineFile | null {
  return resolveServedFile(ENGINES_HOST, ENGINE_FILES, root, requestUrl);
}

/** The same for `oriel://reader/…` and the reader's three names. `root` must be absolute. */
export function resolveReaderFile(root: string, requestUrl: string): EngineFile | null {
  return resolveServedFile(READER_HOST, READER_FILES, root, requestUrl);
}

/** A refusal: no body, `nosniff`, nothing else. */
export function refused(status: number): Response {
  return new Response(null, { status, headers: { 'x-content-type-options': 'nosniff' } });
}

/**
 * Serves what `resolve` names under `root`, each with its type, `nosniff`, no caching, prefetching of names off
 * and `policy` (the engine's, unless another is given).
 */
export function createHandler(
  resolve: (root: string, requestUrl: string) => EngineFile | null,
  enginesRoot: string,
  read: (file: string) => Promise<Uint8Array>,
  policy: () => string = engineContentSecurityPolicy,
): (request: Request) => Promise<Response> {
  const root = path.resolve(enginesRoot);
  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return refused(405);
    }
    const found = resolve(root, request.url);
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
        'content-security-policy': policy(),
        'cache-control': 'no-store',
        // Prefetching for the page's links stays off, and the page cannot turn it on. Chromium still looks up
        // the host of a `<link rel="dns-prefetch">` whatever this says: no header or directive governs that.
        'x-dns-prefetch-control': 'off',
      },
    });
  };
}

/** Serves the engine's three files under `enginesRoot`, each with its type, `nosniff` and the engine's policy. */
export function createEngineProtocolHandler(
  enginesRoot: string,
  read: (file: string) => Promise<Uint8Array> = readFile,
): (request: Request) => Promise<Response> {
  return createHandler(resolveEngineFile, enginesRoot, read);
}

/**
 * Serves the reader's three files under `enginesRoot`, with the same headers and the same policy as the
 * engine's: its own scripts and the compiling of WebAssembly, no network, no worker.
 */
export function createReaderProtocolHandler(
  enginesRoot: string,
  read: (file: string) => Promise<Uint8Array> = readFile,
): (request: Request) => Promise<Response> {
  return createHandler(resolveReaderFile, enginesRoot, read);
}
