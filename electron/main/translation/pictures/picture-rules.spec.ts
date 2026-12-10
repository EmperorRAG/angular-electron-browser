import { describe, expect, it } from 'vitest';
import {
  MAX_PICTURE_BYTES,
  MAX_PICTURE_PIXELS,
  MAX_PICTURE_SIDE,
} from '../../../engines/reader-protocol';
import { MAX_ADDRESS_LENGTH } from '../../ai/download-rules';
import {
  addressesAllowed,
  allowedPicture,
  FETCH_METADATA,
  isGlobalAddress,
  isLoopbackAddress,
  judgeAnswer,
  nextHop,
  PICTURE_FETCH_MS,
  PICTURE_HOPS,
  pictureKind,
  refererHeader,
  sameAddress,
} from './picture-rules';

const TESTS = { loopbackHttp: true };
const REAL = { loopbackHttp: false };

/** An IPv4 address from a number. */
const ip4 = (value: number): string =>
  [value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff].join('.');
const number4 = (ip: string): number =>
  ip.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);

/** A PNG's first bytes, saying `width` by `height`. */
const png = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
};

describe('the limits', () => {
  it('are one deadline of 20 seconds and five redirects', () => {
    expect(PICTURE_FETCH_MS).toBe(20_000);
    expect(PICTURE_HOPS).toBe(5);
  });
});

describe('isGlobalAddress', () => {
  const NOT_GLOBAL_V4: readonly (readonly [string, number])[] = [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.88.99.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4],
  ];

  it('refuses the first, a middle and the last address of every special IPv4 range', () => {
    for (const [base, bits] of NOT_GLOBAL_V4) {
      const first = number4(base);
      const size = 2 ** (32 - bits);
      for (const value of [first, first + Math.floor(size / 2), first + size - 1]) {
        expect(isGlobalAddress(ip4(value)), `${ip4(value)} in ${base}/${bits}`).toBe(false);
      }
    }
  });

  it('takes the addresses beside each special IPv4 range that lie in none', () => {
    const beside = new Set<number>();
    for (const [base, bits] of NOT_GLOBAL_V4) {
      const first = number4(base);
      beside.add(first - 1);
      beside.add(first + 2 ** (32 - bits));
    }
    const inSome = (value: number): boolean =>
      NOT_GLOBAL_V4.some(
        ([base, bits]) => value >= number4(base) && value < number4(base) + 2 ** (32 - bits),
      );
    const outside = [...beside].filter((value) => value >= 0 && value < 2 ** 32 && !inSome(value));
    expect(outside.length).toBeGreaterThan(15);
    for (const value of outside) {
      expect(isGlobalAddress(ip4(value)), ip4(value)).toBe(true);
    }
    for (const ip of ['1.1.1.1', '8.8.8.8', '93.184.216.34', '223.255.255.255']) {
      expect(isGlobalAddress(ip), ip).toBe(true);
    }
  });

  it('takes only 2000::/3 of IPv6, without its special blocks', () => {
    const global = [
      '2000::',
      '2001:200::1',
      '2001:4860:4860::8888',
      '2001:db9::1',
      '2606:4700:4700::1111',
      '2a00:1450:4001::1',
      '3ffe::1',
      '3fff:1000::',
      '3fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
    ];
    for (const ip of global) expect(isGlobalAddress(ip), ip).toBe(true);
    const notGlobal = [
      '::',
      '::1',
      '1fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
      '4000::',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'fec0::1',
      'ff02::1',
      // 2001::/23: Teredo and the other special blocks.
      '2001::',
      '2001:0:4136:e378:8000:63bf:3fff:fdd2',
      '2001:1ff:ffff:ffff:ffff:ffff:ffff:ffff',
      '2001:db8::',
      '2001:db8:ffff:ffff:ffff:ffff:ffff:ffff',
      '3fff::',
      '3fff:fff:ffff:ffff:ffff:ffff:ffff:ffff',
      // IPv4-compatible, deprecated: outside 2000::/3.
      '::8.8.8.8',
    ];
    for (const ip of notGlobal) expect(isGlobalAddress(ip), ip).toBe(false);
  });

  it('judges an IPv6 address that holds an IPv4 one by that one', () => {
    const cases: readonly (readonly [string, boolean])[] = [
      // Mapped.
      ['::ffff:8.8.8.8', true],
      ['::ffff:808:808', true],
      ['::ffff:10.0.0.1', false],
      ['::ffff:a00:1', false],
      ['::ffff:127.0.0.1', false],
      ['0:0:0:0:0:ffff:192.168.1.1', false],
      ['::ffff:169.254.169.254', false],
      // NAT64: how an IPv6-only network reaches every IPv4 host.
      ['64:ff9b::8.8.8.8', true],
      ['64:ff9b::808:808', true],
      ['64:ff9b::10.0.0.1', false],
      ['64:ff9b::7f00:1', false],
      ['64:ff9b::c0a8:101', false],
      ['64:ff9b::a9fe:a9fe', false],
      // Outside the NAT64 block's /96: not global, as nothing outside 2000::/3 is.
      ['64:ff9b:1::808:808', false],
      // 6to4: inside 2000::/3, so only the address it holds says.
      ['2002:808:808::1', true],
      ['2002:c0a8:101::1', false],
      ['2002:7f00:1::1', false],
      ['2002:a00:1::1', false],
      ['2002:6440:1::1', false],
    ];
    for (const [ip, global] of cases) expect(isGlobalAddress(ip), ip).toBe(global);
  });

  it('refuses an address with a zone', () => {
    for (const ip of ['fe80::1%en0', '2001:4860::8888%1', '::ffff:8.8.8.8%lo0', '8.8.8.8%1']) {
      expect(isGlobalAddress(ip), ip).toBe(false);
    }
  });

  it('refuses what does not parse as an address', () => {
    const odd = [
      '',
      'localhost',
      'example.com',
      '8.8.8',
      '08.8.8.8',
      '8.8.8.8.',
      ' 8.8.8.8',
      '8.8.8.256',
      '0x8.8.8.8',
      '134744072',
      '[2001:4860::8888]',
      '2001:4860::8888::1',
      '2001:4860:0:0:0:0:0:0:8888',
      'gggg::1',
    ];
    for (const ip of odd) expect(isGlobalAddress(ip), JSON.stringify(ip)).toBe(false);
  });
});

describe('isLoopbackAddress', () => {
  it('is this computer alone', () => {
    for (const ip of [
      '127.0.0.1',
      '127.255.255.254',
      '::1',
      '::ffff:127.0.0.1',
      '0:0:0:0:0:0:0:1',
    ]) {
      expect(isLoopbackAddress(ip), ip).toBe(true);
    }
    for (const ip of [
      '128.0.0.1',
      '10.0.0.1',
      '::',
      '::2',
      'fe80::1%lo0',
      '::1%lo0',
      '8.8.8.8',
      'localhost',
      // A loopback address through NAT64 or 6to4 is another computer's.
      '64:ff9b::7f00:1',
      '2002:7f00:1::1',
    ]) {
      expect(isLoopbackAddress(ip), ip).toBe(false);
    }
  });
});

describe('addressesAllowed', () => {
  it('needs one address at least, every one of them global', () => {
    expect(addressesAllowed([], REAL)).toBe(false);
    expect(addressesAllowed(['8.8.8.8'], REAL)).toBe(true);
    expect(addressesAllowed(['8.8.8.8', '2001:4860::8888'], REAL)).toBe(true);
  });

  it('refuses a host that names a private address among public ones, wherever it stands', () => {
    expect(addressesAllowed(['8.8.8.8', '10.0.0.1'], REAL)).toBe(false);
    expect(addressesAllowed(['10.0.0.1', '8.8.8.8'], REAL)).toBe(false);
    expect(addressesAllowed(['2001:4860::8888', 'fd00::1'], REAL)).toBe(false);
    expect(addressesAllowed(['8.8.8.8', '64:ff9b::c0a8:1'], REAL)).toBe(false);
  });

  it('lets loopback pass under the tests rule only, and nothing else that is not global', () => {
    expect(addressesAllowed(['127.0.0.1'], REAL)).toBe(false);
    expect(addressesAllowed(['::1'], REAL)).toBe(false);
    expect(addressesAllowed(['127.0.0.1', '::1'], TESTS)).toBe(true);
    expect(addressesAllowed(['127.0.0.1', '10.0.0.1'], TESTS)).toBe(false);
    expect(addressesAllowed(['192.168.1.1'], TESTS)).toBe(false);
  });
});

describe('sameAddress', () => {
  it('is one address however it is written', () => {
    expect(sameAddress('127.0.0.1', '127.0.0.1')).toBe(true);
    expect(sameAddress('127.0.0.1', '::ffff:127.0.0.1')).toBe(true);
    expect(sameAddress('::ffff:7f00:1', '127.0.0.1')).toBe(true);
    expect(sameAddress('2001:4860::8888', '2001:4860:0:0:0:0:0:8888')).toBe(true);
    expect(sameAddress('2001:4860::8888', '2001:4860::8844')).toBe(false);
    expect(sameAddress('8.8.8.8', '8.8.4.4')).toBe(false);
    // NAT64 names another host than the IPv4 address it holds.
    expect(sameAddress('64:ff9b::808:808', '8.8.8.8')).toBe(false);
    expect(sameAddress('fe80::1%en0', 'fe80::1')).toBe(false);
    expect(sameAddress('', '')).toBe(false);
  });
});

describe('allowedPicture', () => {
  it('asks https: on a public name, without the fragment', () => {
    expect(allowedPicture('https://pictures.example.org/a/b.png?x=1#part', REAL)).toBe(
      'https://pictures.example.org/a/b.png?x=1',
    );
  });

  it('refuses every other address', () => {
    for (const url of [
      'http://pictures.example.org/b.png',
      'https://192.168.1.1/b.png',
      'https://8.8.8.8/b.png',
      'https://[2001:4860::8888]/b.png',
      'https://nas.local/b.png',
      'https://printer/b.png',
      'https://user:secret@pictures.example.org/b.png',
      'https://user@pictures.example.org/b.png',
      'file:///etc/hosts',
      'data:image/png;base64,iVBORw0KGgo=',
      'blob:https://pictures.example.org/1',
      'ftp://pictures.example.org/b.png',
      'not an address',
      `https://pictures.example.org/${'a'.repeat(MAX_ADDRESS_LENGTH)}`,
      'http://127.0.0.1:8080/b.png',
    ]) {
      expect(allowedPicture(url, REAL), url).toBeNull();
    }
  });

  it('asks https: at its own port alone, under either rule', () => {
    expect(allowedPicture('https://pictures.example.org:443/b.png', REAL)).toBe(
      'https://pictures.example.org/b.png',
    );
    for (const port of [22, 25, 80, 444, 6379, 8080, 8443]) {
      const url = `https://pictures.example.org:${port}/b.png`;
      expect(allowedPicture(url, REAL), url).toBeNull();
      expect(allowedPicture(url, TESTS), url).toBeNull();
    }
  });

  it('asks loopback http: under the tests rule alone', () => {
    expect(allowedPicture('http://127.0.0.1:8080/b.png', TESTS)).toBe(
      'http://127.0.0.1:8080/b.png',
    );
    expect(allowedPicture('http://localhost:8080/b.png', TESTS)).toBe(
      'http://localhost:8080/b.png',
    );
    expect(allowedPicture('http://[::1]:8080/b.png', TESTS)).toBe('http://[::1]:8080/b.png');
    expect(allowedPicture('http://192.168.1.1/b.png', TESTS)).toBeNull();
  });
});

describe('nextHop', () => {
  const from = 'https://pictures.example.org/a/b.png';

  it('reads a location against the address it came from', () => {
    expect(nextHop(from, '/c.png', 0, REAL)).toBe('https://pictures.example.org/c.png');
    expect(nextHop(from, 'https://cdn.example.net/c.png', 4, REAL)).toBe(
      'https://cdn.example.net/c.png',
    );
  });

  it('follows no more than five redirects', () => {
    expect(nextHop(from, '/c.png', PICTURE_HOPS - 1, REAL)).not.toBeNull();
    expect(nextHop(from, '/c.png', PICTURE_HOPS, REAL)).toBeNull();
  });

  it('follows none that leads where a picture may not be asked', () => {
    for (const location of [
      null,
      '',
      'http://pictures.example.org/c.png',
      'https://10.0.0.1/c.png',
      'https://intranet/c.png',
      'https://router.lan/c.png',
      'file:///etc/hosts',
      'https://user:pw@cdn.example.net/c.png',
      'https://cdn.example.net:25/c.png',
      'https://pictures.example.org:8443/c.png',
      '//pictures.example.org:22/c.png',
    ]) {
      expect(nextHop(from, location, 0, REAL), String(location)).toBeNull();
    }
  });

  it('keeps the port of the tests loopback', () => {
    expect(nextHop('http://127.0.0.1:4100/a', 'http://localhost:4100/b.png', 0, TESTS)).toBe(
      'http://localhost:4100/b.png',
    );
  });
});

describe('refererHeader', () => {
  it('is none for none, and for what is no http: or https: address', () => {
    for (const referrer of [
      null,
      '',
      'about:blank',
      'javascript:alert(1)',
      'data:text/html,hi',
      'file:///Users/someone/page.html',
      'oriel://settings/',
      'not an address',
      `https://site.example/${'a'.repeat(MAX_ADDRESS_LENGTH)}`,
    ]) {
      expect(refererHeader(referrer), String(referrer)).toBeNull();
    }
  });

  it('is the address without its user name, password and fragment', () => {
    expect(refererHeader('https://site.example/page?x=1#top')).toBe(
      'https://site.example/page?x=1',
    );
    expect(refererHeader('https://user:pw@site.example/')).toBe('https://site.example/');
    expect(refererHeader('http://site.example')).toBe('http://site.example/');
  });
});

describe('judgeAnswer', () => {
  const url = 'https://pictures.example.org/b.png';
  const headers =
    (values: Record<string, string>) =>
    (name: string): string | null =>
      values[name] ?? null;

  it('follows a redirect only where the rules allow', () => {
    for (const status of [301, 302, 303, 307, 308]) {
      expect(
        judgeAnswer(url, 0, status, headers({ location: '/c.png' }), REAL),
        String(status),
      ).toEqual({
        kind: 'redirect',
        url: 'https://pictures.example.org/c.png',
      });
    }
    expect(judgeAnswer(url, 0, 302, headers({}), REAL)).toEqual({ kind: 'refuse', why: 'address' });
    expect(judgeAnswer(url, 0, 302, headers({ location: 'https://10.1.1.1/' }), REAL)).toEqual({
      kind: 'refuse',
      why: 'address',
    });
    expect(judgeAnswer(url, PICTURE_HOPS, 302, headers({ location: '/c.png' }), REAL)).toEqual({
      kind: 'refuse',
      why: 'address',
    });
  });

  it('reads a body only after a 200', () => {
    expect(judgeAnswer(url, 0, 200, headers({}), REAL)).toEqual({ kind: 'body' });
    for (const status of [0, 100, 201, 204, 206, 300, 304, 401, 403, 404, 410, 429, 500, 503]) {
      expect(judgeAnswer(url, 0, status, headers({}), REAL), String(status)).toEqual({
        kind: 'refuse',
        why: 'status',
      });
    }
  });

  it('refuses any answer whose resource policy is not cross-origin, a redirect too', () => {
    for (const policy of [
      'same-origin',
      'same-site',
      'SAME-ORIGIN',
      'unknown',
      '',
      'cross-origin, same-origin',
    ]) {
      for (const status of [200, 302]) {
        const answer = headers({ 'cross-origin-resource-policy': policy, location: '/c.png' });
        expect(judgeAnswer(url, 0, status, answer, REAL), `${status} ${policy}`).toEqual({
          kind: 'refuse',
          why: 'status',
        });
      }
    }
    for (const policy of ['cross-origin', ' Cross-Origin ']) {
      expect(
        judgeAnswer(url, 0, 200, headers({ 'cross-origin-resource-policy': policy }), REAL),
      ).toEqual({
        kind: 'body',
      });
      expect(
        judgeAnswer(
          url,
          0,
          302,
          headers({ 'cross-origin-resource-policy': policy, location: '/c.png' }),
          REAL,
        ),
      ).toEqual({ kind: 'redirect', url: 'https://pictures.example.org/c.png' });
    }
  });

  it('says on every hop what a picture of another site says', () => {
    expect(FETCH_METADATA).toEqual({
      'Sec-Fetch-Site': 'cross-site',
      'Sec-Fetch-Mode': 'no-cors',
      'Sec-Fetch-Dest': 'image',
    });
  });

  it('refuses any content-encoding, since none was asked for', () => {
    for (const encoding of ['gzip', 'br', 'deflate', 'identity', 'gzip, gzip']) {
      expect(
        judgeAnswer(url, 0, 200, headers({ 'content-encoding': encoding }), REAL),
        encoding,
      ).toEqual({ kind: 'refuse', why: 'type' });
    }
  });

  it('refuses a content-length over the limit before the body is read', () => {
    const length = (value: string) =>
      judgeAnswer(url, 0, 200, headers({ 'content-length': value }), REAL);
    expect(length(String(MAX_PICTURE_BYTES))).toEqual({ kind: 'body' });
    expect(length('0')).toEqual({ kind: 'body' });
    expect(length(String(MAX_PICTURE_BYTES + 1))).toEqual({ kind: 'refuse', why: 'size' });
    expect(length('99999999999999999999')).toEqual({ kind: 'refuse', why: 'size' });
    expect(length('-1')).toEqual({ kind: 'refuse', why: 'size' });
    expect(length('12, 12')).toEqual({ kind: 'refuse', why: 'size' });
  });
});

describe('pictureKind', () => {
  it('takes a picture whose header names its kind and a size inside the limits', () => {
    expect(pictureKind(png(1, 1))).toEqual({ ok: true, mime: 'image/png' });
    expect(
      pictureKind(png(MAX_PICTURE_SIDE, Math.floor(MAX_PICTURE_PIXELS / MAX_PICTURE_SIDE))),
    ).toEqual({
      ok: true,
      mime: 'image/png',
    });
    expect(pictureKind(png(4000, 4000))).toEqual({ ok: true, mime: 'image/png' });
  });

  it('refuses a side or a count of pixels over the limits', () => {
    expect(pictureKind(png(MAX_PICTURE_SIDE + 1, 1))).toEqual({ ok: false, why: 'size' });
    expect(pictureKind(png(1, MAX_PICTURE_SIDE + 1))).toEqual({ ok: false, why: 'size' });
    expect(pictureKind(png(4001, 4000))).toEqual({ ok: false, why: 'size' });
  });

  it('refuses whatever its header does not name', () => {
    const text = (value: string): Uint8Array => new TextEncoder().encode(value);
    for (const bytes of [
      new Uint8Array(0),
      text('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      text('<!doctype html><title>x</title>'),
      text('{"secret": true}'),
      Uint8Array.from([0, 0, 0, 28, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0, 0, 0, 0]),
      png(0, 1),
    ]) {
      expect(pictureKind(bytes)).toEqual({ ok: false, why: 'type' });
    }
  });
});
