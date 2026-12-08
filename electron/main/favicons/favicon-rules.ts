/**
 * The rules of site icons: what they are kept under, where the window UI shows them from, and which bytes count
 * as an image. Pure: it reads what it is given and nothing else.
 *
 * The window UI never fetches anything from the web. The main process fetches a page's icon through the page's
 * own session and serves it to the UI at `oriel://chrome/_favicon/<key>`.
 */
import { createHash } from 'node:crypto';
import { ORIEL_SCHEME, UI_HOST } from '@oriel/contract';

export const FAVICON_PATH = '/_favicon/';
/** Icons are small. Anything larger is not kept. */
export const MAX_FAVICON_BYTES = 1024 * 1024;
const KEY = /^[0-9a-f]{32}$/;
const SOURCE = /^(?:https?:|data:image\/)/i;

export function isFaviconKey(value: unknown): value is string {
  return typeof value === 'string' && KEY.test(value);
}

/** The name an icon is kept under: the same for the same address, and safe in a path and in a file name. */
export function faviconKey(iconUrl: string): string {
  return createHash('sha256').update(iconUrl).digest('hex').slice(0, 32);
}

/** Where the window UI shows the icon from. */
export function faviconAddress(key: string): string {
  return `${ORIEL_SCHEME}://${UI_HOST}${FAVICON_PATH}${key}`;
}

/** The key in an `oriel://chrome/_favicon/<key>` address, or `null` when the address is not one. */
export function faviconKeyOf(requestUrl: string): string | null {
  if (!URL.canParse(requestUrl)) {
    return null;
  }
  const url = new URL(requestUrl);
  if (
    url.protocol !== `${ORIEL_SCHEME}:` ||
    url.hostname !== UI_HOST ||
    !url.pathname.startsWith(FAVICON_PATH)
  ) {
    return null;
  }
  const key = url.pathname.slice(FAVICON_PATH.length);
  return isFaviconKey(key) ? key : null;
}

/** An icon comes from the web, or is written into the page itself as a `data:` address. */
export function isFaviconSource(url: string): boolean {
  return SOURCE.test(url) && url.length <= 2 * MAX_FAVICON_BYTES;
}

/**
 * The site a page belongs to, for remembering which icon it shows: its origin. `null` for an address that has
 * none, or that is not a web page.
 */
export function siteOf(pageUrl: string): string | null {
  if (!URL.canParse(pageUrl)) {
    return null;
  }
  const url = new URL(pageUrl);
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
}

const starts = (bytes: Uint8Array, signature: readonly number[], at = 0): boolean =>
  bytes.length >= at + signature.length &&
  signature.every((byte, index) => bytes[at + index] === byte);
const ascii = (text: string): number[] => [...text].map((letter) => letter.charCodeAt(0));

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ICO = [0x00, 0x00, 0x01, 0x00];
const JPEG = [0xff, 0xd8, 0xff];
const GIF = ascii('GIF8');
const RIFF = ascii('RIFF');
const WEBP = ascii('WEBP');
const FTYP = ascii('ftyp');
const AVIF = ascii('avif');
/** An SVG document: an XML declaration, comments and a doctype may come before its root element. */
const SVG = /^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i;
const SVG_HEAD_BYTES = 4096;

/**
 * The image type of some bytes, told from the bytes themselves, or `null` when they are not an image the UI
 * shows. What a server calls its icon is not asked: many call a PNG `image/x-icon`, or call nothing at all.
 */
export function iconType(bytes: Uint8Array): string | null {
  if (bytes.length === 0 || bytes.length > MAX_FAVICON_BYTES) {
    return null;
  }
  if (starts(bytes, PNG)) {
    return 'image/png';
  }
  if (starts(bytes, ICO)) {
    return 'image/x-icon';
  }
  if (starts(bytes, JPEG)) {
    return 'image/jpeg';
  }
  if (starts(bytes, GIF)) {
    return 'image/gif';
  }
  if (starts(bytes, RIFF) && starts(bytes, WEBP, 8)) {
    return 'image/webp';
  }
  if (starts(bytes, FTYP, 4) && starts(bytes, AVIF, 8)) {
    return 'image/avif';
  }
  const head = new TextDecoder('utf-8').decode(bytes.subarray(0, SVG_HEAD_BYTES));
  return SVG.test(head.replace(/^﻿/, '')) ? 'image/svg+xml' : null;
}
