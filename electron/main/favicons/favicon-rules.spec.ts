import { describe, expect, it } from 'vitest';
import {
  faviconAddress,
  faviconKey,
  faviconKeyOf,
  iconType,
  isFaviconKey,
  isFaviconSource,
  MAX_FAVICON_BYTES,
  siteOf,
} from './favicon-rules';

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);
const text = (value: string): Uint8Array => new TextEncoder().encode(value);

describe('favicon keys', () => {
  it('gives an address the same key every time, and another address another key', () => {
    const key = faviconKey('https://example.com/favicon.ico');
    expect(isFaviconKey(key)).toBe(true);
    expect(faviconKey('https://example.com/favicon.ico')).toBe(key);
    expect(faviconKey('https://example.com/favicon.png')).not.toBe(key);
  });

  it('reads the key back from the address the window UI is given', () => {
    const key = faviconKey('https://example.com/favicon.ico');
    expect(faviconAddress(key)).toBe(`oriel://chrome/_favicon/${key}`);
    expect(faviconKeyOf(faviconAddress(key))).toBe(key);
  });

  it.each([
    ['oriel://chrome/_favicon/'],
    ['oriel://chrome/_favicon/abc'],
    ['oriel://chrome/_favicon/../index.html'],
    [`oriel://chrome/_favicon/${'a'.repeat(32)}/more`],
    [`oriel://chrome/_favicon/${'A'.repeat(32)}`],
    [`oriel://newtab/_favicon/${'a'.repeat(32)}`],
    [`https://chrome/_favicon/${'a'.repeat(32)}`],
    [`oriel://chrome/favicon/${'a'.repeat(32)}`],
    ['not an address'],
  ])('finds no key in %s', (address) => {
    expect(faviconKeyOf(address)).toBeNull();
  });
});

describe('isFaviconSource', () => {
  it('takes icons from the web and icons written into the page', () => {
    expect(isFaviconSource('https://example.com/favicon.ico')).toBe(true);
    expect(isFaviconSource('http://example.com/icon.png')).toBe(true);
    expect(isFaviconSource('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>')).toBe(
      true,
    );
  });

  it('takes nothing else', () => {
    expect(isFaviconSource('file:///etc/passwd')).toBe(false);
    expect(isFaviconSource('oriel://chrome/index.html')).toBe(false);
    expect(isFaviconSource('data:text/html,<p>hello</p>')).toBe(false);
    expect(isFaviconSource('javascript:alert(1)')).toBe(false);
    expect(isFaviconSource(`data:image/png;base64,${'A'.repeat(2 * MAX_FAVICON_BYTES)}`)).toBe(
      false,
    );
  });
});

describe('siteOf', () => {
  it('is the origin of a web page', () => {
    expect(siteOf('https://example.com/a/b?c#d')).toBe('https://example.com');
    expect(siteOf('http://localhost:4310/hello')).toBe('http://localhost:4310');
  });

  it('is nothing for what is not a web page', () => {
    expect(siteOf('oriel://newtab/')).toBeNull();
    expect(siteOf('file:///home/me/page.html')).toBeNull();
    expect(siteOf('about:blank')).toBeNull();
    expect(siteOf('')).toBeNull();
  });
});

describe('iconType', () => {
  it.each([
    ['image/png', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0)],
    ['image/x-icon', bytes(0, 0, 1, 0, 1, 0)],
    ['image/jpeg', bytes(0xff, 0xd8, 0xff, 0xe0)],
    ['image/gif', text('GIF89a')],
    ['image/webp', text('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ')],
    ['image/avif', bytes(0, 0, 0, 0x1c, ...text('ftypavif'))],
    ['image/svg+xml', text('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ['image/svg+xml', text('﻿<?xml version="1.0"?>\n<!-- an icon -->\n<svg>')],
    ['image/svg+xml', text('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd">\n<SVG >')],
  ])('knows %s by its bytes', (type, image) => {
    expect(iconType(image)).toBe(type);
  });

  it.each([
    ['nothing', bytes()],
    ['a web page', text('<!DOCTYPE html><html><body>Not found</body></html>')],
    ['plain text', text('Not found')],
    ['a script that mentions svg', text('alert("<svg>")')],
    ['a cursor file', bytes(0, 0, 2, 0)],
    ['a RIFF file that is not WebP', text('RIFF\u0000\u0000\u0000\u0000WAVEfmt ')],
  ])('takes %s for no image', (_name, image) => {
    expect(iconType(image)).toBeNull();
  });

  it('takes an image that is too large for no image', () => {
    const large = new Uint8Array(MAX_FAVICON_BYTES + 1);
    large.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(iconType(large)).toBeNull();
    expect(iconType(large.subarray(0, MAX_FAVICON_BYTES))).toBe('image/png');
  });
});
