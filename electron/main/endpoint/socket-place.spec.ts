import { describe, expect, it } from 'vitest';
import { chooseSocketPlace, type FolderFacts, type PlaceFacts } from './socket-place';

const HEX = '0123456789abcdef0123456789abcdef';
const GOOD_XDG: FolderFacts = { isDirectory: true, isLink: false, uid: 501, mode: 0o040700 };

function facts(overrides: Partial<PlaceFacts> = {}): PlaceFacts {
  return {
    platform: 'darwin',
    uid: 501,
    tmpdir: '/var/folders/h5/abcdefghijklmnopqrstuvwxyz0000gn/T',
    xdgRuntimeDir: null,
    xdgRuntimeDirStat: null,
    random32Hex: HEX,
    ...overrides,
  };
}

/** The socket's path for a folder `mkdtemp` made from `parent/prefix`. */
const pathOf = (parent: string, prefix: string): string => `${parent}/${prefix}XXXXXX/e.sock`;

describe('where the socket goes', () => {
  it('goes under the temporary folder on macOS, within 103 bytes', () => {
    const place = chooseSocketPlace(facts());
    expect(place).toEqual({
      kind: 'folder',
      parent: '/var/folders/h5/abcdefghijklmnopqrstuvwxyz0000gn/T',
      prefix: 'oriel-endpoint-',
      socket: 'e.sock',
      limit: 103,
      fallback: false,
    });
  });

  it('falls back to /tmp on macOS when the temporary folder is long', () => {
    // 103 bytes is the most: with this folder the path would have 104.
    const tmpdir = `/${'t'.repeat(103 - 1 - '/oriel-endpoint-XXXXXX/e.sock'.length)}`;
    expect(Buffer.byteLength(pathOf(tmpdir, 'oriel-endpoint-'))).toBe(103);
    expect(chooseSocketPlace(facts({ tmpdir }))).toMatchObject({ parent: tmpdir, fallback: false });
    const longer = `${tmpdir}x`;
    expect(chooseSocketPlace(facts({ tmpdir: longer }))).toEqual({
      kind: 'folder',
      parent: '/tmp',
      prefix: 'oriel-endpoint-501-',
      socket: 'e.sock',
      limit: 103,
      fallback: true,
    });
  });

  it('counts bytes, not characters, in a folder named in another script', () => {
    // 20 characters of three bytes each: 60 bytes, though 20 characters would leave room.
    const tmpdir = `/${'\u65e5'.repeat(20)}/${'t'.repeat(14)}`;
    expect(pathOf(tmpdir, 'oriel-endpoint-').length).toBeLessThan(103);
    expect(Buffer.byteLength(pathOf(tmpdir, 'oriel-endpoint-'))).toBeGreaterThan(103);
    expect(chooseSocketPlace(facts({ tmpdir }))).toMatchObject({ parent: '/tmp', fallback: true });
  });

  it('takes a trailing slash of the temporary folder as one', () => {
    expect(chooseSocketPlace(facts({ tmpdir: '/var/tmp/' }))).toMatchObject({
      parent: '/var/tmp/',
      fallback: false,
    });
  });

  it("goes under $XDG_RUNTIME_DIR on Linux when it is the user's, no link, 0700", () => {
    const place = chooseSocketPlace(
      facts({
        platform: 'linux',
        uid: 1000,
        tmpdir: '/tmp',
        xdgRuntimeDir: '/run/user/1000',
        xdgRuntimeDirStat: { ...GOOD_XDG, uid: 1000 },
      }),
    );
    expect(place).toEqual({
      kind: 'folder',
      parent: '/run/user/1000',
      prefix: 'oriel-endpoint-',
      socket: 'e.sock',
      limit: 107,
      fallback: false,
    });
  });

  it('leaves $XDG_RUNTIME_DIR for the temporary folder when it is a link, of another user, 0755 or missing', () => {
    const linux = (stat: FolderFacts | null, dir: string | null = '/run/user/1000'): PlaceFacts =>
      facts({
        platform: 'linux',
        uid: 1000,
        tmpdir: '/tmp',
        xdgRuntimeDir: dir,
        xdgRuntimeDirStat: stat,
      });
    const good = { ...GOOD_XDG, uid: 1000 };
    for (const [why, place] of [
      ['a link', chooseSocketPlace(linux({ ...good, isLink: true, isDirectory: false }))],
      ['a link that says directory', chooseSocketPlace(linux({ ...good, isLink: true }))],
      ['not a directory', chooseSocketPlace(linux({ ...good, isDirectory: false }))],
      ["another user's", chooseSocketPlace(linux({ ...good, uid: 0 }))],
      ['mode 0755', chooseSocketPlace(linux({ ...good, mode: 0o040755 }))],
      ['mode 0700 with the sticky bit', chooseSocketPlace(linux({ ...good, mode: 0o041700 }))],
      ['missing', chooseSocketPlace(linux(null))],
      ['not set', chooseSocketPlace(linux(null, null))],
      ['relative', chooseSocketPlace(linux(good, 'run/user/1000'))],
    ] as const) {
      expect(place, why).toEqual({
        kind: 'folder',
        parent: '/tmp',
        prefix: 'oriel-endpoint-',
        socket: 'e.sock',
        limit: 107,
        fallback: false,
      });
    }
  });

  it('holds Linux to 107 bytes', () => {
    const tmpdir = `/${'t'.repeat(107 - 1 - '/oriel-endpoint-XXXXXX/e.sock'.length)}`;
    const linux = (dir: string): PlaceFacts => facts({ platform: 'linux', uid: 1000, tmpdir: dir });
    expect(chooseSocketPlace(linux(tmpdir))).toMatchObject({ parent: tmpdir, limit: 107 });
    expect(chooseSocketPlace(linux(`${tmpdir}x`))).toMatchObject({
      parent: '/tmp',
      prefix: 'oriel-endpoint-1000-',
      fallback: true,
    });
  });

  it('ignores $XDG_RUNTIME_DIR on macOS', () => {
    expect(
      chooseSocketPlace(facts({ xdgRuntimeDir: '/run/user/501', xdgRuntimeDirStat: GOOD_XDG })),
    ).toMatchObject({ parent: '/var/folders/h5/abcdefghijklmnopqrstuvwxyz0000gn/T' });
  });

  it("is a named pipe with the run's random name on Windows", () => {
    expect(chooseSocketPlace(facts({ platform: 'win32', uid: null, tmpdir: 'C:\\Temp' }))).toEqual({
      kind: 'pipe',
      path: `\\\\.\\pipe\\oriel-${HEX}`,
    });
    expect(`\\\\.\\pipe\\oriel-${HEX}`).toBe(String.raw`\\.\pipe\oriel-` + HEX);
    expect(chooseSocketPlace(facts({ platform: 'win32', random32Hex: 'nope' }))).toBeNull();
    expect(
      chooseSocketPlace(facts({ platform: 'win32', random32Hex: HEX.toUpperCase() })),
    ).toBeNull();
  });

  it('goes nowhere on another system or without a user id', () => {
    expect(chooseSocketPlace(facts({ platform: 'freebsd' }))).toBeNull();
    expect(chooseSocketPlace(facts({ platform: 'linux', uid: null }))).toBeNull();
    expect(chooseSocketPlace(facts({ uid: -1 }))).toBeNull();
    expect(chooseSocketPlace(facts({ platform: '__proto__' }))).toBeNull();
  });

  it('takes the fallback for a temporary folder that is no absolute path', () => {
    expect(chooseSocketPlace(facts({ tmpdir: 'relative' }))).toMatchObject({
      parent: '/tmp',
      prefix: 'oriel-endpoint-501-',
      fallback: true,
    });
  });
});
