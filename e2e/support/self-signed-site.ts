import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

/**
 * A site on https://127.0.0.1 whose certificate vouches for itself, so no browser trusts it: what a person meets
 * on a router, a test server, or a connection that someone sits in the middle of.
 */
export interface SelfSignedSite {
  /** `127.0.0.1:<port>`. */
  readonly host: string;
  /** Its front page: `https://127.0.0.1:<port>/`. Every path answers with the same small page. */
  readonly url: string;
  /** How many requests the site has answered. A browser that stops at the certificate sends none. */
  requests(): number;
  /** From now on the same address shows another certificate, as it would if another server answered there. */
  renew(): Promise<void>;
  close(): Promise<void>;
}

const PAGE =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Behind the warning</title></head>' +
  '<body><h1>Behind the warning</h1></body></html>';

/** A new key and a certificate signed with it, made by the `openssl` every runner has. Good for two days. */
function selfSigned(folder: string, name: string): { key: Buffer; cert: Buffer } {
  const key = path.join(folder, `${name}.key`);
  const cert = path.join(folder, `${name}.crt`);
  execFileSync(
    'openssl',
    [
      ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2'],
      ...['-keyout', key, '-out', cert],
      ...['-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'],
    ],
    { stdio: 'pipe' },
  );
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

function listen(
  folder: string,
  name: string,
  port: number,
  onRequest: () => void,
): Promise<https.Server> {
  const server = https.createServer(selfSigned(folder, name), (_request, response) => {
    onRequest();
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject).listen(port, '127.0.0.1', () => resolve(server));
  });
}

function stop(server: https.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    // A browser keeps its connections open: without this the server would wait for them.
    server.closeAllConnections();
  });
}

export async function startSelfSignedSite(): Promise<SelfSignedSite> {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'oriel-certificate-'));
  let made = 0;
  let answered = 0;
  const count = (): void => {
    answered += 1;
  };
  let server = await listen(folder, `site-${++made}`, 0, count);
  const { port } = server.address() as AddressInfo;
  const host = `127.0.0.1:${port}`;

  return {
    host,
    url: `https://${host}/`,
    requests: () => answered,
    async renew() {
      // A new server, not a new certificate on the old one: nothing of an earlier connection can be taken up
      // again, so the browser has to look at the new certificate.
      await stop(server);
      server = await listen(folder, `site-${++made}`, port, count);
    },
    async close() {
      await stop(server);
      await rm(folder, { recursive: true, force: true });
    },
  };
}
