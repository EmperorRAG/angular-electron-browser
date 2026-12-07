import { DEFAULT_SETTINGS, type Settings } from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import { createStore } from '../store';
import {
  type CookieSession,
  isSameSite,
  isThirdParty,
  siteOf,
  watchCookiePolicy,
  withoutHeader,
} from './cookie-policy';

describe('siteOf', () => {
  it('takes the last two labels of a name for its site', () => {
    for (const [host, site] of [
      ['example.com', 'example.com'],
      ['www.example.com', 'example.com'],
      ['cdn.assets.eu.example.com', 'example.com'],
      ['WWW.Example.COM', 'example.com'],
      ['radio.example', 'radio.example'],
      ['xn--bcher-kva.example', 'xn--bcher-kva.example'],
      ['shop.xn--bcher-kva.example', 'xn--bcher-kva.example'],
      // A two-letter top level on its own is like any other.
      ['example.de', 'example.de'],
      ['www.example.co', 'example.co'],
      ['news.example.io', 'example.io'],
    ] as const) {
      expect(siteOf(host), host).toBe(site);
    }
  });

  it('takes three labels where a country sells names under a short second level', () => {
    for (const [host, site] of [
      ['example.co.uk', 'example.co.uk'],
      ['news.example.co.uk', 'example.co.uk'],
      ['a.b.example.com.au', 'example.com.au'],
      ['shop.example.or.jp', 'example.or.jp'],
      ['www.example.ac.nz', 'example.ac.nz'],
      ['example.gov.br', 'example.gov.br'],
      ['www.example.org.uk', 'example.org.uk'],
      ['www.example.net.au', 'example.net.au'],
      // Only under a two-letter country code: `co.example` is somebody's own name.
      ['www.co.example', 'co.example'],
      ['a.com.example', 'com.example'],
    ] as const) {
      expect(siteOf(host), host).toBe(site);
    }
  });

  it('keeps to itself a host that is no registrable name', () => {
    for (const host of [
      'localhost',
      'intranet',
      '127.0.0.1',
      '192.168.1.10',
      '10.0.0.1',
      '[::1]',
      '[2001:db8::1]',
      // A bare suffix is nobody's site but its own.
      'co.uk',
      'com.au',
      // A name the resolver was told is complete, and names that are not names.
      'example.com.',
      '.example.com',
      'example..com',
    ]) {
      expect(siteOf(host), host).toBe(host);
    }
  });

  it('has no site for no host', () => {
    expect(siteOf('')).toBeNull();
  });
});

describe('isSameSite', () => {
  it('holds for one host and for hosts under one registrable name', () => {
    for (const [a, b] of [
      ['example.com', 'example.com'],
      ['example.com', 'EXAMPLE.COM'],
      ['www.example.com', 'cdn.example.com'],
      ['example.com', 'a.b.c.example.com'],
      ['news.example.co.uk', 'shop.example.co.uk'],
      ['localhost', 'localhost'],
      ['127.0.0.1', '127.0.0.1'],
      ['[::1]', '[::1]'],
      ['co.uk', 'co.uk'],
    ] as const) {
      expect(isSameSite(a, b), `${a} ${b}`).toBe(true);
      expect(isSameSite(b, a), `${b} ${a}`).toBe(true);
    }
  });

  it('does not hold for two sites', () => {
    for (const [a, b] of [
      ['example.com', 'example.org'],
      ['example.com', 'example.com.evil.example'],
      ['example.com', 'notexample.com'],
      ['example.com', 'com'],
      ['a.example.co.uk', 'b.other.co.uk'],
      ['example.co.uk', 'co.uk'],
      ['example.co.uk', 'example.org.uk'],
      // The two names of this computer are two sites, and so are two addresses.
      ['localhost', '127.0.0.1'],
      ['127.0.0.1', '[::1]'],
      ['127.0.0.1', '127.0.0.2'],
      ['10.0.0.1', '11.0.0.1'],
      ['localhost', 'app.localhost'],
      // Addresses share no site, however alike their ends are.
      ['1.2.3.4', '9.2.3.4'],
      ['example.com.', 'example.com'],
      ['', ''],
      ['', 'example.com'],
    ] as const) {
      expect(isSameSite(a, b), `${a} ${b}`).toBe(false);
      expect(isSameSite(b, a), `${b} ${a}`).toBe(false);
    }
  });
});

describe('isThirdParty', () => {
  const PAGE = 'https://news.example';

  it('never calls the page the person is going to a third party', () => {
    for (const topOrigin of [PAGE, 'https://other.example', 'null', null, undefined]) {
      expect(
        isThirdParty({
          url: 'https://shop.example/',
          resourceType: 'mainFrame',
          topOrigin,
          initiator: 'https://other.example',
        }),
        String(topOrigin),
      ).toBe(false);
    }
  });

  it('judges what a page loads against the site in the address bar', () => {
    const inPage = (url: string, resourceType = 'image') =>
      isThirdParty({ url, resourceType, topOrigin: PAGE });
    expect(inPage('https://news.example/logo.png')).toBe(false);
    expect(inPage('https://static.news.example/logo.png')).toBe(false);
    expect(inPage('https://news.example:8443/api', 'xhr')).toBe(false);
    expect(inPage('wss://live.news.example/feed', 'webSocket')).toBe(false);
    expect(inPage('https://news.example/frame', 'subFrame')).toBe(false);

    expect(inPage('https://tracker.example/pixel.gif')).toBe(true);
    expect(inPage('https://tracker.example/frame', 'subFrame')).toBe(true);
    expect(inPage('https://news.example.tracker.example/x', 'script')).toBe(true);
    expect(inPage('wss://tracker.example/feed', 'webSocket')).toBe(true);
    // A kind of request this Chromium has and the next may rename: still judged.
    expect(inPage('https://tracker.example/x', 'a-kind-of-next-year')).toBe(true);
  });

  it('goes by the top of the page, not by the frame that asks', () => {
    // A tracker's frame in a news page loads from the tracker: third-party, though the frame is its own.
    expect(
      isThirdParty({
        url: 'https://tracker.example/data',
        resourceType: 'xhr',
        topOrigin: PAGE,
        initiator: 'https://tracker.example',
      }),
    ).toBe(true);
    // And the news site's own address stays first-party from inside that frame.
    expect(
      isThirdParty({
        url: 'https://news.example/api',
        resourceType: 'xhr',
        topOrigin: PAGE,
        initiator: 'https://tracker.example',
      }),
    ).toBe(false);
  });

  it('calls it third-party when the page cannot be told, or is of no site', () => {
    const request = { url: 'https://news.example/beacon', resourceType: 'ping' };
    // The frame that asked is gone.
    expect(isThirdParty({ ...request, topOrigin: null })).toBe(true);
    // A sandboxed page, a local file, text that is no origin.
    expect(isThirdParty({ ...request, topOrigin: 'null' })).toBe(true);
    expect(isThirdParty({ ...request, topOrigin: 'file://' })).toBe(true);
    expect(isThirdParty({ ...request, topOrigin: '' })).toBe(true);
    expect(isThirdParty({ ...request, topOrigin: 'news.example' })).toBe(true);
    // An address that is none.
    expect(isThirdParty({ url: 'not an address', resourceType: 'image', topOrigin: PAGE })).toBe(
      true,
    );
    expect(isThirdParty({ url: '', resourceType: 'image', topOrigin: PAGE })).toBe(true);
  });

  it('judges a request no page made against whoever issued it', () => {
    const worker = (url: string, initiator?: string) =>
      isThirdParty({ url, resourceType: 'xhr', topOrigin: undefined, initiator });
    expect(worker('https://news.example/api', 'https://news.example')).toBe(false);
    expect(worker('https://api.news.example/v1', 'https://www.news.example')).toBe(false);
    expect(worker('https://tracker.example/collect', 'https://news.example')).toBe(true);
    expect(worker('https://news.example/api', 'null')).toBe(true);
    // The browser's own requests have nobody to be a third party to.
    expect(worker('https://news.example/favicon.ico')).toBe(false);
  });
});

describe('withoutHeader', () => {
  it('takes a header out, whatever its capitals, and leaves the rest', () => {
    expect(withoutHeader({ Accept: '*/*', Cookie: 'a=1', Referer: 'x' }, 'cookie')).toEqual({
      Accept: '*/*',
      Referer: 'x',
    });
    expect(withoutHeader({ cookie: 'a=1' }, 'cookie')).toEqual({});
    expect(withoutHeader({ COOKIE: 'a=1', Cookie: 'b=2', 'X-Cookie': 'kept' }, 'cookie')).toEqual({
      'X-Cookie': 'kept',
    });
    expect(
      withoutHeader({ 'Set-Cookie': ['a=1', 'b=2'], 'content-type': ['text/html'] }, 'set-cookie'),
    ).toEqual({ 'content-type': ['text/html'] });
  });

  it('says when the header was not there, and never changes what it was given', () => {
    expect(withoutHeader({ Accept: '*/*' }, 'cookie')).toBeNull();
    expect(withoutHeader({}, 'cookie')).toBeNull();
    // `Cookie2` and `Set-Cookie2` are other headers.
    expect(withoutHeader({ Cookie2: 'x' }, 'cookie')).toBeNull();

    const headers = { Cookie: 'a=1', Accept: '*/*' };
    withoutHeader(headers, 'cookie');
    expect(headers).toEqual({ Cookie: 'a=1', Accept: '*/*' });
  });
});

describe('watchCookiePolicy', () => {
  /** A listener as the session keeps it: the test hands it whatever a request could look like. */
  type Listener = (details: unknown, callback: (response: unknown) => void) => void;
  type Details = Readonly<Record<string, unknown>>;

  const PAGE = 'http://127.0.0.1:4310';
  const page = { top: { origin: PAGE } };
  const OWN = 'http://127.0.0.1:4310/cookies/show';
  const OTHER = 'http://localhost:4310/cookies/show';

  /** A session that keeps one listener per event, as Electron does, and writes down every call. */
  function setUp(settings: Partial<Settings> = {}) {
    const store = createStore<Settings>({ ...DEFAULT_SETTINGS, ...settings });
    const calls: string[] = [];
    const filters: unknown[] = [];
    const kept: { send: Listener | null; received: Listener | null } = {
      send: null,
      received: null,
    };
    const keep =
      (event: 'send' | 'received') =>
      (...given: readonly unknown[]): void => {
        // Electron's two forms: a filter and a listener, or `null` alone to stop listening.
        const [first, listener] = given;
        calls.push(`${event} ${first === null ? 'off' : 'on'}`);
        kept[event] = first === null ? null : (listener as Listener);
        if (first !== null) {
          filters.push(first);
        }
      };
    const session: CookieSession = {
      webRequest: { onBeforeSendHeaders: keep('send'), onHeadersReceived: keep('received') },
    };
    watchCookiePolicy(session, store);

    /** What the session is told to do with a request; `undefined` when nobody listens. */
    const tell = (event: 'send' | 'received', details: unknown): unknown => {
      let answer: unknown;
      kept[event]?.(details, (response) => {
        answer = response;
      });
      return answer;
    };
    return {
      store,
      calls,
      filters,
      listening: (): boolean => kept.send !== null && kept.received !== null,
      /** A request about to leave: to the other loopback name, from a frame, unless the test says otherwise. */
      sent: (details: Details): unknown =>
        tell('send', { url: OTHER, resourceType: 'subFrame', requestHeaders: {}, ...details }),
      /** The answer to such a request. */
      got: (details: Details): unknown =>
        tell('received', { url: OTHER, resourceType: 'subFrame', ...details }),
      /** The same, with details handed over exactly as they are. */
      sentAsIs: (details: unknown): unknown => tell('send', details),
      gotAsIs: (details: unknown): unknown => tell('received', details),
    };
  }

  it('listens to everything that goes over the network while the setting is on', () => {
    const { calls, filters, listening } = setUp();
    expect(DEFAULT_SETTINGS.blockThirdPartyCookies).toBe(true);
    expect(calls).toEqual(['send on', 'received on']);
    expect(listening()).toBe(true);
    const network = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] };
    expect(filters).toEqual([network, network]);
  });

  it('touches nothing of the session while the setting is off', () => {
    const { calls, listening, sent } = setUp({ blockThirdPartyCookies: false });
    expect(calls).toEqual([]);
    expect(listening()).toBe(false);
    expect(sent({ frame: page, requestHeaders: { Cookie: 'fixture=1' } })).toBeUndefined();
  });

  it('follows the setting when it changes, and only then', () => {
    const { store, calls, listening } = setUp();
    const change = (patch: Partial<Settings>): void => store.set({ ...store.get(), ...patch });

    // Another setting changes: the listeners stay as they are.
    change({ showBookmarksBar: !DEFAULT_SETTINGS.showBookmarksBar });
    expect(calls).toEqual(['send on', 'received on']);

    change({ blockThirdPartyCookies: false });
    expect(calls.slice(2)).toEqual(['send off', 'received off']);
    expect(listening()).toBe(false);

    change({ showBookmarksBar: DEFAULT_SETTINGS.showBookmarksBar });
    expect(calls).toHaveLength(4);

    change({ blockThirdPartyCookies: true });
    expect(calls.slice(4)).toEqual(['send on', 'received on']);
    expect(listening()).toBe(true);
  });

  it('takes the cookies out of a request to another site, and leaves its other headers', () => {
    const { sent } = setUp();
    const requestHeaders = { Accept: 'text/html', Cookie: 'fixture=1', Referer: `${PAGE}/` };
    expect(sent({ frame: page, requestHeaders })).toEqual({
      requestHeaders: { Accept: 'text/html', Referer: `${PAGE}/` },
    });
    expect(sent({ frame: page, requestHeaders: { cookie: 'fixture=1' } })).toEqual({
      requestHeaders: {},
    });
    // Whatever is fetched: a frame, a picture, a script's request, a socket.
    for (const resourceType of ['image', 'script', 'xhr', 'webSocket', 'ping', 'media', 'other']) {
      expect(sent({ frame: page, resourceType, requestHeaders }), resourceType).toEqual({
        requestHeaders: { Accept: 'text/html', Referer: `${PAGE}/` },
      });
    }
  });

  it('leaves alone a request to the page’s own site, and one that carries no cookie', () => {
    const { sent } = setUp();
    const requestHeaders = { Accept: 'text/html', Cookie: 'fixture=1' };
    // An empty answer tells Electron to send the request as it is.
    expect(sent({ url: OWN, frame: page, requestHeaders })).toEqual({});
    expect(sent({ frame: page, requestHeaders: { Accept: 'text/html' } })).toEqual({});
  });

  it('lets the cookies go with the page the person is going to', () => {
    const { sent, got } = setUp();
    // Electron names the page being left as the frame of a top-level navigation.
    const leaving = { top: { origin: 'https://elsewhere.example' } };
    const details = { url: OTHER, resourceType: 'mainFrame', frame: leaving };
    expect(sent({ ...details, requestHeaders: { Cookie: 'fixture=1' } })).toEqual({});
    expect(got({ ...details, responseHeaders: { 'Set-Cookie': ['fixture=1'] } })).toEqual({});
  });

  it('keeps another site’s answer from setting cookies, and leaves its other headers', () => {
    const { got } = setUp();
    expect(
      got({
        frame: page,
        responseHeaders: {
          'Content-Type': ['text/html'],
          'Set-Cookie': ['fixture=1; Path=/', 'other=2'],
        },
      }),
    ).toEqual({ responseHeaders: { 'Content-Type': ['text/html'] } });
    expect(got({ frame: page, responseHeaders: { 'set-cookie': ['fixture=1'] } })).toEqual({
      responseHeaders: {},
    });
  });

  it('leaves alone an answer of the page’s own site, and one that sets no cookie', () => {
    const { got } = setUp();
    const responseHeaders = { 'Set-Cookie': ['fixture=1'] };
    expect(got({ url: OWN, frame: page, responseHeaders })).toEqual({});
    expect(got({ frame: page, responseHeaders: { 'Content-Type': ['text/html'] } })).toEqual({});
    expect(got({ frame: page })).toEqual({});
  });

  it('judges a request whose page cannot be told as a third party’s', () => {
    const { sent, got } = setUp();
    const requestHeaders = { Cookie: 'fixture=1' };
    const stripped = { requestHeaders: {} };
    // The frame is gone (a page that was closed sends its last word), or gone between two looks at it.
    expect(sent({ url: OWN, frame: null, requestHeaders })).toEqual(stripped);
    expect(sent({ url: OWN, frame: { top: null }, requestHeaders })).toEqual(stripped);
    const disposed = {
      get top(): never {
        throw new Error('Render frame was disposed before WebFrameMain could be accessed');
      },
    };
    expect(sent({ url: OWN, frame: disposed, requestHeaders })).toEqual(stripped);
    expect(
      got({ url: OWN, frame: disposed, responseHeaders: { 'Set-Cookie': ['fixture=1'] } }),
    ).toEqual({ responseHeaders: {} });
    // A page of no site at all.
    expect(sent({ url: OWN, frame: { top: { origin: 'null' } }, requestHeaders })).toEqual(
      stripped,
    );
  });

  it('judges a worker’s request against the site that issued it', () => {
    const { sent, got } = setUp();
    const requestHeaders = { Cookie: 'fixture=1' };
    expect(sent({ url: OWN, initiatorOrigin: PAGE, requestHeaders })).toEqual({});
    expect(sent({ url: OTHER, initiatorOrigin: PAGE, requestHeaders })).toEqual({
      requestHeaders: {},
    });
    expect(
      got({ url: OTHER, initiatorOrigin: PAGE, responseHeaders: { 'Set-Cookie': ['a=1'] } }),
    ).toEqual({ responseHeaders: {} });
    // The browser's own request.
    expect(sent({ url: OTHER, requestHeaders })).toEqual({});
  });

  it('stops a request it cannot judge, rather than let it go with its cookies', () => {
    const { sent, sentAsIs, gotAsIs } = setUp();
    const unreadable = {
      get url(): never {
        throw new Error('gone');
      },
      resourceType: 'image',
      frame: page,
      requestHeaders: { Cookie: 'fixture=1' },
      responseHeaders: { 'Set-Cookie': ['fixture=1'] },
    };
    expect(sentAsIs(unreadable)).toEqual({ cancel: true });
    expect(gotAsIs(unreadable)).toEqual({ cancel: true });
    // Headers that are not what Electron promises.
    expect(sent({ frame: page, requestHeaders: undefined })).toEqual({ cancel: true });
    expect(sent({ frame: page, requestHeaders: null })).toEqual({ cancel: true });
    // No details at all.
    expect(sentAsIs(undefined)).toEqual({ cancel: true });
    expect(gotAsIs(null)).toEqual({ cancel: true });
  });
});
