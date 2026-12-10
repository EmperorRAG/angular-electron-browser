/**
 * Fetches a picture again, when the page that shows it may not read it, and not through Chromium's network
 * stack: Chromium's stack cannot pin the address it connects to, and this must. Only an address the rules
 * allow (`picture-rules.ts`); only where the system sends that address through no proxy, since main goes
 * round none; the host's name resolved here, every address it names held to the rules, and the connection made
 * to exactly the first of them, through a lookup of the request's own that answers that one address alone. The
 * name stays the host's for TLS, so its certificate is checked as usual, against Node's own list of authorities
 * and at TLS 1.2 at least, whatever the environment says (`rejectUnauthorized` is given, never left to Node).
 *
 * Each hop has an agent of its own (`agent: false`): no connection and no TLS session is shared between hops,
 * pictures or sites. No cookie is sent and none is kept, no user name of the address is sent, and a `Referer`
 * only when one is given. Every hop says what it is, as a browser says it for a picture that a page of another
 * site embeds (`Sec-Fetch-Site: cross-site`, `Sec-Fetch-Mode: no-cors`, `Sec-Fetch-Dest: image`), and every
 * answer is taken as a browser would take it for such a page: one whose `Cross-Origin-Resource-Policy` is not
 * `cross-origin` is refused (`status`), a redirect's too, so a server cannot send main where the page's own
 * `<img>` would be kept out. A body is read only for a 200 without any `content-encoding`, cut at the limit
 * whatever its `content-length` said, and is a picture only if its first bytes say what kind and how large,
 * within the reader's limits. One deadline lies over every look-up, connection, header and byte of all hops;
 * it and the caller's signal end a request by `destroy()`.
 *
 * A look-up cannot be ended: `dns.lookup` holds one of libuv's few pool threads, which main's file work shares,
 * until the system's resolver gives up, also after the deadline has ended its fetch. So one fetch made here
 * has one look-up out at a time: a fetch that needs one while another fetch's is out waits for it to settle,
 * within its own deadline; and while a look-up that outlived its fetch is still out, a fetch that needs one
 * answers `network` at once and starts none. A host given as an address needs no look-up and waits for none.
 *
 * It writes nothing to disk and logs nothing, and nothing a page or a server says reaches an error: a fetch
 * ends with one of `FetchRefusal`'s words, and never rejects. It imports nothing of Electron's: `direct` asks
 * the profile's session about proxies.
 */
import type { LookupAddress } from 'node:dns';
import { lookup as dnsLookup } from 'node:dns/promises';
import { type ClientRequest, type IncomingMessage, request as httpRequest } from 'node:http';
import { request as httpsRequest, type RequestOptions } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';

import { HEADER_SCAN_BYTES } from '../../../engines/picture-header';
import { MAX_PICTURE_BYTES } from '../../../engines/reader-protocol';
import type { AddressRule } from '../../ai/download-rules';
import { GLOBAL_TIMERS, type Timers } from '../../ipc/throttle';
import {
  addressesAllowed,
  allowedPicture,
  FETCH_METADATA,
  judgeAnswer,
  PICTURE_FETCH_MS,
  pictureKind,
  refererHeader,
  sameAddress,
} from './picture-rules';
import type { Fetched, FetchRefusal, PictureFetch } from './types';

export interface PictureFetchDeps {
  readonly rule: AddressRule;
  /** Whether the system sends a request for `url` through no proxy (the session's answer is `DIRECT`). */
  direct(url: string): Promise<boolean>;
  /** The `User-Agent` the tabs send. */
  readonly userAgent: string;
  /** Every address a host name stands for. Node's `dns.lookup`, asked for all of them, when not given. */
  lookup?(host: string): Promise<readonly LookupAddress[]>;
  /** Makes one request. Node's `https.request`, or `http.request` for the tests' loopback, when not given. */
  request?(options: RequestOptions): ClientRequest;
  /** The deadline's clock. The global timers when not given. */
  readonly timers?: Timers;
}

/** What one hop came to: the next address, or the end of the fetch. */
type Step =
  | { readonly kind: 'redirect'; readonly url: string }
  | { readonly kind: 'done'; readonly fetched: Fetched };

const done = (fetched: Fetched): Step => ({ kind: 'done', fetched });
const noop = (): void => undefined;
const refused = (why: FetchRefusal): Fetched => ({ ok: false, why });

const systemLookup = (host: string): Promise<readonly LookupAddress[]> =>
  dnsLookup(host, { all: true, order: 'verbatim' });

const systemRequest = (options: RequestOptions): ClientRequest =>
  options.protocol === 'http:' ? httpRequest(options) : httpsRequest(options);

/** A host as the address parser writes it, without the brackets round an IPv6 address. */
const bare = (hostname: string): string =>
  hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;

/**
 * The request's own look-up: it answers `address` for `host` and for nothing else, in both of the forms Node
 * asks for (one address, or all of them: Node asks for all when it may try several families).
 */
function pinnedLookup(host: string, address: string, family: number): LookupFunction {
  return (hostname, options, callback) => {
    if (hostname !== host) {
      const refusal: NodeJS.ErrnoException = new Error('Not the checked host.');
      refusal.code = 'ENOTFOUND';
      callback(refusal, '', 0);
      return;
    }
    if (options.all) {
      callback(null, [{ address, family }]);
    } else {
      callback(null, address, family);
    }
  };
}

/** `work`, or a rejection as soon as `signal` is aborted. What `work` comes to afterwards is dropped. */
function raced<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Ended.'));
      return;
    }
    const abort = (): void => reject(new Error('Ended.'));
    signal.addEventListener('abort', abort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      () => {
        signal.removeEventListener('abort', abort);
        reject(new Error('Failed.'));
      },
    );
  });
}

/** One header's value by its lower-case name, as one string, or `null`. */
function headerOf(response: IncomingMessage, name: string): string | null {
  const value = response.headers[name];
  if (value === undefined) return null;
  return typeof value === 'string' ? value : value.join(', ');
}

/** The chunks as one array with a buffer of its own, of exactly `total` bytes. */
function joined(chunks: readonly Uint8Array[], total: number): Uint8Array {
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

export function createPictureFetch(deps: PictureFetchDeps): PictureFetch {
  const timers = deps.timers ?? GLOBAL_TIMERS;
  const lookup = deps.lookup ?? systemLookup;
  const request = deps.request ?? systemRequest;

  /**
   * The look-up that is out, if one is: `settled` resolves when it has answered or failed, and `orphaned` says
   * that the fetch that started it has ended before that.
   */
  let out: { readonly settled: Promise<void>; orphaned: boolean } | null = null;

  /** Every address `host` names, by one look-up at a time (see the module's comment). */
  async function addressesOf(host: string, signal: AbortSignal): Promise<readonly string[]> {
    for (let waiting = out; waiting !== null; waiting = out) {
      if (waiting.orphaned) throw new Error('A look-up is out.');
      await raced(waiting.settled, signal);
    }
    const work = Promise.resolve().then(() => lookup(host));
    const mine = { settled: work.then(noop, noop), orphaned: false };
    out = mine;
    void mine.settled.then(() => {
      if (out === mine) out = null;
    });
    try {
      return (await raced(work, signal)).map((found) => found.address);
    } catch (error) {
      // Its fetch has ended, and the look-up has not: it is left to itself, and holds the next ones back.
      if (signal.aborted) mine.orphaned = true;
      throw error;
    }
  }

  /** Whether no proxy stands in the way of `url`. A question that fails is a no. */
  const direct = (url: string): Promise<boolean> =>
    Promise.resolve()
      .then(() => deps.direct(url))
      .then((answer) => answer === true)
      .catch(() => false);

  /** One request to the checked `address`, and what its answer means. */
  function exchange(
    url: URL,
    host: string,
    address: string,
    followed: number,
    referer: string | null,
    signal: AbortSignal,
  ): Promise<Step> {
    return new Promise<Step>((resolve, reject) => {
      if (signal.aborted) {
        reject(new Error('Ended.'));
        return;
      }
      const headers: Record<string, string> = {
        'User-Agent': deps.userAgent,
        Accept: 'image/*',
        'Accept-Encoding': 'identity',
        ...FETCH_METADATA,
      };
      if (referer !== null) headers['Referer'] = referer;
      const outgoing = request({
        protocol: url.protocol,
        host,
        port: url.port === '' ? undefined : Number(url.port),
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers,
        agent: false,
        lookup: pinnedLookup(host, address, isIP(address)),
        // Said, not left to Node's default, which `NODE_TLS_REJECT_UNAUTHORIZED=0` in the environment turns off.
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
        insecureHTTPParser: false,
      });
      let settled = false;
      let answer: IncomingMessage | null = null;
      const close = (): void => {
        settled = true;
        signal.removeEventListener('abort', fail);
        outgoing.destroy();
      };
      const finish = (step: Step): void => {
        if (settled) return;
        close();
        resolve(step);
      };
      function fail(): void {
        if (settled) return;
        close();
        reject(new Error('Failed.'));
      }
      // Heard before anything can destroy the request, which then fails with an error of its own. After a
      // whole answer the connection may still fail (a server that sends more than it said): the answer stands.
      outgoing.on('error', () => {
        if (!answer?.complete) fail();
      });
      signal.addEventListener('abort', fail, { once: true });
      // Ended while the request was being made: the listener came too late to hear it.
      if (signal.aborted) {
        fail();
        return;
      }
      outgoing.on('response', (response) => {
        answer = response;
        const remote = response.socket?.remoteAddress;
        if (typeof remote !== 'string' || !sameAddress(remote, address)) {
          finish(done(refused('private')));
          return;
        }
        const verdict = judgeAnswer(
          url.href,
          followed,
          response.statusCode ?? 0,
          (name) => headerOf(response, name),
          deps.rule,
        );
        if (verdict.kind === 'redirect') {
          finish(verdict);
          return;
        }
        if (verdict.kind === 'refuse') {
          finish(done(refused(verdict.why)));
          return;
        }
        const chunks: Uint8Array[] = [];
        let total = 0;
        let judged = false;
        const complete = (): void => {
          if (settled) return;
          if (!response.complete) {
            fail();
            return;
          }
          const bytes = joined(chunks, total);
          const kind = pictureKind(bytes);
          finish(
            done(kind.ok ? { ok: true, picture: { mime: kind.mime, bytes } } : refused(kind.why)),
          );
        };
        response.on('data', (chunk: Uint8Array) => {
          if (settled) return;
          total += chunk.length;
          if (total > MAX_PICTURE_BYTES) {
            finish(done(refused('size')));
            return;
          }
          chunks.push(chunk);
          // The header is read in the first bytes alone: past them, a body that is no picture is not read on.
          if (!judged && total >= HEADER_SCAN_BYTES) {
            judged = true;
            const kind = pictureKind(joined(chunks, total));
            if (!kind.ok) finish(done(refused(kind.why)));
          }
        });
        // A body cut short ends in an error and then a close: the close decides, by whether it is whole.
        response.on('end', complete);
        response.on('close', complete);
        response.on('error', () => undefined);
      });
      outgoing.end();
    });
  }

  /** One hop: the proxy's question, the look-up and its addresses' rules, then the request. */
  async function hop(
    url: string,
    followed: number,
    referer: string | null,
    signal: AbortSignal,
  ): Promise<Step> {
    if (!(await raced(direct(url), signal))) return done(refused('proxy'));
    const target = new URL(url);
    const host = bare(target.hostname);
    const addresses = isIP(host) ? [host] : await addressesOf(host, signal);
    if (!addressesAllowed(addresses, deps.rule)) return done(refused('private'));
    return exchange(target, host, addresses[0] ?? '', followed, referer, signal);
  }

  return async (url, referrer, signal) => {
    if (signal.aborted) return refused('stopped');
    const first = allowedPicture(url, deps.rule);
    if (first === null) return refused('address');
    const referer = refererHeader(referrer);
    const own = new AbortController();
    let ended: 'network' | 'stopped' | null = null;
    const end = (why: 'network' | 'stopped'): void => {
      if (ended !== null) return;
      ended = why;
      own.abort();
    };
    const deadline = timers.setTimeout(() => end('network'), PICTURE_FETCH_MS);
    const stop = (): void => end('stopped');
    signal.addEventListener('abort', stop, { once: true });
    try {
      let at = first;
      for (let followed = 0; ; followed++) {
        const step = await hop(at, followed, referer, own.signal);
        if (ended !== null) return refused(ended);
        if (step.kind === 'done') return step.fetched;
        at = step.url;
      }
    } catch {
      return refused(ended ?? 'network');
    } finally {
      timers.clearTimeout(deadline);
      signal.removeEventListener('abort', stop);
    }
  };
}
