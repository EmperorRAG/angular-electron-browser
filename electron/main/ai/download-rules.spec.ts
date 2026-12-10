import { describe, expect, it } from 'vitest';
import {
  allowedAddress,
  type Answer,
  type Asked,
  byteCount,
  contentRange,
  diskFailure,
  enoughSpace,
  FIRST_WAIT_MS,
  IDLE_TRIES,
  isPublicHost,
  judge,
  LONGEST_WAIT_MS,
  MAX_ADDRESS_LENGTH,
  MAX_HOPS,
  nextWait,
  rangeHeader,
  redirectTarget,
  SPACE_MARGIN_BYTES,
} from './download-rules';

const STRICT = { loopbackHttp: false };
const TESTING = { loopbackHttp: true };
const PINNED = 'https://models.example/fieldwork/resolve/0123abcd/small.gguf';
const SIGNED = 'https://cdn.models.example/blobs/9f?Expires=1700000000&Signature=abc';
const SIZE = 1000;
const SHA = 'ab'.repeat(32);

function answer(status: number, headers: Readonly<Record<string, string>> = {}): Answer {
  return { status, header: (name) => headers[name] ?? null };
}

const asked = (change: Partial<Asked> = {}): Asked => ({
  url: PINNED,
  followed: 0,
  have: 0,
  sizeBytes: SIZE,
  sha256: SHA,
  ...change,
});

describe('allowedAddress', () => {
  it('takes https addresses, as written, without their fragment', () => {
    expect(allowedAddress(PINNED, STRICT)).toBe(PINNED);
    expect(allowedAddress(SIGNED, STRICT)).toBe(SIGNED);
    expect(allowedAddress('HTTPS://Models.Example/a#part', STRICT)).toBe(
      'https://models.example/a',
    );
  });

  it('refuses plain http, and every other scheme', () => {
    for (const url of [
      'http://models.example/small.gguf',
      'ftp://models.example/small.gguf',
      'file:///etc/passwd',
      'data:application/octet-stream,AAAA',
      'blob:https://models.example/1',
    ]) {
      expect(allowedAddress(url, STRICT), url).toBeNull();
      expect(allowedAddress(url, TESTING), url).toBeNull();
    }
  });

  it('takes http to this computer only when testing, and only by its loopback names', () => {
    for (const url of [
      'http://127.0.0.1:4310/models/a',
      'http://localhost:4310/models/a',
      'http://[::1]:4310/models/a',
    ]) {
      expect(allowedAddress(url, TESTING), url).toBe(url);
      expect(allowedAddress(url, STRICT), url).toBeNull();
    }
    for (const url of [
      'http://127.0.0.2/models/a',
      'http://localhost.example/models/a',
      'http://10.0.0.1/models/a',
    ]) {
      expect(allowedAddress(url, TESTING), url).toBeNull();
    }
  });

  it('takes https only to a host that is named as a server out on the internet is', () => {
    for (const url of [
      // This computer, by every name and number it has.
      'https://localhost/models/a',
      'https://localhost:8443/models/a',
      'https://localhost./models/a',
      'https://app.localhost/models/a',
      'https://127.0.0.1/models/a',
      'https://127.1/models/a',
      'https://2130706433/models/a',
      'https://0x7f.0.0.1/models/a',
      'https://[::1]/models/a',
      'https://[::ffff:127.0.0.1]/models/a',
      // The network behind it.
      'https://10.0.0.1/models/a',
      'https://192.168.1.1/admin',
      'https://169.254.169.254/latest/meta-data/',
      'https://[fe80::1]/models/a',
      'https://[fd00::1]/models/a',
      'https://router/models/a',
      'https://printer.local/models/a',
      'https://nas.home.arpa/models/a',
      'https://build.corp.internal/models/a',
      // A number out on the internet is no name either: the pinned address and its CDN have names.
      'https://93.184.216.34/models/a',
      'https://[2606:2800:220:1:248:1893:25c8:1946]/models/a',
    ]) {
      expect(allowedAddress(url, STRICT), url).toBeNull();
      expect(allowedAddress(url, TESTING), url).toBeNull();
    }
    for (const url of [
      'https://models.example/a',
      'https://cdn-lfs.models.example/a',
      'https://models.example./a',
      // Names that only look like the ones above.
      'https://localhost.example/a',
      'https://local.example/a',
      'https://internal.example/a',
      'https://10.0.0.1.example/a',
    ]) {
      expect(allowedAddress(url, STRICT), url).toBe(url);
    }
  });

  it('refuses a user name or a password in the address', () => {
    expect(allowedAddress('https://user@models.example/a', STRICT)).toBeNull();
    expect(allowedAddress('https://user:secret@models.example/a', STRICT)).toBeNull();
    expect(allowedAddress('https://:secret@models.example/a', STRICT)).toBeNull();
  });

  it('refuses what is no address, and an address that is too long', () => {
    expect(allowedAddress('', STRICT)).toBeNull();
    expect(allowedAddress('models.example/a', STRICT)).toBeNull();
    expect(allowedAddress('https://[', STRICT)).toBeNull();
    const long = `https://models.example/${'a'.repeat(MAX_ADDRESS_LENGTH)}`;
    expect(allowedAddress(long, STRICT)).toBeNull();
    const fits = `https://models.example/${'a'.repeat(MAX_ADDRESS_LENGTH - 23)}`;
    expect(fits).toHaveLength(MAX_ADDRESS_LENGTH);
    expect(allowedAddress(fits, STRICT)).toBe(fits);
  });
});

describe('isPublicHost', () => {
  it('goes by the name alone, whatever its case and with or without the dot at its end', () => {
    for (const host of [
      'models.example',
      'Models.Example',
      'models.example.',
      'a.b.c.example',
      // A local network's ending is the whole last part of a name, not the letters it ends in.
      'lan.example',
      'home.example.',
      'test.example',
      'files.xlan',
      'box.athome',
      'my.intranets',
    ]) {
      expect(isPublicHost(host), host).toBe(true);
    }
    for (const host of [
      '',
      '.',
      'localhost',
      'LOCALHOST',
      'localhost.',
      'intranet',
      'app.localhost',
      'Printer.LOCAL',
      'printer.local.',
      'nas.home.arpa',
      'build.internal',
      'localhost.localdomain',
      'wiki.intranet',
      'db.private',
      'nas.home',
      'Files.LAN.',
      'wiki.corp',
      'app.test',
      // A part with nothing in it is no part of a server's name, wherever it stands.
      'nas.lan..',
      'printer.local..',
      'models.example..',
      '.models.example',
      'models..example',
      '127.0.0.1',
      '10.1.2.3',
      '[::1]',
      '[2606:2800:220:1:248:1893:25c8:1946]',
    ]) {
      expect(isPublicHost(host), host).toBe(false);
    }
  });
});

describe('redirectTarget', () => {
  it('follows an absolute location', () => {
    expect(redirectTarget(PINNED, SIGNED, 0, STRICT)).toBe(SIGNED);
  });

  it('reads a relative location against the address it came from', () => {
    expect(redirectTarget(PINNED, '/blobs/9f?sig=1', 0, STRICT)).toBe(
      'https://models.example/blobs/9f?sig=1',
    );
    expect(redirectTarget(PINNED, 'other.gguf', 0, STRICT)).toBe(
      'https://models.example/fieldwork/resolve/0123abcd/other.gguf',
    );
    expect(redirectTarget(PINNED, '//cdn.models.example/b', 0, STRICT)).toBe(
      'https://cdn.models.example/b',
    );
  });

  it('holds every hop to the address rule', () => {
    expect(redirectTarget(PINNED, 'http://cdn.models.example/b', 0, STRICT)).toBeNull();
    expect(redirectTarget(PINNED, 'https://user:pw@cdn.models.example/b', 0, STRICT)).toBeNull();
    expect(redirectTarget(PINNED, 'file:///etc/passwd', 0, TESTING)).toBeNull();
    const local = 'http://127.0.0.1:4310/models/run/pinned/a.gguf';
    expect(redirectTarget(local, '/models/run/signed/a.gguf?s=1', 1, TESTING)).toBe(
      'http://127.0.0.1:4310/models/run/signed/a.gguf?s=1',
    );
    expect(redirectTarget(local, 'http://example.com/a', 1, TESTING)).toBeNull();
  });

  it('follows no answer that sends the request to this computer or into the network behind it', () => {
    for (const location of [
      'https://localhost/admin',
      'https://127.0.0.1:8443/admin',
      'https://[::1]/admin',
      'https://192.168.1.1/admin',
      'https://169.254.169.254/latest/meta-data/',
      'https://router/admin',
      'https://nas.local/admin',
      '//10.0.0.1/admin',
    ]) {
      expect(redirectTarget(PINNED, location, 0, STRICT), location).toBeNull();
      expect(redirectTarget(SIGNED, location, 1, STRICT), location).toBeNull();
      // The tests' own rule opens plain http to this computer by its loopback names, and nothing else.
      expect(redirectTarget(PINNED, location, 0, TESTING), location).toBeNull();
    }
  });

  it('follows at most five hops', () => {
    expect(redirectTarget(PINNED, SIGNED, MAX_HOPS - 1, STRICT)).toBe(SIGNED);
    expect(redirectTarget(PINNED, SIGNED, MAX_HOPS, STRICT)).toBeNull();
    expect(MAX_HOPS).toBe(5);
  });

  it('follows nothing without a location that names an address', () => {
    expect(redirectTarget(PINNED, null, 0, STRICT)).toBeNull();
    expect(redirectTarget(PINNED, '', 0, STRICT)).toBeNull();
    expect(redirectTarget(PINNED, 'https://[', 0, STRICT)).toBeNull();
    expect(redirectTarget(PINNED, `/${'a'.repeat(MAX_ADDRESS_LENGTH)}`, 0, STRICT)).toBeNull();
  });
});

describe('rangeHeader', () => {
  it('asks for the rest of the file once something is on the disk', () => {
    expect(rangeHeader(0)).toBeNull();
    expect(rangeHeader(600)).toBe('bytes=600-');
  });
});

describe('byteCount', () => {
  it('reads a count of bytes and nothing else', () => {
    expect(byteCount('1000')).toBe(1000);
    expect(byteCount(' 0 ')).toBe(0);
    for (const text of [null, '', '-1', '1e3', '0x10', '12 34', '1.5', '12345678901234567']) {
      expect(byteCount(text), String(text)).toBeNull();
    }
    // Sixteen digits, but past what a number holds exactly.
    expect(byteCount('9007199254740993')).toBeNull();
  });
});

describe('contentRange', () => {
  it('reads a range of bytes and its total', () => {
    expect(contentRange('bytes 0-9/100')).toEqual({ start: 0, end: 9, total: 100 });
    expect(contentRange('BYTES 600-999/1000')).toEqual({ start: 600, end: 999, total: 1000 });
    expect(contentRange('bytes 5-9/*')).toEqual({ start: 5, end: 9, total: null });
  });

  it('reads the total of a range that is not in the file', () => {
    expect(contentRange('bytes */1000')).toEqual({ start: null, end: null, total: 1000 });
  });

  it('reads nothing from what is not a range of bytes', () => {
    for (const text of [
      null,
      '',
      'bytes */*',
      'bytes 9-5/100',
      'items 0-9/100',
      'bytes 0-9',
      '0-9/100',
    ]) {
      expect(contentRange(text), String(text)).toBeNull();
    }
  });
});

describe('judge', () => {
  it('follows a redirect from the pinned address', () => {
    for (const status of [301, 302, 303, 307, 308]) {
      expect(judge(answer(status, { location: SIGNED }), asked(), STRICT), String(status)).toEqual({
        kind: 'redirect',
        url: SIGNED,
      });
    }
  });

  it('fails a redirect that cannot be followed: the next try would meet it again', () => {
    const network = { kind: 'fail', reason: 'network' };
    expect(judge(answer(302), asked(), STRICT)).toEqual(network);
    expect(judge(answer(302, { location: 'http://cdn.example/a' }), asked(), STRICT)).toEqual(
      network,
    );
    expect(judge(answer(302, { location: SIGNED }), asked({ followed: MAX_HOPS }), STRICT)).toEqual(
      network,
    );
  });

  it('takes the size and the hash a redirect names, when they are the pinned ones', () => {
    const headers = {
      location: SIGNED,
      'x-linked-size': String(SIZE),
      'x-linked-etag': `"${SHA}"`,
    };
    expect(judge(answer(302, headers), asked(), STRICT)).toEqual({ kind: 'redirect', url: SIGNED });
    expect(
      judge(
        answer(302, { ...headers, 'x-linked-etag': `W/"${SHA.toUpperCase()}"` }),
        asked(),
        STRICT,
      ),
    ).toEqual({ kind: 'redirect', url: SIGNED });
  });

  it('fails as a mismatch when a size or a hash the server names is not the pinned one', () => {
    const mismatch = { kind: 'fail', reason: 'mismatch' };
    const redirect = (headers: Record<string, string>): Answer =>
      answer(302, { location: SIGNED, ...headers });
    expect(judge(redirect({ 'x-linked-size': '999' }), asked(), STRICT)).toEqual(mismatch);
    expect(judge(redirect({ 'x-linked-etag': `"${'cd'.repeat(32)}"` }), asked(), STRICT)).toEqual(
      mismatch,
    );
    expect(judge(answer(206, { 'content-range': 'bytes 0-99/2000' }), asked(), STRICT)).toEqual(
      mismatch,
    );
    expect(
      judge(answer(416, { 'content-range': 'bytes */2000' }), asked({ have: SIZE }), STRICT),
    ).toEqual(mismatch);
    expect(judge(answer(200, { 'content-length': '1001' }), asked(), STRICT)).toEqual(mismatch);
  });

  it('ignores linked headers that name no size and no hash', () => {
    const headers = {
      location: SIGNED,
      'x-linked-size': 'large',
      // A git object id: the file is not kept by its SHA-256.
      'x-linked-etag': '"0123456789abcdef0123456789abcdef01234567"',
    };
    expect(judge(answer(302, headers), asked(), STRICT)).toEqual({ kind: 'redirect', url: SIGNED });
  });

  it('writes a whole file from nothing', () => {
    expect(judge(answer(200, { 'content-length': String(SIZE) }), asked(), STRICT)).toEqual({
      kind: 'append',
      end: SIZE,
    });
    expect(judge(answer(200), asked({ followed: 1, url: SIGNED }), STRICT)).toEqual({
      kind: 'append',
      end: SIZE,
    });
  });

  it('starts again from nothing when the whole file comes although the rest was asked for', () => {
    expect(
      judge(answer(200, { 'content-length': String(SIZE) }), asked({ have: 600 }), STRICT),
    ).toEqual({ kind: 'restart' });
  });

  it('goes on from the part with a range that starts where it ends and names the pinned total', () => {
    const range = answer(206, { 'content-range': 'bytes 600-999/1000', 'content-length': '400' });
    expect(judge(range, asked({ have: 600 }), STRICT)).toEqual({ kind: 'append', end: SIZE });
    // Less than was asked for: the next try asks for the rest.
    const shorter = answer(206, { 'content-range': 'bytes 600-799/1000' });
    expect(judge(shorter, asked({ have: 600 }), STRICT)).toEqual({ kind: 'append', end: 800 });
  });

  it('tries again later after a range it cannot check', () => {
    const retry = { kind: 'retry' };
    expect(judge(answer(206), asked({ have: 600 }), STRICT)).toEqual(retry);
    expect(
      judge(answer(206, { 'content-range': 'bytes 500-999/1000' }), asked({ have: 600 }), STRICT),
    ).toEqual(retry);
    expect(
      judge(answer(206, { 'content-range': 'bytes 600-999/*' }), asked({ have: 600 }), STRICT),
    ).toEqual(retry);
    expect(
      judge(answer(206, { 'content-range': 'bytes */1000' }), asked({ have: 600 }), STRICT),
    ).toEqual(retry);
    // The length disagrees with the range, but stays within the file.
    const short = answer(206, { 'content-range': 'bytes 600-999/1000', 'content-length': '300' });
    expect(judge(short, asked({ have: 600 }), STRICT)).toEqual(retry);
  });

  it('fails as a mismatch when a range would run past the pinned size', () => {
    const mismatch = { kind: 'fail', reason: 'mismatch' };
    expect(
      judge(answer(206, { 'content-range': 'bytes 600-1000/1000' }), asked({ have: 600 }), STRICT),
    ).toEqual(mismatch);
    const long = answer(206, { 'content-range': 'bytes 600-999/1000', 'content-length': '401' });
    expect(judge(long, asked({ have: 600 }), STRICT)).toEqual(mismatch);
  });

  it('takes the part as whole when nothing is left to send after it, at the pinned size only', () => {
    const unsatisfied = answer(416, { 'content-range': `bytes */${SIZE}` });
    expect(judge(unsatisfied, asked({ have: SIZE }), STRICT)).toEqual({ kind: 'whole' });
    expect(judge(answer(416), asked({ have: SIZE }), STRICT)).toEqual({ kind: 'whole' });
    expect(judge(unsatisfied, asked({ have: 600 }), STRICT)).toEqual({ kind: 'retry' });
  });

  it('says the file is gone when the pinned address itself refuses it', () => {
    for (const status of [401, 403, 404, 410]) {
      expect(judge(answer(status), asked(), STRICT), String(status)).toEqual({
        kind: 'fail',
        reason: 'gone',
      });
    }
  });

  it('asks the pinned address again when a signed address has expired', () => {
    for (const status of [403, 410]) {
      expect(judge(answer(status), asked({ followed: 1, url: SIGNED }), STRICT)).toEqual({
        kind: 'again',
      });
    }
  });

  it('tries again later after a server’s error, an error of the request’s that may pass, and anything else', () => {
    for (const status of [500, 501, 502, 503, 504, 599, 408, 421, 425, 429, 304, 300, 204, 100]) {
      expect(judge(answer(status), asked(), STRICT), String(status)).toEqual({ kind: 'retry' });
      expect(
        judge(answer(status), asked({ followed: 1, url: SIGNED }), STRICT),
        `${status} after a redirect`,
      ).toEqual({ kind: 'retry' });
    }
    // A CDN behind a redirect has answered 404 for a moment and then given the file.
    expect(judge(answer(404), asked({ followed: 1, url: SIGNED }), STRICT)).toEqual({
      kind: 'retry',
    });
  });

  it('fails at once as refused on any other error of the request’s: asking again meets it again', () => {
    const refused = { kind: 'fail', reason: 'refused' };
    // Mozilla's server answers 406 to a client that names itself as Chrome does.
    for (const status of [
      400, 402, 405, 406, 407, 409, 411, 412, 413, 414, 415, 417, 418, 422, 426, 451, 499,
    ]) {
      expect(judge(answer(status), asked(), STRICT), String(status)).toEqual(refused);
      expect(
        judge(answer(status), asked({ followed: 2, url: SIGNED }), STRICT),
        `${status} after a redirect`,
      ).toEqual(refused);
      // Also with part of the file on the disk.
      expect(judge(answer(status), asked({ have: 600 }), STRICT), `${status} for the rest`).toEqual(
        refused,
      );
    }
    // After a redirect, only an expired signature is asked again and only a 404 tried again.
    expect(judge(answer(401), asked({ followed: 1, url: SIGNED }), STRICT)).toEqual(refused);
  });

  it('judges every status from 100 to 599 one way, and none that is no error of the request’s as refused', () => {
    for (let status = 100; status < 600; status++) {
      for (const followed of [0, 1]) {
        const verdict = judge(
          answer(status, { location: SIGNED }),
          asked({ followed, url: followed ? SIGNED : PINNED }),
          STRICT,
        );
        const failed = verdict.kind === 'fail' ? verdict.reason : null;
        if (status < 400 || status >= 500) {
          expect(failed, `${status} ${followed}`).not.toBe('refused');
        }
        if (failed === 'refused') {
          expect([408, 421, 425, 429], `${status} ${followed}`).not.toContain(status);
        }
      }
    }
  });
});

describe('nextWait', () => {
  it('waits longer after each try in a row that brought nothing, within a bound', () => {
    const waits = Array.from({ length: IDLE_TRIES }, (_, idle) => nextWait(idle));
    expect(waits[0]).toBe(FIRST_WAIT_MS);
    for (const [index, wait] of waits.entries()) {
      expect(wait, String(index)).not.toBeNull();
      expect(wait ?? 0).toBeLessThanOrEqual(LONGEST_WAIT_MS);
      if (index > 0) {
        expect(wait ?? 0).toBeGreaterThan(waits[index - 1] ?? 0);
      }
    }
    expect(nextWait(-1)).toBe(FIRST_WAIT_MS);
  });

  it('gives up after a few tries in a row that brought nothing', () => {
    expect(nextWait(IDLE_TRIES)).toBeNull();
    expect(nextWait(IDLE_TRIES + 10)).toBeNull();
  });
});

describe('enoughSpace', () => {
  it('wants the missing bytes and a margin free', () => {
    expect(enoughSpace(500 + SPACE_MARGIN_BYTES, 500)).toBe(true);
    expect(enoughSpace(499 + SPACE_MARGIN_BYTES, 500)).toBe(false);
    expect(enoughSpace(SPACE_MARGIN_BYTES, 0)).toBe(true);
    expect(enoughSpace(SPACE_MARGIN_BYTES, -5)).toBe(true);
  });

  it('lets the download start when the disk will not say', () => {
    expect(enoughSpace(undefined, 5_000_000_000)).toBe(true);
  });
});

describe('diskFailure', () => {
  it('tells a full disk from any other failure to write', () => {
    expect(diskFailure('ENOSPC')).toBe('space');
    expect(diskFailure('EDQUOT')).toBe('space');
    expect(diskFailure('EACCES')).toBe('disk');
    expect(diskFailure('EIO')).toBe('disk');
    expect(diskFailure(undefined)).toBe('disk');
  });
});
