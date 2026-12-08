import { describe, expect, it } from 'vitest';

import { originLabel, permissionOrigin } from './origin';

describe('permissionOrigin', () => {
  it.each([
    ['https://example.com/', 'https://example.com'],
    ['https://example.com', 'https://example.com'],
    ['https://example.com/a/page.html?q=1#part', 'https://example.com'],
    ['http://example.com/', 'http://example.com'],
    ['http://localhost:4200/app', 'http://localhost:4200'],
    ['http://127.0.0.1:8080/', 'http://127.0.0.1:8080'],
    ['http://[::1]:3000/x', 'http://[::1]:3000'],
    // The parser's form: lower case, and no port when it is the default of the scheme.
    ['HTTPS://EXAMPLE.COM/Path', 'https://example.com'],
    ['https://example.com:443/', 'https://example.com'],
    ['http://example.com:80/', 'http://example.com'],
    ['https://example.com:8443/', 'https://example.com:8443'],
    ['https://example.com:80/', 'https://example.com:80'],
    ['http://example.com:443/', 'http://example.com:443'],
    ['https://example.com:0443/', 'https://example.com'],
    // A sign-in is not part of an origin.
    ['https://user:secret@example.com/', 'https://example.com'],
    ['https://user@example.com:8443/', 'https://example.com:8443'],
    // Another host is another origin.
    ['https://www.example.com/', 'https://www.example.com'],
    ['https://app.example.com/', 'https://app.example.com'],
    ['https://example.com./', 'https://example.com.'],
    // An internationalised host in its ASCII form.
    ['https://пример.рф/страница', 'https://xn--e1afmkfd.xn--p1ai'],
    ['https://bücher.example/', 'https://xn--bcher-kva.example'],
    ['https://xn--bcher-kva.example/', 'https://xn--bcher-kva.example'],
    // Spaces around an address are not part of it.
    ['  https://example.com/  ', 'https://example.com'],
  ])('stores %s under %s', (url, origin) => {
    expect(permissionOrigin(url)).toBe(origin);
  });

  it.each([
    'file:///Users/someone/page.html',
    'file:///C:/Users/someone/page.html',
    'file://server/share/page.html',
    'file://localhost/tmp/page.html',
    'FILE:///tmp/a.html',
    'file:/tmp/a.html',
    'file:///tmp/a%20b.html?x#y',
    'file:///',
    'file://',
  ])('stores the local file %s under file://', (url) => {
    expect(permissionOrigin(url)).toBe('file://');
  });

  it.each([
    ['blob:https://example.com/1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed', 'https://example.com'],
    ['blob:https://example.com:8443/1b9d6bcd', 'https://example.com:8443'],
    ['blob:http://localhost:4200/1b9d6bcd', 'http://localhost:4200'],
    ['blob:HTTPS://Example.com:443/1b9d6bcd', 'https://example.com'],
    ['blob:file:///1b9d6bcd', 'file://'],
  ])('stores %s under the origin of the page that made it, %s', (url, origin) => {
    expect(permissionOrigin(url)).toBe(origin);
  });

  it.each([
    // Oriel's own pages, and pages that have no origin of their own.
    'oriel://settings/',
    'oriel://chrome/',
    'oriel://newtab',
    'about:blank',
    'about:srcdoc',
    'data:text/html,<p>hi</p>',
    'javascript:alert(1)',
    // Other schemes.
    'chrome://settings',
    'devtools://devtools/bundled/inspector.html',
    'chrome-extension://abcdefghijklmnop/page.html',
    'view-source:https://example.com/',
    'filesystem:https://example.com/temporary/file.txt',
    'ws://example.com/socket',
    'wss://example.com/socket',
    'ftp://example.com/file',
    'mailto:someone@example.com',
    'tel:12345',
    // A blob that belongs to no web page or file.
    'blob:null/1b9d6bcd',
    'blob:',
    'blob:1b9d6bcd',
    'blob:blob:https://example.com/1b9d6bcd',
    'blob:oriel://settings/1b9d6bcd',
    'blob:data:text/html,hi',
    // Text that is no address.
    '',
    '   ',
    'null',
    'undefined',
    'example.com',
    'www.example.com/path',
    '//example.com/',
    '/path/only',
    'https://',
    'https://exa mple.com/',
    'https://example.com:99999/',
    'http://[::1',
  ])('has no origin for %j', (url) => {
    expect(permissionOrigin(url)).toBeNull();
  });

  it('gives pages of one site one origin, and pages of two sites two', () => {
    const same = [
      'https://example.com/',
      'https://example.com/a?b#c',
      'HTTPS://EXAMPLE.COM:443/z',
      'https://user:pw@example.com/login',
      'blob:https://example.com/1b9d6bcd',
    ];
    expect(new Set(same.map(permissionOrigin))).toEqual(new Set(['https://example.com']));
    const different = [
      'https://example.com/',
      'http://example.com/',
      'https://example.com:8443/',
      'https://www.example.com/',
      'https://example.org/',
      'file:///tmp/a.html',
    ];
    expect(new Set(different.map(permissionOrigin)).size).toBe(different.length);
  });

  it.each([
    'https://example.com/a?b#c',
    'http://localhost:4200/app',
    'https://user:pw@www.example.com:8443/',
    'http://[::1]:3000/x',
    'https://пример.рф/',
    'file:///tmp/a.html',
    'blob:https://example.com/1b9d6bcd',
  ])('gives %s an origin that is its own origin, and nothing more', (url) => {
    const origin = permissionOrigin(url);
    expect(origin).not.toBeNull();
    expect(permissionOrigin(origin ?? '')).toBe(origin);
    expect(origin).toMatch(/^(?:https?:\/\/[a-z0-9.[\]:-]+|file:\/\/)$/);
  });

  it.each([
    'https://example.com/a?b#c',
    'http://example.com:80/',
    'https://example.com:8443/x',
    'http://localhost:4200/app',
    'https://user:pw@www.example.com/',
    'http://[2001:db8::1]:8080/',
    'https://пример.рф/',
    'https://example.com./',
  ])('agrees with the URL standard about the origin of %s', (url) => {
    expect(permissionOrigin(url)).toBe(new URL(url).origin);
  });
});

describe('originLabel', () => {
  it.each([
    ['https://example.com', 'example.com'],
    ['http://example.com', 'example.com'],
    ['http://localhost:4200', 'localhost:4200'],
    ['https://example.com:8443', 'example.com:8443'],
    ['http://127.0.0.1:8080', '127.0.0.1:8080'],
    ['http://[::1]:3000', '[::1]:3000'],
    // The port only when it is not the default of the scheme.
    ['https://example.com:443', 'example.com'],
    ['http://example.com:80', 'example.com'],
    ['https://example.com:80', 'example.com:80'],
    ['http://example.com:443', 'example.com:443'],
    // The host as it is stored.
    ['https://www.example.com', 'www.example.com'],
    ['https://app.example.com', 'app.example.com'],
    ['https://xn--e1afmkfd.xn--p1ai', 'xn--e1afmkfd.xn--p1ai'],
    ['HTTPS://EXAMPLE.COM', 'example.com'],
    // An address is read as its origin.
    ['https://example.com/', 'example.com'],
    ['https://example.com/path?q=1#part', 'example.com'],
    ['https://user:secret@example.com:8443/', 'example.com:8443'],
  ])('calls %s %s', (origin, label) => {
    expect(originLabel(origin)).toBe(label);
  });

  it.each(['file://', 'file:///', 'file:///Users/someone/page.html', 'FILE://'])(
    'calls %s "This file"',
    (origin) => {
      expect(originLabel(origin)).toBe('This file');
    },
  );

  it.each([
    'oriel://settings',
    'about:blank',
    'blob:https://example.com/1b9d6bcd',
    'null',
    'not an origin',
    '',
  ])('gives %j back as it is', (text) => {
    expect(originLabel(text)).toBe(text);
  });

  it.each([
    ['https://example.com/a/page.html', 'example.com'],
    ['https://user:pw@www.example.com:443/', 'www.example.com'],
    ['http://localhost:4200/app', 'localhost:4200'],
    ['blob:https://example.com:8443/1b9d6bcd', 'example.com:8443'],
    ['https://пример.рф/', 'xn--e1afmkfd.xn--p1ai'],
    ['file:///Users/someone/page.html', 'This file'],
    ['blob:file:///1b9d6bcd', 'This file'],
  ])('names the origin of %s as %s', (url, label) => {
    expect(originLabel(permissionOrigin(url) ?? '')).toBe(label);
  });
});
