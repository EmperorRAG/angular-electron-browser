// The fetch against servers of the spec's own on 127.0.0.1 (port 0), under the tests' rule. No spec reaches the
// network: a host name is answered by a look-up of the spec's, and a request for `https:` is made as plain
// `http:` to the spec's server, with the fetch's own look-up and options otherwise untouched.
import type { LookupAddress } from 'node:dns';
import { once } from 'node:events';
import {
  type ClientRequest,
  createServer,
  type IncomingHttpHeaders,
  request as httpRequest,
  type Server,
} from 'node:http';
import type { RequestOptions } from 'node:https';
import { type AddressInfo, createServer as createNetServer, type Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MAX_PICTURE_BYTES } from '../../../engines/reader-protocol';
import type { Timers } from '../../ipc/throttle';
import { createPictureFetch, type PictureFetchDeps } from './picture-fetch';
import { PICTURE_FETCH_MS } from './picture-rules';
import type { Fetched } from './types';

const TESTS = { loopbackHttp: true };
const REAL = { loopbackHttp: false };
const AWAY = 'https://pictures.example.org/a.png';

/** A PNG of `length` bytes whose header says `width` by `height`. */
function pngBody(width: number, height: number, length = 64): Uint8Array {
  const bytes = new Uint8Array(Math.max(length, 24));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}
const PNG = pngBody(640, 480, 5000);

// ---------------------------------------------------------------------------------------------------------
// Servers of the spec's own.

const servers: (Server | ReturnType<typeof createNetServer>)[] = [];
const sockets = new Set<Socket>();

afterEach(async () => {
  for (const socket of sockets) socket.destroy();
  sockets.clear();
  await Promise.all(
    servers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))),
  );
});

interface Seen {
  readonly url: string;
  readonly headers: IncomingHttpHeaders;
}

interface Site {
  readonly origin: string;
  readonly port: number;
  readonly seen: Seen[];
  /** Resolves when a connection to the site has closed, for each connection in turn. */
  readonly closed: Promise<void>[];
}

async function listen(
  server: Server | ReturnType<typeof createNetServer>,
): Promise<Pick<Site, 'origin' | 'port' | 'closed'>> {
  const closed: Promise<void>[] = [];
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    closed.push(new Promise((done) => socket.on('close', () => done())));
  });
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, port, closed };
}

type Handler = Parameters<typeof createServer>[1];

async function serve(handle: NonNullable<Handler>): Promise<Site> {
  const seen: Seen[] = [];
  const server = createServer((request, response) => {
    seen.push({ url: request.url ?? '', headers: request.headers });
    handle(request, response);
  });
  return { ...(await listen(server)), seen };
}

/** A server that writes `answer` as it is, bytes and all, once a request has come, and closes. */
async function serveRaw(answer: Uint8Array): Promise<Site> {
  const server = createNetServer((socket) => {
    socket.once('data', () => socket.end(answer));
  });
  return { ...(await listen(server)), seen: [] };
}

const picture =
  (body: Uint8Array = PNG, headers: Record<string, string | number> = {}): NonNullable<Handler> =>
  (_request, response) => {
    response.writeHead(200, { 'content-type': 'image/png', ...headers });
    response.end(body);
  };

// ---------------------------------------------------------------------------------------------------------
// The fetch's dependencies.

/** Timers that run only when the spec says. */
function manualTimers() {
  const waiting = new Map<number, { readonly run: () => void; readonly ms: number }>();
  let next = 1;
  let made = 0;
  const timers: Timers = {
    now: () => 0,
    setTimeout: (run, ms) => {
      made++;
      waiting.set(next, { run, ms });
      return next++;
    },
    clearTimeout: (handle) => {
      waiting.delete(handle as number);
    },
  };
  return {
    timers,
    waiting,
    made: () => made,
    fire: (): void => {
      for (const [handle, { run }] of [...waiting]) {
        waiting.delete(handle);
        run();
      }
    },
  };
}

const deps = (over: Partial<PictureFetchDeps> = {}): PictureFetchDeps => ({
  rule: TESTS,
  direct: () => Promise.resolve(true),
  userAgent: 'Oriel test agent',
  ...over,
});

const live = (): AbortSignal => new AbortController().signal;

const addresses = (...list: string[]): (() => Promise<LookupAddress[]>) =>
  vi.fn(() =>
    Promise.resolve(list.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))),
  );

/** Requests for `https:` made as plain `http:` to `site`, with everything else the fetch gave. */
const toSite =
  (site: Pick<Site, 'port'>, over: Partial<RequestOptions> = {}, seen: RequestOptions[] = []) =>
  (options: RequestOptions): ClientRequest => {
    seen.push(options);
    return httpRequest({ ...options, protocol: 'http:', port: site.port, ...over });
  };

async function until(done: () => boolean): Promise<void> {
  for (let tries = 0; !done(); tries++) {
    if (tries > 500) throw new Error('Waited too long.');
    await new Promise((wait) => setTimeout(wait, 10));
  }
}

const refused = (why: string): Fetched => ({ ok: false, why }) as Fetched;

// ---------------------------------------------------------------------------------------------------------

describe('createPictureFetch', () => {
  describe('a picture that may be fetched', () => {
    it('comes back with its kind and its own copy of the bytes', async () => {
      const site = await serve(picture());
      const got = await createPictureFetch(deps())(`${site.origin}/a.png`, null, live());
      expect(got.ok).toBe(true);
      if (!got.ok) return;
      expect(got.picture.mime).toBe('image/png');
      expect(Buffer.from(got.picture.bytes).equals(Buffer.from(PNG))).toBe(true);
      // A buffer of its own: nothing else of main goes along when the bytes are posted to the reader.
      expect(got.picture.bytes.byteOffset).toBe(0);
      expect(got.picture.bytes.buffer.byteLength).toBe(PNG.length);
    });

    it('takes the kind from the bytes, not from what the server says it is', async () => {
      const site = await serve(picture(PNG, { 'content-type': 'text/html' }));
      const got = await createPictureFetch(deps())(`${site.origin}/a.png`, null, live());
      expect(got.ok && got.picture.mime).toBe('image/png');
    });

    it('sends the tabs user agent, asks for a picture without encoding, says it is one of another site, and nothing else', async () => {
      const site = await serve(picture());
      await createPictureFetch(deps())(`${site.origin}/a.png?x=1#part`, null, live());
      const [first] = site.seen;
      expect(first?.url).toBe('/a.png?x=1');
      expect(first?.headers).toEqual({
        'user-agent': 'Oriel test agent',
        accept: 'image/*',
        'accept-encoding': 'identity',
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'no-cors',
        'sec-fetch-dest': 'image',
        host: `127.0.0.1:${site.port}`,
        connection: 'close',
      });
    });

    it('reads an answer that allows other sites, or says nothing of them', async () => {
      const answers: Record<string, string>[] = [
        { 'cross-origin-resource-policy': 'cross-origin' },
        {},
      ];
      for (const headers of answers) {
        const site = await serve(picture(PNG, headers));
        const got = await createPictureFetch(deps())(`${site.origin}/a.png`, null, live());
        expect(got.ok, JSON.stringify(headers)).toBe(true);
      }
    });

    it('refuses an answer whose resource policy keeps other sites out, or that Oriel does not know', async () => {
      for (const policy of ['same-origin', 'same-site', 'Same-Site', 'nobody', '']) {
        const site = await serve(picture(PNG, { 'cross-origin-resource-policy': policy }));
        const got = await createPictureFetch(deps())(`${site.origin}/a.png`, null, live());
        expect(got, policy).toEqual(refused('status'));
      }
    });

    it('sends a referrer only when one is given, without its credentials and fragment', async () => {
      const site = await serve(picture());
      const fetch = createPictureFetch(deps());
      await fetch(`${site.origin}/a.png`, 'https://user:pw@site.example/page?p=1#top', live());
      await fetch(`${site.origin}/a.png`, 'javascript:alert(1)', live());
      expect(site.seen[0]?.headers.referer).toBe('https://site.example/page?p=1');
      expect(site.seen[1]?.headers.referer).toBeUndefined();
      expect(site.seen.every(({ headers }) => headers.cookie === undefined)).toBe(true);
    });

    it('clears its deadline when it is done', async () => {
      const site = await serve(picture());
      const clock = manualTimers();
      await createPictureFetch(deps({ timers: clock.timers }))(
        `${site.origin}/a.png`,
        null,
        live(),
      );
      expect(clock.made()).toBe(1);
      expect(clock.waiting.size).toBe(0);
    });
  });

  describe('the address', () => {
    it('is refused before anything is asked when Oriel does not fetch it', async () => {
      const request = vi.fn<(options: RequestOptions) => ClientRequest>();
      const lookup = addresses('8.8.8.8');
      const direct = vi.fn(() => Promise.resolve(true));
      const fetch = createPictureFetch(deps({ rule: REAL, request, lookup, direct }));
      for (const url of [
        'http://pictures.example.org/a.png',
        'https://10.0.0.1/a.png',
        'https://[::1]/a.png',
        'https://nas.local/a.png',
        'https://user:pw@pictures.example.org/a.png',
        'https://pictures.example.org:8443/a.png',
        'file:///etc/hosts',
        'http://127.0.0.1:1/a.png',
        'not an address',
      ]) {
        expect(await fetch(url, null, live()), url).toEqual(refused('address'));
      }
      expect(direct).not.toHaveBeenCalled();
      expect(lookup).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
    });

    it('is not fetched where the system sends it through a proxy, nor where that cannot be told', async () => {
      const request = vi.fn<(options: RequestOptions) => ClientRequest>();
      const lookup = addresses('8.8.8.8');
      for (const direct of [
        vi.fn(() => Promise.resolve(false)),
        vi.fn(() => Promise.reject(new Error('No session.'))),
        vi.fn((): Promise<boolean> => {
          throw new Error('No session.');
        }),
      ]) {
        const fetch = createPictureFetch(deps({ rule: REAL, request, lookup, direct }));
        expect(await fetch(AWAY, null, live())).toEqual(refused('proxy'));
        expect(direct).toHaveBeenCalledWith(AWAY);
      }
      expect(lookup).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
    });
  });

  describe('the host', () => {
    it('is refused, and nothing connected to, when it names a private address among public ones', async () => {
      const request = vi.fn<(options: RequestOptions) => ClientRequest>();
      for (const found of [
        ['93.184.216.34', '10.0.0.1'],
        ['10.0.0.1', '93.184.216.34'],
        ['2606:4700::1111', 'fd00::1'],
        ['::ffff:192.168.0.1'],
        ['64:ff9b::a00:1'],
        ['2002:c0a8:101::1'],
        ['169.254.169.254'],
        ['127.0.0.1'],
        [],
      ]) {
        const lookup = addresses(...found);
        const fetch = createPictureFetch(deps({ rule: REAL, request, lookup }));
        expect(await fetch(AWAY, null, live()), found.join()).toEqual(refused('private'));
        expect(lookup).toHaveBeenCalledWith('pictures.example.org');
      }
      expect(request).not.toHaveBeenCalled();
    });

    it('is connected to at the first checked address alone, by a look-up that answers only that', async () => {
      const site = await serve(picture());
      const given: RequestOptions[] = [];
      const fetch = createPictureFetch(
        deps({ lookup: addresses('127.0.0.1', '127.0.0.2'), request: toSite(site, {}, given) }),
      );
      expect((await fetch(AWAY, null, live())).ok).toBe(true);
      const [options] = given;
      // The name stays the host's: for the Host header, and for TLS's name and certificate.
      expect(site.seen[0]?.headers.host).toBe(`pictures.example.org:${site.port}`);
      expect(options).toMatchObject({
        protocol: 'https:',
        host: 'pictures.example.org',
        path: '/a.png',
        method: 'GET',
        agent: false,
        minVersion: 'TLSv1.2',
      });
      // Said, so that `NODE_TLS_REJECT_UNAUTHORIZED=0` in the environment cannot turn the check off.
      expect(options?.rejectUnauthorized).toBe(true);
      expect(options?.servername).toBeUndefined();
      expect(options?.auth).toBeUndefined();
      expect(options?.ca).toBeUndefined();

      const pinned = options?.lookup;
      expect(pinned).toBeTypeOf('function');
      const answer = (hostname: string, asked: { all?: boolean; family?: number }) =>
        new Promise((resolve) =>
          pinned?.(hostname, asked, (error, address, family) =>
            resolve({ error: error?.code ?? null, address, family }),
          ),
        );
      expect(await answer('pictures.example.org', { all: true })).toEqual({
        error: null,
        address: [{ address: '127.0.0.1', family: 4 }],
        family: undefined,
      });
      expect(await answer('pictures.example.org', {})).toEqual({
        error: null,
        address: '127.0.0.1',
        family: 4,
      });
      expect(await answer('pictures.example.org', { family: 6 })).toEqual({
        error: null,
        address: '127.0.0.1',
        family: 4,
      });
      expect(await answer('elsewhere.example.org', { all: true })).toMatchObject({
        error: 'ENOTFOUND',
      });
    });

    for (const autoSelectFamily of [true, false]) {
      it(`connects whether Node asks its look-up for all addresses or for one (${autoSelectFamily ? 'all' : 'one'})`, async () => {
        const site = await serve(picture());
        const asked: { hostname: string; all: boolean }[] = [];
        const request = (options: RequestOptions): ClientRequest =>
          httpRequest({
            ...options,
            protocol: 'http:',
            port: site.port,
            // Not in the types of `http.request`'s options, but passed on to the connection.
            ...{ autoSelectFamily },
            lookup: (hostname, lookupOptions, callback) => {
              asked.push({ hostname, all: lookupOptions.all === true });
              options.lookup?.(hostname, lookupOptions, callback);
            },
          });
        const fetch = createPictureFetch(deps({ lookup: addresses('127.0.0.1'), request }));
        expect((await fetch(AWAY, null, live())).ok).toBe(true);
        expect(asked).toEqual([{ hostname: 'pictures.example.org', all: autoSelectFamily }]);
      });
    }

    it('is refused when the answer came from another address than the one checked', async () => {
      const site = await serve(picture());
      // The request goes round the fetch's own look-up, to 127.0.0.1, while the address checked was ::1.
      const request = toSite(site, { host: '127.0.0.1', lookup: undefined });
      const fetch = createPictureFetch(deps({ lookup: addresses('::1'), request }));
      expect(await fetch(AWAY, null, live())).toEqual(refused('private'));
    });
  });

  describe('a redirect', () => {
    const hops = (): Promise<Site> =>
      serve((request, response) => {
        const left = Number(/^\/hop\/(\d+)$/.exec(request.url ?? '')?.[1] ?? 0);
        if (left > 0) {
          response.writeHead(302, { location: `/hop/${left - 1}` });
          response.end('moved');
        } else {
          picture()(request, response);
        }
      });

    it('is followed up to five times, each hop held to the rules and asked about the proxy', async () => {
      const site = await hops();
      const direct = vi.fn((_url: string) => Promise.resolve(true));
      const clock = manualTimers();
      const fetch = createPictureFetch(deps({ direct, timers: clock.timers }));
      expect((await fetch(`${site.origin}/hop/5`, null, live())).ok).toBe(true);
      expect(site.seen.map(({ url }) => url)).toEqual([
        '/hop/5',
        '/hop/4',
        '/hop/3',
        '/hop/2',
        '/hop/1',
        '/hop/0',
      ]);
      expect(direct.mock.calls.map(([url]) => url)).toEqual(
        site.seen.map(({ url }) => `${site.origin}${url}`),
      );
      // One deadline over all of them.
      expect(clock.made()).toBe(1);
    });

    it('says on every hop that it is a picture of another site', async () => {
      const site = await hops();
      await createPictureFetch(deps())(`${site.origin}/hop/1`, null, live());
      expect(site.seen).toHaveLength(2);
      for (const { headers } of site.seen) {
        expect(headers).toMatchObject({
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'no-cors',
          'sec-fetch-dest': 'image',
        });
      }
    });

    it('is not followed when its answer keeps other sites out', async () => {
      for (const policy of ['same-origin', 'same-site']) {
        const site = await serve((request, response) => {
          if (request.url === '/a') {
            response.writeHead(302, {
              location: '/a.png',
              'cross-origin-resource-policy': policy,
            });
            response.end();
          } else {
            picture()(request, response);
          }
        });
        const got = await createPictureFetch(deps())(`${site.origin}/a`, null, live());
        expect(got, policy).toEqual(refused('status'));
        expect(site.seen.map(({ url }) => url)).toEqual(['/a']);
      }
    });

    it('is not followed a sixth time', async () => {
      const site = await hops();
      const got = await createPictureFetch(deps())(`${site.origin}/hop/6`, null, live());
      expect(got).toEqual(refused('address'));
      expect(site.seen).toHaveLength(6);
    });

    it('is not followed to a host that names a private address', async () => {
      const site = await serve((_request, response) => {
        response.writeHead(307, { location: 'https://intranet.example.org/a.png' });
        response.end();
      });
      const lookup = addresses('10.1.2.3');
      const got = await createPictureFetch(deps({ lookup }))(`${site.origin}/away`, null, live());
      expect(got).toEqual(refused('private'));
      expect(lookup).toHaveBeenCalledWith('intranet.example.org');
      expect(site.seen).toHaveLength(1);
    });

    it('is not followed where the system would send its target through a proxy', async () => {
      const site = await serve((_request, response) => {
        response.writeHead(301, { location: AWAY });
        response.end();
      });
      const direct = vi.fn((url: string) => Promise.resolve(url !== AWAY));
      const lookup = addresses('8.8.8.8');
      const got = await createPictureFetch(deps({ direct, lookup }))(
        `${site.origin}/a`,
        null,
        live(),
      );
      expect(got).toEqual(refused('proxy'));
      expect(lookup).not.toHaveBeenCalled();
    });

    it("is not followed to another port than the scheme's own", async () => {
      const site = await serve((_request, response) => {
        response.writeHead(302, { location: 'https://pictures.example.org:25/a.png' });
        response.end();
      });
      const ports: unknown[] = [];
      const request = (options: RequestOptions): ClientRequest => {
        ports.push(options.port);
        return httpRequest(options);
      };
      const lookup = addresses('8.8.8.8');
      const got = await createPictureFetch(deps({ lookup, request }))(
        `${site.origin}/a`,
        null,
        live(),
      );
      expect(got).toEqual(refused('address'));
      expect(ports).toEqual([site.port]);
      expect(lookup).not.toHaveBeenCalled();
    });

    it('is not followed without a location, or to an address Oriel does not fetch', async () => {
      for (const location of [
        null,
        'http://192.168.1.10/a.png',
        'http://pictures.example.org/a.png',
        'file:///etc/hosts',
        'https://router.lan/a.png',
      ]) {
        const site = await serve((_request, response) => {
          response.writeHead(302, location === null ? {} : { location });
          response.end();
        });
        const got = await createPictureFetch(deps())(`${site.origin}/a`, null, live());
        expect(got, String(location)).toEqual(refused('address'));
      }
    });
  });

  describe('the answer', () => {
    it('is refused unless its status is 200', async () => {
      for (const status of [204, 206, 304, 401, 403, 404, 410, 500]) {
        const site = await serve((_request, response) => {
          response.writeHead(status);
          response.end(status === 204 || status === 304 ? undefined : PNG);
        });
        const got = await createPictureFetch(deps())(`${site.origin}/a.png`, null, live());
        expect(got, String(status)).toEqual(refused('status'));
      }
    });

    it('is refused with a content-encoding, which was not asked for', async () => {
      const site = await serve(picture(PNG, { 'content-encoding': 'gzip' }));
      const got = await createPictureFetch(deps())(`${site.origin}/a.png`, null, live());
      expect(got).toEqual(refused('type'));
    });

    it('is refused before its body when its content-length is over the limit', async () => {
      const site = await serve((_request, response) => {
        response.writeHead(200, { 'content-length': MAX_PICTURE_BYTES + 1 });
        // Nothing is sent, and the answer is never ended: the fetch does not wait for it.
        response.write(PNG.slice(0, 33));
      });
      const got = await createPictureFetch(deps())(`${site.origin}/a.png`, null, live());
      expect(got).toEqual(refused('size'));
      await site.closed[0];
    });

    it('is cut at its content-length when that says less than the server sends', async () => {
      const head = new TextEncoder().encode(
        'HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: 40\r\nConnection: close\r\n\r\n',
      );
      const site = await serveRaw(Uint8Array.from([...head, ...pngBody(32, 32, 400)]));
      const got = await createPictureFetch(deps())(`${site.origin}/a.png`, null, live());
      expect(got.ok && got.picture.bytes.length).toBe(40);
    });

    it('is refused when its content-length says more than the server sends', async () => {
      const head = new TextEncoder().encode(
        'HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: 1000\r\nConnection: close\r\n\r\n',
      );
      const site = await serveRaw(Uint8Array.from([...head, ...pngBody(32, 32, 400)]));
      const got = await createPictureFetch(deps())(`${site.origin}/a.png`, null, live());
      expect(got).toEqual(refused('network'));
    });

    it('is read to the limit and no further, whatever no header said', async () => {
      const whole = pngBody(100, 100, MAX_PICTURE_BYTES);
      const over = pngBody(100, 100, MAX_PICTURE_BYTES + 1);
      const site = await serve((request, response) => {
        // Chunked: no content-length to go by.
        response.writeHead(200, { 'content-type': 'image/png' });
        const body = request.url === '/over.png' ? over : whole;
        for (let at = 0; at < body.length; at += 1024 * 1024) {
          response.write(body.subarray(at, at + 1024 * 1024));
        }
        response.end();
      });
      const fetch = createPictureFetch(deps());
      const got = await fetch(`${site.origin}/whole.png`, null, live());
      expect(got.ok && got.picture.bytes.length).toBe(MAX_PICTURE_BYTES);
      expect(await fetch(`${site.origin}/over.png`, null, live())).toEqual(refused('size'));
    });

    it('is refused when its bytes are no picture Oriel reads, whatever type it claims', async () => {
      const text = (value: string): Uint8Array => new TextEncoder().encode(value);
      for (const body of [
        text('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"/>'),
        text('<!doctype html><title>Sign in</title>'),
        text('{"account": "secret"}'),
        Uint8Array.from([0, 0, 0, 28, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0, 0, 0, 0]),
        new Uint8Array(0),
      ]) {
        const site = await serve(picture(body));
        const got = await createPictureFetch(deps())(`${site.origin}/a.png`, null, live());
        expect(got).toEqual(refused('type'));
      }
    });

    it('is refused when its header says a size over the reader limits', async () => {
      for (const body of [pngBody(8_193, 10), pngBody(4_001, 4_000)]) {
        const site = await serve(picture(body));
        const got = await createPictureFetch(deps())(`${site.origin}/a.png`, null, live());
        expect(got).toEqual(refused('size'));
      }
    });

    it('is not read past its first 256 KiB when those hold no picture', async () => {
      const site = await serve((_request, response) => {
        response.writeHead(200, { 'content-type': 'image/png' });
        response.write(new Uint8Array(300 * 1024).fill(0x41));
        // Never ended.
      });
      const got = await createPictureFetch(deps())(`${site.origin}/a.png`, null, live());
      expect(got).toEqual(refused('type'));
      await site.closed[0];
    });
  });

  describe('the look-up', () => {
    /** A look-up that answers only when the spec says, and counts how often it was asked. */
    const heldLookup = () => {
      const answers: ((found: LookupAddress[]) => void)[] = [];
      const lookup = vi.fn(() => new Promise<LookupAddress[]>((resolve) => answers.push(resolve)));
      const answer = (index: number, ...list: string[]): void =>
        answers[index]?.(list.map((address) => ({ address, family: 4 })));
      return { lookup, answer };
    };

    it('that outlived its fetch keeps the next fetch from starting another, which answers at once', async () => {
      const held = heldLookup();
      const clock = manualTimers();
      const fetch = createPictureFetch(
        deps({ rule: REAL, lookup: held.lookup, timers: clock.timers }),
      );
      const first = fetch(AWAY, null, live());
      await until(() => held.lookup.mock.calls.length === 1);
      clock.fire();
      expect(await first).toEqual(refused('network'));
      // Its look-up is still out: the next fetch that needs one answers without a timer firing, and asks none.
      expect(await fetch('https://other.example.org/b.png', null, live())).toEqual(
        refused('network'),
      );
      expect(held.lookup).toHaveBeenCalledTimes(1);
      // Once it has answered, the next fetch looks up again.
      held.answer(0, '8.8.8.8');
      await new Promise((wait) => setTimeout(wait, 0));
      const next = fetch('https://other.example.org/b.png', null, live());
      await until(() => held.lookup.mock.calls.length === 2);
      held.answer(1, '10.0.0.1');
      expect(await next).toEqual(refused('private'));
    });

    it('that outlived a stopped fetch holds the next ones back in the same way', async () => {
      const held = heldLookup();
      const fetch = createPictureFetch(deps({ rule: REAL, lookup: held.lookup }));
      const controller = new AbortController();
      const first = fetch(AWAY, null, controller.signal);
      await until(() => held.lookup.mock.calls.length === 1);
      controller.abort();
      expect(await first).toEqual(refused('stopped'));
      expect(await fetch(AWAY, null, live())).toEqual(refused('network'));
      expect(held.lookup).toHaveBeenCalledTimes(1);
      held.answer(0, '8.8.8.8');
    });

    it('holds back no host given as an address, which needs none', async () => {
      const held = heldLookup();
      const clock = manualTimers();
      const site = await serve(picture());
      const fetch = createPictureFetch(deps({ lookup: held.lookup, timers: clock.timers }));
      const first = fetch(AWAY, null, live());
      await until(() => held.lookup.mock.calls.length === 1);
      clock.fire();
      expect(await first).toEqual(refused('network'));
      expect((await fetch(`${site.origin}/a.png`, null, live())).ok).toBe(true);
      held.answer(0, '8.8.8.8');
    });

    it("is out one at a time: a fetch waits for another fetch's look-up to settle before its own", async () => {
      const held = heldLookup();
      const fetch = createPictureFetch(deps({ rule: REAL, lookup: held.lookup }));
      const first = fetch(AWAY, null, live());
      const second = fetch('https://other.example.org/b.png', null, live());
      await until(() => held.lookup.mock.calls.length === 1);
      // Some turns of the loop: the second has not started a look-up of its own.
      await new Promise((wait) => setTimeout(wait, 30));
      expect(held.lookup).toHaveBeenCalledTimes(1);
      held.answer(0, '10.0.0.1');
      expect(await first).toEqual(refused('private'));
      await until(() => held.lookup.mock.calls.length === 2);
      expect(held.lookup.mock.calls[1]).toEqual(['other.example.org']);
      held.answer(1, '10.0.0.2');
      expect(await second).toEqual(refused('private'));
    });

    it("is waited for within the waiting fetch's own deadline", async () => {
      const held = heldLookup();
      const clocks = [manualTimers(), manualTimers()];
      let made = 0;
      const timers: Timers = {
        now: () => 0,
        setTimeout: (run, ms) => clocks[made++]?.timers.setTimeout(run, ms),
        clearTimeout: () => undefined,
      };
      const fetch = createPictureFetch(deps({ rule: REAL, lookup: held.lookup, timers }));
      const first = fetch(AWAY, null, live());
      const second = fetch('https://other.example.org/b.png', null, live());
      await until(() => held.lookup.mock.calls.length === 1 && made === 2);
      clocks[1]?.fire();
      expect(await second).toEqual(refused('network'));
      expect(held.lookup).toHaveBeenCalledTimes(1);
      held.answer(0, '10.0.0.1');
      expect(await first).toEqual(refused('private'));
    });
  });

  describe('the deadline', () => {
    const dripping = async (): Promise<Site & { readonly sent: () => number }> => {
      let sent = 0;
      const site = await serve((_request, response) => {
        response.writeHead(200, { 'content-type': 'image/png' });
        response.write(pngBody(10, 10, 33));
        const drip = setInterval(() => {
          response.write(new Uint8Array(1));
          sent++;
        }, 10);
        response.on('close', () => clearInterval(drip));
      });
      return { ...site, sent: () => sent };
    };

    it('ends a server that drips its bytes past it', async () => {
      const site = await dripping();
      const clock = manualTimers();
      const pending = createPictureFetch(deps({ timers: clock.timers }))(
        `${site.origin}/a.png`,
        null,
        live(),
      );
      await until(() => site.sent() >= 3);
      expect([...clock.waiting.values()].map(({ ms }) => ms)).toEqual([PICTURE_FETCH_MS]);
      clock.fire();
      expect(await pending).toEqual(refused('network'));
      // The request was destroyed: the connection is gone.
      await site.closed[0];
    });

    it('lies over the proxy question and the look-up too', async () => {
      const never = new Promise<never>(() => undefined);
      for (const over of [
        { direct: () => never },
        { lookup: () => never, rule: REAL },
      ] as Partial<PictureFetchDeps>[]) {
        const clock = manualTimers();
        const pending = createPictureFetch(deps({ ...over, timers: clock.timers }))(
          AWAY,
          null,
          live(),
        );
        await until(() => clock.waiting.size === 1);
        clock.fire();
        expect(await pending).toEqual(refused('network'));
      }
    });
  });

  describe('the signal', () => {
    it('stops a fetch before it asks anything', async () => {
      const direct = vi.fn(() => Promise.resolve(true));
      const got = await createPictureFetch(deps({ direct }))(AWAY, null, AbortSignal.abort());
      expect(got).toEqual(refused('stopped'));
      expect(direct).not.toHaveBeenCalled();
    });

    it('stops a fetch in its body, and destroys the request', async () => {
      let sent = 0;
      const site = await serve((_request, response) => {
        response.writeHead(200, { 'content-type': 'image/png' });
        response.write(pngBody(10, 10, 33));
        const drip = setInterval(() => {
          response.write(new Uint8Array(1));
          sent++;
        }, 10);
        response.on('close', () => clearInterval(drip));
      });
      const controller = new AbortController();
      const clock = manualTimers();
      const pending = createPictureFetch(deps({ timers: clock.timers }))(
        `${site.origin}/a.png`,
        null,
        controller.signal,
      );
      await until(() => sent >= 2);
      controller.abort();
      expect(await pending).toEqual(refused('stopped'));
      await site.closed[0];
      expect(clock.waiting.size).toBe(0);
    });

    it('stops a fetch whose signal ends while its request is being made', async () => {
      const site = await serve(picture());
      const controller = new AbortController();
      const request = (options: RequestOptions): ClientRequest => {
        controller.abort();
        return httpRequest({ ...options, protocol: 'http:', port: site.port });
      };
      const got = await createPictureFetch(deps({ lookup: addresses('127.0.0.1'), request }))(
        AWAY,
        null,
        controller.signal,
      );
      expect(got).toEqual(refused('stopped'));
      expect(site.seen).toHaveLength(0);
    });

    it('stops a fetch during its look-up', async () => {
      const controller = new AbortController();
      let asked = false;
      const lookup = (): Promise<LookupAddress[]> => {
        asked = true;
        return new Promise<never>(() => undefined);
      };
      const pending = createPictureFetch(deps({ lookup, rule: REAL }))(
        AWAY,
        null,
        controller.signal,
      );
      await until(() => asked);
      controller.abort();
      expect(await pending).toEqual(refused('stopped'));
    });
  });

  describe('a failure', () => {
    it('never rejects: a request that throws, a look-up that fails, nobody listening', async () => {
      const throwing = createPictureFetch(
        deps({
          lookup: addresses('8.8.8.8'),
          rule: REAL,
          request: () => {
            throw new Error('Bad header.');
          },
        }),
      );
      expect(await throwing(AWAY, null, live())).toEqual(refused('network'));

      const failing = createPictureFetch(
        deps({ lookup: () => Promise.reject(new Error('ENOTFOUND')), rule: REAL }),
      );
      expect(await failing(AWAY, null, live())).toEqual(refused('network'));

      const site = await serve(picture());
      const port = site.port;
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((done) => servers.pop()?.close(() => done()));
      const nobody = await createPictureFetch(deps())(
        `http://127.0.0.1:${port}/a.png`,
        null,
        live(),
      );
      expect(nobody).toEqual(refused('network'));
    });

    it('carries no text of the page or the server', async () => {
      const site = await serve((_request, response) => {
        response.writeHead(500, { 'x-note': 'secret of the server' });
        response.end('secret of the server');
      });
      const got = await createPictureFetch(deps())(
        `${site.origin}/a.png?secret-of-the-page`,
        'https://site.example/secret-of-the-page',
        live(),
      );
      expect(got).toEqual(refused('status'));
      expect(JSON.stringify(got)).not.toContain('secret');
    });
  });
});
