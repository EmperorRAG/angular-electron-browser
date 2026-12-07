import { describe, expect, it } from 'vitest';
import { permissionVerdict } from '../permissions/policy';
import { placeholderResponse } from './placeholder-protocol';
import { browserUserAgent } from './user-agent';

describe('browserUserAgent', () => {
  it('drops the app and Electron tokens and keeps what Chrome sends', () => {
    expect(
      browserUserAgent(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) oriel/0.0.0 Chrome/156.0.0.0 Electron/45.6.1 Safari/537.36',
      ),
    ).toBe(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
    );
    expect(
      browserUserAgent(
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Oriel/1.2.3 Chrome/156.0.0.0 Electron/45.6.1 Safari/537.36',
      ),
    ).toBe(
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
    );
  });
});

describe('permissionVerdict', () => {
  it('allows what needs no prompt, asks for what a person decides and denies the rest', () => {
    expect(permissionVerdict('fullscreen')).toBe('allow');
    expect(permissionVerdict('clipboard-sanitized-write')).toBe('allow');
    expect(permissionVerdict('media')).toBe('ask');
    expect(permissionVerdict('geolocation')).toBe('ask');
    expect(permissionVerdict('notifications')).toBe('ask');
    expect(permissionVerdict('clipboard-read')).toBe('ask');
    for (const permission of [
      'display-capture',
      'hid',
      'serial',
      'usb',
      'midi',
      'midiSysex',
      'idle-detection',
      'openExternal',
      'a-permission-from-the-future',
    ]) {
      expect(permissionVerdict(permission), permission).toBe('deny');
    }
  });
});

describe('placeholderResponse', () => {
  const request = (url: string, initiatorOrigin?: string | null) =>
    Object.assign(new Request(url), initiatorOrigin === undefined ? {} : { initiatorOrigin });

  it('serves a blank, script-less entry for an Oriel page the browser opened', async () => {
    const response = placeholderResponse(request('oriel://settings/privacy'));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-security-policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    expect(await response.text()).toBe('<!doctype html><title>Settings</title>');
  });

  it('serves nothing to web content, whatever its origin', () => {
    expect(placeholderResponse(request('oriel://settings/', 'https://example.com')).status).toBe(
      404,
    );
    expect(placeholderResponse(request('oriel://settings/', 'null')).status).toBe(404);
    expect(placeholderResponse(request('oriel://settings/', null)).status).toBe(404);
  });

  it('serves nothing for the window UI’s host or an unknown page', () => {
    expect(placeholderResponse(request('oriel://chrome/')).status).toBe(404);
    expect(placeholderResponse(request('oriel://nothing/')).status).toBe(404);
  });
});
