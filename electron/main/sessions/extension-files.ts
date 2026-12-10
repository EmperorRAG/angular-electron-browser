/**
 * What an extension host's session serves at `oriel://ext-host/`: Oriel's `host.html`, `host.js` and
 * `runtime.js` from `root`, and the extension's own files (`ext/<name>`) from the bytes main checked when the host
 * started, never from disk, each under the host's policy, with `nosniff`, `no-store` and
 * `X-DNS-Prefetch-Control: off`. The host is `ext-host`, never `extension`: that is one letter from the page
 * `oriel://extensions/`.
 *
 * Two policies: the page's (`host.html`, `host.js`), which lets in one worker, `runtime.js`; and the worker's,
 * which lets in none, on `runtime.js` and every `ext/` answer. A worker takes its policy from its own script's
 * answer, so `runtime.js`'s answer is the one that guards the extension's script (`csp.ts`).
 *
 * Pure: the sessions that use this handler are made in `sessions.ts`.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ORIEL_SCHEME } from '@oriel/contract';
import type { ServedFiles } from '../extensions/types';
import {
  EXTENSION_HOST,
  extensionContentSecurityPolicy,
  extensionWorkerContentSecurityPolicy,
} from './csp';
import { refused, resolveServedFile } from './engine-files';

export type { ServedFiles };
// The host's name is spelt once, in `csp.ts`, whose policy names the worker by it.
export { EXTENSION_HOST };

export const EXTENSION_HOST_URL = `${ORIEL_SCHEME}://${EXTENSION_HOST}/host.html`;

const HTML = 'text/html; charset=utf-8';
const SCRIPT = 'text/javascript; charset=utf-8';

/** Oriel's own names at `oriel://ext-host/`, each with its type and its policy. */
const OWN_FILES: ReadonlyMap<string, { readonly type: string; readonly policy: () => string }> =
  new Map([
    ['host.html', { type: HTML, policy: extensionContentSecurityPolicy }],
    ['host.js', { type: SCRIPT, policy: extensionContentSecurityPolicy }],
    // The worker's script: its answer's policy is the worker's, and the only one that guards the extension.
    ['runtime.js', { type: SCRIPT, policy: extensionWorkerContentSecurityPolicy }],
  ]);

/** The types `resolveServedFile` checks Oriel's names against. */
const OWN_TYPES: ReadonlyMap<string, string> = new Map(
  [...OWN_FILES].map(([name, { type }]) => [name, type]),
);

/** The one shape a name of the extension's own files may have: a module at `ext/`, without a folder. */
const EXT_NAME = /^[a-z0-9][a-z0-9_-]{0,58}\.js$/;

/**
 * The extension's names that may be served now, at `ext/<name>`: those of `files` of `EXT_NAME`'s shape. Its
 * manifest, and any name of another shape, are never among them.
 */
function extensionNames(files: ReadonlyMap<string, Uint8Array>): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const name of files.keys()) {
    if (EXT_NAME.test(name)) {
      names.set(`ext/${name}`, SCRIPT);
    }
  }
  return names;
}

/** A file's answer: its bytes, its type, its policy, and the headers every file answer carries. */
function fileAnswer(body: Uint8Array<ArrayBuffer>, type: string, policy: string): Response {
  return new Response(body, {
    headers: {
      'content-type': type,
      'x-content-type-options': 'nosniff',
      'content-security-policy': policy,
      'cache-control': 'no-store',
      // Prefetching for the page's links stays off, and the page cannot turn it on. Chromium still looks up the
      // host of a `<link rel="dns-prefetch">` whatever this says: no header or directive governs that.
      'x-dns-prefetch-control': 'off',
    },
  });
}

/**
 * Serves `oriel://ext-host/`: `host.html`, `host.js` and `runtime.js` from `root`, and `ext/<name>` from the
 * bytes `served()` holds now under that name, copied into the answer; nothing while it holds none. `GET` and
 * `HEAD` only.
 */
export function createExtensionProtocolHandler(
  root: string,
  served: () => ServedFiles | null,
  read: (file: string) => Promise<Uint8Array> = readFile,
): (request: Request) => Promise<Response> {
  const folder = path.resolve(root);
  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return refused(405);
    }
    const own = resolveServedFile(EXTENSION_HOST, OWN_TYPES, folder, request.url);
    if (own !== null) {
      const file = OWN_FILES.get(path.basename(own.file));
      if (file === undefined) {
        return refused(404);
      }
      let body: Uint8Array;
      try {
        body = await read(own.file);
      } catch {
        return refused(404);
      }
      return fileAnswer(new Uint8Array(body), file.type, file.policy());
    }
    const now = served();
    if (now === null) {
      return refused(404);
    }
    // The same rules as for Oriel's names (`resolveServedFile`): no port, user, password or query, and the path
    // exactly `/ext/<name>` as it was written, undecoded. The bytes are those of the set, never a file on disk.
    const found = resolveServedFile(EXTENSION_HOST, extensionNames(now.files), folder, request.url);
    const bytes = found === null ? undefined : now.files.get(path.basename(found.file));
    if (bytes === undefined) {
      return refused(404);
    }
    // A copy: a later change of the served set's arrays changes no answer already made.
    return fileAnswer(new Uint8Array(bytes), SCRIPT, extensionWorkerContentSecurityPolicy());
  };
}
