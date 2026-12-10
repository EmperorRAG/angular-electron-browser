/**
 * The rules of fetching a picture again (`picture-fetch.ts` follows them), as functions over plain data: which
 * addresses may be asked, which of the addresses a host names may be connected to, what an answer means, and
 * whether its bytes are a picture Oriel reads. The page that holds the picture, the server that sends it and
 * the name server that names its host are all strangers: nothing any of them says is taken on trust.
 *
 * Pure: no disk, no network and no clock. Only `node:net`'s `isIP` is used, to know an address when it sees one.
 */
import { isIP } from 'node:net';

import {
  MAX_PICTURE_BYTES,
  MAX_PICTURE_PIXELS,
  MAX_PICTURE_SIDE,
  type PictureMime,
} from '../../../engines/reader-protocol';
import { pictureSize } from '../../../engines/picture-header';
import {
  type AddressRule,
  allowedAddress,
  byteCount,
  MAX_ADDRESS_LENGTH,
  MAX_HOPS,
  redirectTarget,
} from '../../ai/download-rules';

/** One deadline over every hop of one picture: each look-up, connection, header and byte. */
export const PICTURE_FETCH_MS = 20_000;
/** How many redirects one picture may follow. */
export const PICTURE_HOPS = MAX_HOPS;

/**
 * `url` as it is asked for, or `null` when it may not be: `https:` to a host named as one out on the internet
 * (or loopback `http:` under the tests' rule), no user name or password, not too long, without its fragment,
 * and at the scheme's own port. A server could name any other port in a redirect, one Chromium refuses its tabs
 * among them (25, 22, 6379), and send main alone there: so `https:` asks 443 and nothing else. The tests'
 * loopback keeps its ports, which the fixture site's server picks.
 */
export function allowedPicture(url: string, rule: AddressRule): string | null {
  const allowed = allowedAddress(url, rule);
  if (allowed === null) return null;
  // The parser writes no port that is the scheme's own: any port it keeps is another.
  const { protocol, port } = new URL(allowed);
  return protocol === 'https:' && port !== '' ? null : allowed;
}

/**
 * Where a redirect from `from` leads, or `null` when it may not be followed: no `location`, one that names no
 * address or one the address rule refuses (`allowedPicture`'s, its port too), or one hop too many. `followed` is
 * how many redirects led to `from`.
 */
export function nextHop(
  from: string,
  location: string | null,
  followed: number,
  rule: AddressRule,
): string | null {
  const next = redirectTarget(from, location, followed, rule);
  return next === null ? null : allowedPicture(next, rule);
}

// ---------------------------------------------------------------------------------------------------------
// Addresses.

type Bytes = readonly number[];

/** The four bytes of an IPv4 address `isIP` took. */
function v4Bytes(ip: string): Bytes {
  return ip.split('.').map(Number);
}

/**
 * The sixteen bytes of an IPv6 address `isIP` took, without a zone, or `null` should it not come out whole.
 * A dotted IPv4 address at its end is two of its groups.
 */
function v6Bytes(ip: string): Bytes | null {
  let text = ip.toLowerCase();
  if (text.includes('.')) {
    const at = text.lastIndexOf(':');
    const [a = 0, b = 0, c = 0, d = 0] = v4Bytes(text.slice(at + 1));
    text = `${text.slice(0, at + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const groups = (part: string): number[] =>
    part === '' ? [] : part.split(':').map((group) => Number.parseInt(group, 16));
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = groups(halves[0] ?? '');
  const tail = halves.length === 2 ? groups(halves[1] ?? '') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const all = [...head, ...new Array<number>(halves.length === 2 ? missing : 0).fill(0), ...tail];
  if (all.some((group) => !Number.isInteger(group) || group < 0 || group > 0xffff)) return null;
  return all.flatMap((group) => [group >>> 8, group & 0xff]);
}

interface Range {
  readonly base: Bytes;
  readonly bits: number;
}

function inRange(address: Bytes, { base, bits }: Range): boolean {
  for (let bit = 0; bit < bits; bit++) {
    const mask = 0x80 >>> (bit & 7);
    if (((address[bit >>> 3] ?? 0) & mask) !== ((base[bit >>> 3] ?? 0) & mask)) return false;
  }
  return true;
}

const v4 = (base: string, bits: number): Range => ({ base: v4Bytes(base), bits });
const v6 = (base: string, bits: number): Range => ({ base: v6Bytes(base) ?? [], bits });

/** IPv4's special ranges: none of their addresses is one out on the internet. */
const NOT_GLOBAL_V4: readonly Range[] = [
  v4('0.0.0.0', 8),
  v4('10.0.0.0', 8),
  v4('100.64.0.0', 10),
  v4('127.0.0.0', 8),
  v4('169.254.0.0', 16),
  v4('172.16.0.0', 12),
  v4('192.0.0.0', 24),
  v4('192.0.2.0', 24),
  v4('192.88.99.0', 24),
  v4('192.168.0.0', 16),
  v4('198.18.0.0', 15),
  v4('198.51.100.0', 24),
  v4('203.0.113.0', 24),
  v4('224.0.0.0', 4),
  v4('240.0.0.0', 4),
];

/** The one part of IPv6 that is out on the internet, and the special blocks inside it. */
const GLOBAL_V6 = v6('2000::', 3);
const NOT_GLOBAL_V6: readonly Range[] = [v6('2001::', 23), v6('2001:db8::', 32), v6('3fff::', 20)];

/** An IPv4 address written as an IPv6 one: the same address. */
const MAPPED_V4 = v6('::ffff:0:0', 96);

/** IPv6 addresses that hold an IPv4 one, and where in their bytes it lies. */
const HOLDS_V4: readonly (Range & { readonly at: number })[] = [
  { ...MAPPED_V4, at: 12 },
  { ...v6('64:ff9b::', 96), at: 12 },
  { ...v6('2002::', 16), at: 2 },
];

const LOOPBACK_V4 = v4('127.0.0.0', 8);
const LOOPBACK_V6 = v6('::1', 128);

/** An address as its bytes and kind, or `null` for what is no address, or has a zone. */
function parsed(ip: string): { readonly kind: 4 | 6; readonly bytes: Bytes } | null {
  if (typeof ip !== 'string' || ip.includes('%')) return null;
  const kind = isIP(ip);
  if (kind === 4) return { kind, bytes: v4Bytes(ip) };
  const bytes = kind === 6 ? v6Bytes(ip) : null;
  return bytes ? { kind: 6, bytes } : null;
}

/** The IPv4 address an IPv6 one holds, mapped, through NAT64 or by 6to4, or `null`. */
function heldV4(bytes: Bytes): Bytes | null {
  const holder = HOLDS_V4.find((range) => inRange(bytes, range));
  return holder ? bytes.slice(holder.at, holder.at + 4) : null;
}

const isGlobalV4 = (bytes: Bytes): boolean => !NOT_GLOBAL_V4.some((range) => inRange(bytes, range));

/**
 * Whether `ip` is an address out on the internet. An allow-list: true only for an address that parses and lies
 * in no special range. An IPv6 address that holds an IPv4 one (mapped, NAT64, 6to4) is judged by that one, so a
 * private address cannot hide inside a public block. An address with a zone is never global.
 */
export function isGlobalAddress(ip: string): boolean {
  const address = parsed(ip);
  if (!address) return false;
  if (address.kind === 4) return isGlobalV4(address.bytes);
  const inner = heldV4(address.bytes);
  if (inner) return isGlobalV4(inner);
  return (
    inRange(address.bytes, GLOBAL_V6) &&
    !NOT_GLOBAL_V6.some((range) => inRange(address.bytes, range))
  );
}

/** Whether `ip` is this computer's loopback: `127.0.0.0/8`, `::1`, or a mapped `127.x`. */
export function isLoopbackAddress(ip: string): boolean {
  const address = parsed(ip);
  if (!address) return false;
  if (address.kind === 4) return inRange(address.bytes, LOOPBACK_V4);
  return inRange(address.bytes, MAPPED_V4)
    ? inRange(address.bytes.slice(12), LOOPBACK_V4)
    : inRange(address.bytes, LOOPBACK_V6);
}

/**
 * Whether a host whose name gave `addresses` may be connected to: only when there is one at least and every
 * one is global, since a name that names a private address among public ones is aimed inward. Loopback passes
 * only under the tests' rule.
 */
export function addressesAllowed(addresses: readonly string[], rule: AddressRule): boolean {
  return (
    addresses.length > 0 &&
    addresses.every((ip) => isGlobalAddress(ip) || (rule.loopbackHttp && isLoopbackAddress(ip)))
  );
}

/**
 * Whether two addresses are the same one, however each is written: an IPv4 address and its mapped IPv6 form
 * are one. Neither may have a zone.
 */
export function sameAddress(a: string, b: string): boolean {
  const canonical = (ip: string): Bytes | null => {
    const address = parsed(ip);
    if (!address) return null;
    return address.kind === 6 && inRange(address.bytes, MAPPED_V4)
      ? address.bytes.slice(12)
      : address.bytes;
  };
  const one = canonical(a);
  const two = canonical(b);
  return (
    one !== null &&
    two !== null &&
    one.length === two.length &&
    one.every((byte, index) => byte === two[index])
  );
}

// ---------------------------------------------------------------------------------------------------------
// Requests and answers.

/**
 * The `Referer` sent with `referrer`, or `null` for none: only an `http:` or `https:` address, without its
 * user name, password and fragment, and not too long.
 */
export function refererHeader(referrer: string | null): string | null {
  if (referrer === null || referrer.length > MAX_ADDRESS_LENGTH || !URL.canParse(referrer)) {
    return null;
  }
  const parsedUrl = new URL(referrer);
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') return null;
  parsedUrl.username = '';
  parsedUrl.password = '';
  parsedUrl.hash = '';
  return parsedUrl.href.length > MAX_ADDRESS_LENGTH ? null : parsedUrl.href;
}

/** The statuses that redirect a GET. */
const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/**
 * What every hop of the fetch says it is, as Chromium says it for an `<img>` of another site: main fetches a
 * picture only for a page that may not read it, so always `cross-site`. A server that keeps other sites'
 * pictures out by these headers keeps main out too.
 */
export const FETCH_METADATA: Readonly<Record<string, string>> = {
  'Sec-Fetch-Site': 'cross-site',
  'Sec-Fetch-Mode': 'no-cors',
  'Sec-Fetch-Dest': 'image',
};

export type AnswerVerdict =
  /** Ask this address next. */
  | { readonly kind: 'redirect'; readonly url: string }
  /** Read the body. */
  | { readonly kind: 'body' }
  | { readonly kind: 'refuse'; readonly why: 'address' | 'status' | 'type' | 'size' };

/**
 * What an answer's status and headers mean. `header` gives a header's value by its lower-case name, or `null`.
 * Any answer, a redirect's too, with a `Cross-Origin-Resource-Policy` other than `cross-origin` is refused as
 * `status`, the server's refusal of this use: `same-origin` and `same-site` would keep the picture from a page of
 * another site, which is the only page main fetches for, and a value Oriel does not know is taken as a no. A
 * redirect is followed only where the address rule allows; only a 200 has a body that is read, never one with
 * a `content-encoding` (none was asked for), and never one whose `content-length` is over the limit.
 */
export function judgeAnswer(
  url: string,
  followed: number,
  status: number,
  header: (name: string) => string | null,
  rule: AddressRule,
): AnswerVerdict {
  const policy = header('cross-origin-resource-policy');
  if (policy !== null && policy.trim().toLowerCase() !== 'cross-origin') {
    return { kind: 'refuse', why: 'status' };
  }
  if (REDIRECTS.has(status)) {
    const next = nextHop(url, header('location'), followed, rule);
    return next ? { kind: 'redirect', url: next } : { kind: 'refuse', why: 'address' };
  }
  if (status !== 200) return { kind: 'refuse', why: 'status' };
  const encoding = header('content-encoding');
  if (encoding !== null && encoding.trim() !== '') return { kind: 'refuse', why: 'type' };
  const declared = header('content-length');
  if (declared !== null) {
    const count = byteCount(declared);
    if (count === null || count > MAX_PICTURE_BYTES) return { kind: 'refuse', why: 'size' };
  }
  return { kind: 'body' };
}

/**
 * What a picture's bytes are, told from their first bytes alone, and held to the reader's limits: a kind of
 * picture Oriel reads (`type`), whose sides and pixels are inside the limits (`size`). Its header is read in
 * its first 256 KiB at most, so this answers the same for those bytes as for the whole.
 */
export function pictureKind(
  bytes: Uint8Array,
):
  | { readonly ok: true; readonly mime: PictureMime }
  | { readonly ok: false; readonly why: 'type' | 'size' } {
  const size = pictureSize(bytes);
  if (!size) return { ok: false, why: 'type' };
  const fits =
    size.width <= MAX_PICTURE_SIDE &&
    size.height <= MAX_PICTURE_SIDE &&
    size.width * size.height <= MAX_PICTURE_PIXELS;
  return fits ? { ok: true, mime: size.mime } : { ok: false, why: 'size' };
}
