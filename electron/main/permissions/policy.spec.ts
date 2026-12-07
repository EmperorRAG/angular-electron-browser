import { describe, expect, it } from 'vitest';
import {
  checkedKind,
  FILE_ORIGIN,
  isTrustworthyOrigin,
  type PermissionCheckFacts,
  type PermissionRequestFacts,
  permissionVerdict,
  planCheck,
  planRequest,
  requestedKinds,
} from './policy';

const SITE = 'https://meet.example';
const PAGE = `${SITE}/room/42?name=x#chat`;
const REFUSE = { action: 'refuse' };

/** A request as the top frame of a tab at `PAGE` makes it. */
const request = (changes: Partial<PermissionRequestFacts> = {}): PermissionRequestFacts => ({
  permission: 'notifications',
  requestingUrl: PAGE,
  tabUrl: PAGE,
  frameOrigins: [SITE],
  ...changes,
});

/** A check as the top frame of a tab at `PAGE` makes it. */
const check = (changes: Partial<PermissionCheckFacts> = {}): PermissionCheckFacts => ({
  permission: 'notifications',
  requestingOrigin: `${SITE}/`,
  tabUrl: PAGE,
  frameOrigins: [SITE],
  ...changes,
});

describe('permissionVerdict', () => {
  it('allows only what needs no question', () => {
    for (const permission of ['fullscreen', 'pointerLock', 'clipboard-sanitized-write']) {
      expect(permissionVerdict(permission), permission).toBe('allow');
    }
  });

  it('asks for what a person decides per site', () => {
    for (const permission of ['media', 'geolocation', 'notifications', 'clipboard-read']) {
      expect(permissionVerdict(permission), permission).toBe('ask');
    }
  });

  it('refuses every other name Electron 45 knows, and any name it does not', () => {
    for (const permission of [
      'ar',
      'automatic-fullscreen',
      'background-fetch',
      'background-sync',
      'captured-surface-control',
      'deprecated-sync-clipboard-read',
      'display-capture',
      'fileSystem',
      'geolocation-approximate',
      'hand-tracking',
      'hid',
      'idle-detection',
      'keyboardLock',
      'local-fonts',
      'local-network',
      'local-network-access',
      'loopback-network',
      'mediaKeySystem',
      'midi',
      'midiSysex',
      'nfc',
      'openExternal',
      'payment-handler',
      'periodic-background-sync',
      'persistent-storage',
      'screen-wake-lock',
      'sensors',
      'serial',
      'smart-card',
      'speaker-selection',
      'storage-access',
      'system-wake-lock',
      'top-level-storage-access',
      'usb',
      'vr',
      'web-app-installation',
      'web-printing',
      'window-management',
      'unknown',
      'a-permission-of-next-year',
      '',
      'MEDIA',
      'constructor',
      '__proto__',
      'toString',
    ]) {
      expect(permissionVerdict(permission), permission).toBe('deny');
    }
  });
});

describe('requestedKinds', () => {
  it('names the kind of each asked permission', () => {
    expect(requestedKinds('geolocation', undefined)).toEqual(['location']);
    expect(requestedKinds('notifications', undefined)).toEqual(['notifications']);
    expect(requestedKinds('clipboard-read', undefined)).toEqual(['clipboard']);
  });

  it('reads the camera and the microphone out of a media request, camera first', () => {
    expect(requestedKinds('media', ['video'])).toEqual(['camera']);
    expect(requestedKinds('media', ['audio'])).toEqual(['microphone']);
    expect(requestedKinds('media', ['audio', 'video'])).toEqual(['camera', 'microphone']);
    expect(requestedKinds('media', ['video', 'audio'])).toEqual(['camera', 'microphone']);
    expect(requestedKinds('media', ['video', 'video'])).toEqual(['camera']);
  });

  it('finds nothing to ask in a media request that names no device, or one it does not know', () => {
    for (const mediaTypes of [
      undefined,
      null,
      [],
      'video',
      { 0: 'video', length: 1 },
      ['screen'],
      ['video', 'screen'],
      ['video', 7],
      [['video']],
      ['VIDEO'],
      ['constructor'],
    ]) {
      expect(requestedKinds('media', mediaTypes), JSON.stringify(mediaTypes)).toEqual([]);
    }
  });

  it('finds nothing to ask in a permission that is not asked for', () => {
    expect(requestedKinds('fullscreen', undefined)).toEqual([]);
    expect(requestedKinds('display-capture', ['video'])).toEqual([]);
    expect(requestedKinds('constructor', ['video'])).toEqual([]);
  });
});

describe('checkedKind', () => {
  it('names the one kind a check is about', () => {
    expect(checkedKind('geolocation', undefined)).toBe('location');
    expect(checkedKind('notifications', undefined)).toBe('notifications');
    expect(checkedKind('clipboard-read', undefined)).toBe('clipboard');
    expect(checkedKind('media', 'video')).toBe('camera');
    expect(checkedKind('media', 'audio')).toBe('microphone');
  });

  it('names none for a media check that does not say which device, and for other permissions', () => {
    for (const mediaType of [undefined, null, 'unknown', '', 'VIDEO', 7, ['video'], 'toString']) {
      expect(checkedKind('media', mediaType), String(mediaType)).toBeNull();
    }
    expect(checkedKind('fullscreen', 'video')).toBeNull();
    expect(checkedKind('hid', undefined)).toBeNull();
  });
});

describe('isTrustworthyOrigin', () => {
  it('trusts https, this computer over http, and local files', () => {
    for (const origin of [
      'https://example.com',
      'https://example.com:8443',
      'https://xn--bcher-kva.example',
      'http://localhost',
      'http://localhost:4200',
      'http://127.0.0.1:8080',
      'http://[::1]:3000',
      FILE_ORIGIN,
    ]) {
      expect(isTrustworthyOrigin(origin), origin).toBe(true);
    }
  });

  it('trusts nothing else', () => {
    for (const origin of [
      'http://example.com',
      'http://localhost.example.com',
      'http://localhost.',
      'http://127.0.0.2',
      'http://192.168.1.10',
      'http://[::2]',
      'http://0.0.0.0',
      'ws://localhost',
      'ftp://localhost',
      'oriel://settings',
      'null',
      '',
      'localhost',
      'not an origin',
    ]) {
      expect(isTrustworthyOrigin(origin), origin).toBe(false);
    }
  });
});

describe('planRequest', () => {
  it('lets the person decide for the origin of a tab’s own page', () => {
    expect(planRequest(request())).toEqual({
      action: 'ask',
      origin: SITE,
      kinds: ['notifications'],
    });
    expect(planRequest(request({ permission: 'geolocation' }))).toEqual({
      action: 'ask',
      origin: SITE,
      kinds: ['location'],
    });
    expect(
      planRequest(
        request({
          permission: 'media',
          mediaTypes: ['audio', 'video'],
          securityOrigin: `${SITE}/`,
        }),
      ),
    ).toEqual({ action: 'ask', origin: SITE, kinds: ['camera', 'microphone'] });
  });

  it('asks for this computer over http and for local files', () => {
    const local = 'http://127.0.0.1:4310/permission';
    expect(
      planRequest(
        request({ requestingUrl: local, tabUrl: local, frameOrigins: ['http://127.0.0.1:4310'] }),
      ),
    ).toEqual({ action: 'ask', origin: 'http://127.0.0.1:4310', kinds: ['notifications'] });

    const file = 'file:///Users/someone/page.html';
    expect(
      planRequest(
        request({
          permission: 'media',
          mediaTypes: ['video'],
          requestingUrl: file,
          // Another file: every local file is one site.
          tabUrl: 'file:///Users/someone/other.html',
          frameOrigins: ['file://'],
          securityOrigin: 'file:///',
        }),
      ),
    ).toEqual({ action: 'ask', origin: 'file://', kinds: ['camera'] });
  });

  it('asks for a frame of the tab’s own origin', () => {
    expect(
      planRequest(
        request({ requestingUrl: `${SITE}/embedded/widget`, frameOrigins: [SITE, SITE] }),
      ),
    ).toEqual({ action: 'ask', origin: SITE, kinds: ['notifications'] });
  });

  it('answers what is not asked for without looking at who asks', () => {
    const stranger = {
      requestingUrl: 'http://tracker.example/',
      tabUrl: undefined,
      frameOrigins: [],
    };
    expect(planRequest(request({ permission: 'fullscreen', ...stranger }))).toEqual({
      action: 'allow',
    });
    expect(planRequest(request({ permission: 'hid' }))).toEqual(REFUSE);
    expect(planRequest(request({ permission: 'display-capture', mediaTypes: ['video'] }))).toEqual(
      REFUSE,
    );
    expect(planRequest(request({ permission: 'openExternal' }))).toEqual(REFUSE);
  });

  it('refuses a page that is not one of our tabs', () => {
    expect(planRequest(request({ tabUrl: undefined }))).toEqual(REFUSE);
  });

  it('refuses an address that has no origin to grant to', () => {
    for (const requestingUrl of [
      'about:blank',
      'about:srcdoc',
      'data:text/html,<p>x',
      'oriel://settings/',
      'javascript:alert(1)',
      'chrome://settings/',
      'filesystem:https://meet.example/temporary/a',
      'blob:null/2f1c',
      '',
      'meet.example',
      undefined,
      null,
      7,
      { href: PAGE },
      [PAGE],
    ]) {
      expect(planRequest(request({ requestingUrl })), String(requestingUrl)).toEqual(REFUSE);
    }
  });

  it('refuses an origin that could have been rewritten on its way here', () => {
    for (const url of ['http://meet.example/room', 'http://192.168.1.10/', 'http://localhost./']) {
      const origin = new URL(url).origin;
      expect(
        planRequest(request({ requestingUrl: url, tabUrl: url, frameOrigins: [origin] })),
        url,
      ).toEqual(REFUSE);
    }
  });

  it('refuses a frame of another origin than the tab’s own', () => {
    for (const requestingUrl of [
      'https://ads.example/frame',
      'https://www.meet.example/room/42',
      'https://meet.example:8443/room/42',
      'https://meet.example.evil.example/room/42',
      'http://meet.example/room/42',
    ]) {
      expect(
        planRequest(request({ requestingUrl, frameOrigins: [new URL(requestingUrl).origin] })),
        requestingUrl,
      ).toEqual(REFUSE);
    }
  });

  it('refuses a tab whose own address has no origin, or another one', () => {
    for (const tabUrl of ['oriel://newtab/', 'about:blank', '', 'https://other.example/']) {
      expect(planRequest(request({ tabUrl })), tabUrl).toEqual(REFUSE);
    }
  });

  it('refuses a document that sits at the site’s address without being in the site', () => {
    // A sandboxed document keeps its address; Chromium gives it no origin.
    expect(planRequest(request({ frameOrigins: ['null'] }))).toEqual(REFUSE);
    // Two frames at the same address, one of them sandboxed: it cannot be told which one asked.
    expect(planRequest(request({ frameOrigins: [SITE, 'null'] }))).toEqual(REFUSE);
    // No frame at that address at all: it went away, or the address was made up.
    expect(planRequest(request({ frameOrigins: [] }))).toEqual(REFUSE);
    for (const origin of ['https://ads.example', '', undefined, null, 7, { origin: SITE }]) {
      expect(planRequest(request({ frameOrigins: [origin] })), String(origin)).toEqual(REFUSE);
    }
  });

  it('refuses a media request that Chromium checked against another origin', () => {
    const media = { permission: 'media', mediaTypes: ['video'] };
    for (const securityOrigin of ['https://ads.example/', 'null', '', null, 7]) {
      expect(planRequest(request({ ...media, securityOrigin })), String(securityOrigin)).toEqual(
        REFUSE,
      );
    }
  });

  it('refuses a media request that names no device it knows', () => {
    // Before Electron 45 a screen capture came as `media` with no device: granting it would have shared the screen.
    for (const mediaTypes of [undefined, [], ['screen'], ['video', 'screen'], 'video']) {
      expect(
        planRequest(request({ permission: 'media', mediaTypes })),
        JSON.stringify(mediaTypes),
      ).toEqual(REFUSE);
    }
  });

  it('gives a blob document the origin of the page that made it', () => {
    const blob = 'blob:https://meet.example/2f1c7c0e';
    expect(planRequest(request({ requestingUrl: blob, tabUrl: blob }))).toEqual({
      action: 'ask',
      origin: SITE,
      kinds: ['notifications'],
    });
    expect(
      planRequest(request({ requestingUrl: blob, tabUrl: blob, frameOrigins: ['null'] })),
    ).toEqual(REFUSE);
  });
});

describe('planCheck', () => {
  it('says which remembered answer decides a check from a tab’s own page', () => {
    expect(planCheck(check())).toEqual({
      action: 'remembered',
      origin: SITE,
      kind: 'notifications',
    });
    expect(
      planCheck(
        check({
          permission: 'media',
          mediaType: 'audio',
          embeddingOrigin: `${SITE}/`,
          securityOrigin: `${SITE}/`,
        }),
      ),
    ).toEqual({ action: 'remembered', origin: SITE, kind: 'microphone' });
    expect(
      planCheck(
        check({
          permission: 'geolocation',
          requestingOrigin: 'file:///',
          tabUrl: 'file:///Users/someone/map.html',
          frameOrigins: ['file://'],
        }),
      ),
    ).toEqual({ action: 'remembered', origin: 'file://', kind: 'location' });
  });

  it('goes by the origin alone when no page checks', () => {
    // A service worker about to show a notification: Electron gives no web contents.
    expect(planCheck(check({ tabUrl: null, frameOrigins: [] }))).toEqual({
      action: 'remembered',
      origin: SITE,
      kind: 'notifications',
    });
    expect(
      planCheck(
        check({ tabUrl: null, frameOrigins: [], requestingOrigin: 'http://shop.example/' }),
      ),
    ).toEqual(REFUSE);
  });

  it('answers what is not asked for without looking at who checks', () => {
    const stranger = { requestingOrigin: 'null', tabUrl: undefined, frameOrigins: [] };
    expect(planCheck(check({ permission: 'clipboard-sanitized-write', ...stranger }))).toEqual({
      action: 'allow',
    });
    for (const permission of ['hid', 'serial', 'usb', 'local-fonts', 'storage-access', 'unknown']) {
      expect(planCheck(check({ permission })), permission).toEqual(REFUSE);
    }
  });

  it('refuses a page that is not one of our tabs', () => {
    expect(planCheck(check({ tabUrl: undefined }))).toEqual(REFUSE);
  });

  it('refuses an origin that is none, or that could have been rewritten', () => {
    for (const requestingOrigin of [
      'null',
      '',
      'about:blank',
      'oriel://settings/',
      'http://meet.example/',
      undefined,
      null,
      7,
      [`${SITE}/`],
    ]) {
      expect(
        planCheck(check({ requestingOrigin, tabUrl: null })),
        String(requestingOrigin),
      ).toEqual(REFUSE);
    }
  });

  it('refuses a check on behalf of another origin than the tab’s own', () => {
    expect(planCheck(check({ requestingOrigin: 'https://ads.example/' }))).toEqual(REFUSE);
    expect(planCheck(check({ tabUrl: 'https://other.example/' }))).toEqual(REFUSE);
    expect(planCheck(check({ tabUrl: 'oriel://newtab/' }))).toEqual(REFUSE);
  });

  it('refuses a frame that is not really in the tab’s site', () => {
    expect(planCheck(check({ frameOrigins: ['null'] }))).toEqual(REFUSE);
    expect(planCheck(check({ frameOrigins: [SITE, 'https://ads.example'] }))).toEqual(REFUSE);
    expect(planCheck(check({ frameOrigins: [] }))).toEqual(REFUSE);
  });

  it('refuses a frame embedded in another site, and a check Chromium made against another origin', () => {
    expect(planCheck(check({ embeddingOrigin: 'https://portal.example/' }))).toEqual(REFUSE);
    expect(planCheck(check({ embeddingOrigin: 'null' }))).toEqual(REFUSE);
    expect(
      planCheck(
        check({ permission: 'media', mediaType: 'video', securityOrigin: 'https://ads.example/' }),
      ),
    ).toEqual(REFUSE);
    expect(planCheck(check({ tabUrl: null, embeddingOrigin: 'https://portal.example/' }))).toEqual(
      REFUSE,
    );
  });

  it('refuses a media check that does not say which device', () => {
    for (const mediaType of [undefined, 'unknown', 'screen']) {
      expect(planCheck(check({ permission: 'media', mediaType })), String(mediaType)).toEqual(
        REFUSE,
      );
    }
  });
});
