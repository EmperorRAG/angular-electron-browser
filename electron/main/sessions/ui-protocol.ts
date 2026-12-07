import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ORIEL_SCHEME, UI_HOST } from '@oriel/contract';
import { NONCE_PLACEHOLDER, uiContentSecurityPolicy } from './csp';

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

/**
 * The file under `root` that an `oriel://chrome/…` address names, or `null` when the address is not the window
 * UI's or points outside `root`. `root` must be absolute.
 */
export function resolveUiFile(root: string, requestUrl: string): string | null {
  if (!URL.canParse(requestUrl)) {
    return null;
  }
  const url = new URL(requestUrl);
  if (url.protocol !== `${ORIEL_SCHEME}:` || url.hostname !== UI_HOST) {
    return null;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (pathname.includes('\0')) {
    return null;
  }
  const file = path.resolve(root, pathname === '/' ? 'index.html' : `.${pathname}`);
  return file.startsWith(root + path.sep) ? file : null;
}

function refused(status: number): Response {
  return new Response(null, { status, headers: { 'x-content-type-options': 'nosniff' } });
}

/** Serves the built window UI. Every HTML response gets a fresh nonce in its policy and in its markup. */
export function createUiProtocolHandler(uiRoot: string): (request: Request) => Promise<Response> {
  const root = path.resolve(uiRoot);
  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return refused(405);
    }
    const file = resolveUiFile(root, request.url);
    const type = file ? TYPES[path.extname(file).toLowerCase()] : undefined;
    if (!file || !type) {
      return refused(404);
    }
    let body: Buffer<ArrayBuffer>;
    try {
      body = await readFile(file);
    } catch {
      return refused(404);
    }
    const headers: Record<string, string> = {
      'content-type': type,
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    };
    if (!type.startsWith('text/html')) {
      return new Response(body, { headers });
    }
    const nonce = randomBytes(18).toString('base64');
    headers['content-security-policy'] = uiContentSecurityPolicy(nonce);
    return new Response(body.toString('utf8').replaceAll(NONCE_PLACEHOLDER, nonce), { headers });
  };
}
