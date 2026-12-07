/**
 * The "Block third-party cookies" setting, kept by taking cookies out of headers: a request to another site
 * than the one in the address bar leaves without its `Cookie`, and that site's answer arrives without its
 * `Set-Cookie`. Electron offers no switch for Chromium's own third-party cookie blocking, so this is what there
 * is; what it cannot stop is listed at `isThirdParty`.
 *
 * Electron keeps ONE listener per `webRequest` event per session. On a browsing session this module owns
 * `onBeforeSendHeaders` and `onHeadersReceived`: whoever else sets one of them takes this one out.
 *
 * Pure: the session is described by the few members used here, so nothing of Electron is imported.
 */
import type { Settings } from '@oriel/contract';
import type { Store } from '../store';

/**
 * Names that are sold in place of a top-level domain under many two-letter country codes: `example.co.uk`,
 * `example.com.au`, `example.or.jp`. Without the public suffix list this short list stands in for it.
 */
const SECOND_LEVEL: ReadonlySet<string> = new Set([
  'ac',
  'co',
  'com',
  'edu',
  'go',
  'gob',
  'gov',
  'mil',
  'ne',
  'net',
  'or',
  'org',
]);

/**
 * The site a host belongs to, or `null` for no host at all.
 *
 * A site is a registrable domain, approximated without the public suffix list: the last two labels of the name
 * (`cdn.example.com` is `example.com`), or the last three when the name ends in a two-letter country code and
 * the label before it is one of `SECOND_LEVEL` (`news.example.co.uk` is `example.co.uk`). A host that is no
 * such name is a site of its own and matches only itself: an IP address, a name of one label (`localhost`), a
 * bare suffix (`co.uk`), a name with an empty label (`example.com.`).
 *
 * Where this is wrong: a suffix the list does not know (`github.io`, `ltd.uk`) makes neighbours one site, and a
 * company's own `co.xx` name makes its hosts strangers.
 */
export function siteOf(host: string): string | null {
  const name = host.toLowerCase();
  if (!name) {
    return null;
  }
  const labels = name.split('.');
  const last = labels.at(-1) ?? '';
  // The URL parser writes every IPv4 address as four numbers and every IPv6 address in brackets.
  if (name.startsWith('[') || labels.length < 2 || labels.includes('') || /^\d+$/.test(last)) {
    return name;
  }
  const size = last.length === 2 && SECOND_LEVEL.has(labels.at(-2) ?? '') ? 3 : 2;
  // A name shorter than that (`co.uk`) is all there is.
  return labels.slice(-size).join('.');
}

/** Whether two hosts are the same site: the same host, or two hosts under one registrable domain. */
export function isSameSite(hostA: string, hostB: string): boolean {
  const site = siteOf(hostA);
  return site !== null && site === siteOf(hostB);
}

/** The host of an address or of an origin; `null` for text that is neither (the origin `null` among it). */
function hostOf(address: string): string | null {
  return URL.canParse(address) ? new URL(address).hostname : null;
}

/** What is known about one request, as plain data. */
export interface RequestFacts {
  readonly url: string;
  /** Electron's name for what is being fetched: `mainFrame`, `subFrame`, `image`, `xhr`… */
  readonly resourceType: string;
  /**
   * The origin of the top frame of the page that made the request. `undefined`: no page made it (a worker, or
   * the browser itself). `null`: a page did, and it can no longer be told which.
   */
  readonly topOrigin: string | null | undefined;
  /** The origin that issued the request. Absent when the browser started it itself. */
  readonly initiator?: string;
}

/**
 * Whether a request goes to another site than the one the person is on.
 *
 * - A top-level navigation is where the person is going: always first-party.
 * - A request made in a page is judged against the page's top frame, the site in the address bar. When that
 *   page can no longer be told (its frame is gone), the request counts as third-party.
 * - A request no page made (a service worker's, a shared worker's) is judged against whoever issued it, and the
 *   browser's own requests are first-party.
 *
 * What this cannot stop, and Chromium's own blocking would: a script in a third-party frame reading and writing
 * its site's cookies itself (`document.cookie`, the Cookie Store API); the requests of a third-party frame's
 * service worker, which look like any worker's; a site reached by a top-level redirect on the way to another;
 * and sites that the approximation in `siteOf` takes for one. A frame of the page's own site inside another
 * site's frame counts as first-party. Cookies stored before the setting was turned on stay stored.
 */
export function isThirdParty(facts: RequestFacts): boolean {
  if (facts.resourceType === 'mainFrame') {
    return false;
  }
  const against = facts.topOrigin === undefined ? facts.initiator : facts.topOrigin;
  if (against === undefined) {
    return false;
  }
  const host = hostOf(facts.url);
  const other = against === null ? null : hostOf(against);
  return host === null || other === null || !isSameSite(host, other);
}

/** The headers without one of them, whatever its capitals; `null` when it was not there. */
export function withoutHeader<V>(
  headers: Readonly<Record<string, V>>,
  name: string,
): Record<string, V> | null {
  const kept = Object.entries(headers).filter(([key]) => key.toLowerCase() !== name);
  return kept.length === Object.keys(headers).length ? null : Object.fromEntries(kept);
}

/** What is read of a request's frame: the origin of the top frame of its page. */
interface RequestFrame {
  readonly top: { readonly origin: string } | null;
}

interface RequestDetails {
  readonly url: string;
  readonly resourceType: string;
  readonly frame?: RequestFrame | null;
  readonly initiatorOrigin?: string;
}

interface SendDetails extends RequestDetails {
  readonly requestHeaders: Readonly<Record<string, string>>;
}

interface ReceivedDetails extends RequestDetails {
  readonly responseHeaders?: Readonly<Record<string, string[]>>;
}

interface SendResponse {
  readonly cancel?: boolean;
  readonly requestHeaders?: Record<string, string>;
}

interface ReceivedResponse {
  readonly cancel?: boolean;
  readonly responseHeaders?: Record<string, string[]>;
}

interface RequestFilter {
  readonly urls: string[];
}

/** The part of Electron's `Session` this module uses. */
export interface CookieSession {
  readonly webRequest: {
    onBeforeSendHeaders(
      filter: RequestFilter,
      listener: (details: SendDetails, callback: (response: SendResponse) => void) => void,
    ): void;
    onBeforeSendHeaders(listener: null): void;
    onHeadersReceived(
      filter: RequestFilter,
      listener: (details: ReceivedDetails, callback: (response: ReceivedResponse) => void) => void,
    ): void;
    onHeadersReceived(listener: null): void;
  };
}

/** Everything that goes over the network. Oriel's own pages and local files carry no cookies. */
const NETWORK: RequestFilter = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] };

function judge(details: RequestDetails): boolean {
  const { frame } = details;
  let topOrigin: string | null | undefined;
  if (frame !== undefined) {
    try {
      topOrigin = frame?.top?.origin ?? null;
    } catch {
      // The frame went away between the request and this look at it.
      topOrigin = null;
    }
  }
  return isThirdParty({
    url: details.url,
    resourceType: details.resourceType,
    topOrigin,
    initiator: details.initiatorOrigin,
  });
}

/** A request that cannot be judged does not go out at all: better a broken picture than a cookie given away. */
const CANCEL = { cancel: true } as const;

function sendResponse(details: SendDetails): SendResponse {
  try {
    const headers = judge(details) ? withoutHeader(details.requestHeaders, 'cookie') : null;
    return headers ? { requestHeaders: headers } : {};
  } catch {
    return CANCEL;
  }
}

function receivedResponse(details: ReceivedDetails): ReceivedResponse {
  try {
    const headers =
      details.responseHeaders && judge(details)
        ? withoutHeader(details.responseHeaders, 'set-cookie')
        : null;
    return headers ? { responseHeaders: headers } : {};
  } catch {
    return CANCEL;
  }
}

/**
 * Keeps a browsing session in step with the "Block third-party cookies" setting, now and whenever it changes.
 * While the setting is off the session has no listeners at all, and Chromium handles cookies as it always does.
 */
export function watchCookiePolicy(session: CookieSession, settings: Store<Settings>): void {
  // A session starts with no listeners.
  let blocking = false;
  const apply = (block: boolean): void => {
    if (block === blocking) {
      return;
    }
    blocking = block;
    if (block) {
      session.webRequest.onBeforeSendHeaders(NETWORK, (details, callback) =>
        callback(sendResponse(details)),
      );
      session.webRequest.onHeadersReceived(NETWORK, (details, callback) =>
        callback(receivedResponse(details)),
      );
    } else {
      session.webRequest.onBeforeSendHeaders(null);
      session.webRequest.onHeadersReceived(null);
    }
  };
  apply(settings.get().blockThirdPartyCookies);
  settings.subscribe((next) => apply(next.blockThirdPartyCookies));
}
