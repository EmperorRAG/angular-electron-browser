import * as fs from 'node:fs';
import { createServer, type Server } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { chooseSocketPlace } from '../electron/main/endpoint/socket-place';
import { SAY } from './answers';
import {
  DOCUMENT_BYTES,
  ORIEL_PIPE,
  agentFolderOf,
  chooseProfile,
  createRendezvous,
  defaultUserData,
  readLaunchRecord,
  type DocumentFs,
  type LaunchRecord,
  type RendezvousDeps,
} from './rendezvous';

const POSIX = process.platform !== 'win32';
const UID = typeof process.getuid === 'function' ? process.getuid() : null;
const TOKEN = 'T'.repeat(43);

const made: string[] = [];
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
  for (const folder of made.splice(0)) {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

const temporary = (): string => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'oriel-bridge-rv-'));
  made.push(folder);
  return folder;
};

function deps(over: Partial<RendezvousDeps> = {}): RendezvousDeps {
  return {
    platform: process.platform,
    uid: UID,
    env: {},
    home: '/home/someone',
    tmp: temporary(),
    cwd: '/work',
    fs,
    readFlags: fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0),
    alive: (pid) => pid === process.pid,
    randomHex: () => 'abcdef12',
    ...over,
  };
}

/** A listening socket in a folder of mode 0700, as Oriel's endpoint makes it. */
async function socketIn(mode = 0o700): Promise<string> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'oriel-endpoint-'));
  made.push(folder);
  fs.chmodSync(folder, mode);
  const sock = path.join(folder, 'e.sock');
  const server = createServer();
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(sock, resolve));
  fs.chmodSync(sock, 0o600);
  return sock;
}

/** A profile whose oriel/endpoint.json holds `text`, of mode `mode`. */
function profileWith(text: string, mode = 0o600): string {
  const userData = temporary();
  fs.mkdirSync(path.join(userData, 'oriel'));
  const file = path.join(userData, 'oriel', 'endpoint.json');
  fs.writeFileSync(file, text, { mode });
  fs.chmodSync(file, mode);
  return userData;
}

const docFor = (sock: string, over: Record<string, unknown> = {}): string =>
  JSON.stringify({
    v: 1,
    pid: process.pid,
    path: sock,
    token: TOKEN,
    since: '2026-12-10T11:00:00.000Z',
    packaged: false,
    version: '0.0.0',
    ...over,
  });

describe('which profile', () => {
  it('is launched by default, and --profile wins over ORIEL_PROFILE', () => {
    expect(chooseProfile(undefined, undefined, '/w')).toEqual({ kind: 'launched' });
    expect(chooseProfile(undefined, '', '/w')).toEqual({ kind: 'launched' });
    expect(chooseProfile(undefined, 'default', '/w')).toEqual({ kind: 'default' });
    expect(chooseProfile('launched', 'default', '/w')).toEqual({ kind: 'launched' });
    expect(chooseProfile('default', '/a', '/w')).toEqual({ kind: 'default' });
    expect(chooseProfile(undefined, '/a/b', '/w')).toEqual({
      kind: 'folder',
      folder: path.resolve('/a/b'),
    });
    expect(chooseProfile('rel/p', 'default', '/w')).toEqual({
      kind: 'folder',
      folder: path.resolve('/w', 'rel/p'),
    });
  });

  it('finds the person’s own Oriel where Electron puts userData, on each system', () => {
    expect(defaultUserData('darwin', {}, '/Users/p')).toBe(
      '/Users/p/Library/Application Support/Oriel',
    );
    expect(defaultUserData('linux', {}, '/home/p')).toBe('/home/p/.config/Oriel');
    expect(defaultUserData('linux', { XDG_CONFIG_HOME: '/cfg' }, '/home/p')).toBe('/cfg/Oriel');
    expect(defaultUserData('linux', { XDG_CONFIG_HOME: 'relative' }, '/home/p')).toBe(
      '/home/p/.config/Oriel',
    );
    expect(
      defaultUserData('win32', { APPDATA: 'C:\\Users\\p\\AppData\\Roaming' }, 'C:\\Users\\p'),
    ).toBe('C:\\Users\\p\\AppData\\Roaming\\Oriel');
    expect(defaultUserData('win32', {}, 'C:\\Users\\p')).toBe(
      'C:\\Users\\p\\AppData\\Roaming\\Oriel',
    );
  });

  it('resolves each kind to a userData folder', () => {
    const d = deps({ platform: 'darwin', home: '/Users/p' });
    const rv = createRendezvous(d);
    expect(rv.userDataOf({ kind: 'default' })).toEqual({
      ok: true,
      value: '/Users/p/Library/Application Support/Oriel',
    });
    expect(rv.userDataOf({ kind: 'folder', folder: '/x' })).toEqual({ ok: true, value: '/x' });
    expect(rv.userDataOf({ kind: 'launched' })).toEqual({
      ok: false,
      missing: true,
      text: SAY.noLaunch,
    });
  });

  it('names its own folder by the uid, `w` on Windows', () => {
    expect(agentFolderOf('/tmp', 501)).toBe(path.join('/tmp', 'oriel-agent-501'));
    expect(agentFolderOf('/tmp', null)).toBe(path.join('/tmp', 'oriel-agent-w'));
  });
});

describe.skipIf(!POSIX)('endpoint.json', () => {
  it('is read when it is a private file of ours naming a live Oriel and a socket of ours', async () => {
    const sock = await socketIn();
    const userData = profileWith(docFor(sock));
    const read = createRendezvous(deps()).readEndpoint(userData);
    expect(read.ok).toBe(true);
    expect(read.ok && read.doc.path).toBe(sock);
  });

  it('is missing', () => {
    const userData = temporary();
    expect(createRendezvous(deps()).readEndpoint(userData)).toEqual({
      ok: false,
      missing: true,
      text: SAY.notListening(userData),
    });
  });

  it('refuses a link, and a folder in its place', async () => {
    const sock = await socketIn();
    const real = profileWith(docFor(sock));
    const userData = temporary();
    fs.mkdirSync(path.join(userData, 'oriel'));
    fs.symlinkSync(
      path.join(real, 'oriel', 'endpoint.json'),
      path.join(userData, 'oriel', 'endpoint.json'),
    );
    expect(createRendezvous(deps()).readEndpoint(userData)).toMatchObject({
      ok: false,
      text: SAY.notPlain(userData),
    });
    const folder = temporary();
    fs.mkdirSync(path.join(folder, 'oriel', 'endpoint.json'), { recursive: true });
    expect(createRendezvous(deps()).readEndpoint(folder)).toMatchObject({
      ok: false,
      text: SAY.notPlain(folder),
    });
  });

  it('refuses a document of mode 0644 or 0640', async () => {
    const sock = await socketIn();
    for (const mode of [0o644, 0o640, 0o604, 0o620]) {
      const userData = profileWith(docFor(sock), mode);
      expect(createRendezvous(deps()).readEndpoint(userData), mode.toString(8)).toMatchObject({
        ok: false,
        text: SAY.othersMayRead(userData),
      });
    }
  });

  it('refuses a document of another owner, as fstat on the open descriptor says', async () => {
    const sock = await socketIn();
    const userData = profileWith(docFor(sock));
    const other: DocumentFs = {
      ...fs,
      fstatSync: (fd) => {
        const real = fs.fstatSync(fd);
        return {
          uid: real.uid + 1,
          mode: real.mode,
          size: real.size,
          isFile: () => real.isFile(),
          isDirectory: () => real.isDirectory(),
          isSocket: () => real.isSocket(),
          isSymbolicLink: () => real.isSymbolicLink(),
        };
      },
    };
    expect(createRendezvous(deps({ fs: other })).readEndpoint(userData)).toMatchObject({
      ok: false,
      text: SAY.othersMayRead(userData),
    });
  });

  it('refuses 4,097 bytes, takes 4,096', async () => {
    const sock = await socketIn();
    const doc = docFor(sock);
    const padded = (bytes: number): string => doc + ' '.repeat(bytes - Buffer.byteLength(doc));
    expect(createRendezvous(deps()).readEndpoint(profileWith(padded(DOCUMENT_BYTES))).ok).toBe(
      true,
    );
    const big = profileWith(padded(DOCUMENT_BYTES + 1));
    expect(createRendezvous(deps()).readEndpoint(big)).toMatchObject({
      ok: false,
      text: SAY.tooLarge(big),
    });
  });

  it('refuses a document that is not JSON, and one with a key more', async () => {
    const sock = await socketIn();
    const bad = profileWith('{"v":1,');
    expect(createRendezvous(deps()).readEndpoint(bad)).toMatchObject({
      ok: false,
      text: SAY.notJson(bad),
    });
    const more = profileWith(docFor(sock, { more: 1 }));
    expect(createRendezvous(deps()).readEndpoint(more)).toMatchObject({
      ok: false,
      text: SAY.notRendezvous(more),
    });
  });

  it('refuses a dead pid', async () => {
    const sock = await socketIn();
    const userData = profileWith(docFor(sock));
    expect(createRendezvous(deps({ alive: () => false })).readEndpoint(userData)).toEqual({
      ok: false,
      missing: true,
      text: SAY.dead,
    });
  });

  it('refuses a socket in a folder of mode 0755, in a folder that is a link, or not a socket', async () => {
    const open = await socketIn(0o755);
    expect(createRendezvous(deps()).readEndpoint(profileWith(docFor(open)))).toMatchObject({
      ok: false,
      text: SAY.socketNotYours,
    });
    const sock = await socketIn();
    const link = path.join(temporary(), 'linked');
    fs.symlinkSync(path.dirname(sock), link);
    expect(
      createRendezvous(deps()).readEndpoint(profileWith(docFor(path.join(link, 'e.sock')))),
    ).toMatchObject({
      ok: false,
      text: SAY.socketNotYours,
    });
    const plain = path.join(path.dirname(sock), 'plain');
    fs.writeFileSync(plain, '');
    expect(createRendezvous(deps()).readEndpoint(profileWith(docFor(plain)))).toMatchObject({
      ok: false,
      text: SAY.socketNotYours,
    });
  });

  it('refuses a socket of another owner', async () => {
    const sock = await socketIn();
    const userData = profileWith(docFor(sock));
    const other: DocumentFs = {
      ...fs,
      lstatSync: (file) => {
        const real = fs.lstatSync(file);
        return {
          uid: file === sock ? real.uid + 1 : real.uid,
          mode: real.mode,
          size: real.size,
          isFile: () => real.isFile(),
          isDirectory: () => real.isDirectory(),
          isSocket: () => real.isSocket(),
          isSymbolicLink: () => real.isSymbolicLink(),
        };
      },
    };
    expect(createRendezvous(deps({ fs: other })).readEndpoint(userData)).toMatchObject({
      ok: false,
      text: SAY.socketNotYours,
    });
  });
});

describe('endpoint.json on Windows', () => {
  const PIPE = `\\\\.\\pipe\\oriel-${'0123456789abcdef'.repeat(2)}`;
  const windows = (): RendezvousDeps => deps({ platform: 'win32', uid: null });

  it('takes a pipe of this computer named as Oriel names its own', () => {
    expect(PIPE).toBe('\\\\.\\pipe\\oriel-0123456789abcdef0123456789abcdef');
    expect(ORIEL_PIPE.test(PIPE)).toBe(true);
    // The very name Oriel's endpoint gives its pipe on Windows (electron/main/endpoint/socket-place.ts).
    expect(
      chooseSocketPlace({
        platform: 'win32',
        uid: null,
        tmpdir: 'C:\\Users\\p\\AppData\\Local\\Temp',
        xdgRuntimeDir: null,
        xdgRuntimeDirStat: null,
        random32Hex: '0123456789abcdef'.repeat(2),
      }),
    ).toEqual({ kind: 'pipe', path: PIPE });
    const userData = profileWith(docFor(PIPE));
    expect(createRendezvous(windows()).readEndpoint(userData)).toMatchObject({
      ok: true,
      doc: { path: PIPE },
    });
  });

  it('refuses any other path before anything connects to it: a share, another pipe, a file', () => {
    // Windows reaches `\\host\pipe\…` over SMB, with the person's credentials: a stranger's document must not.
    for (const named of [
      `\\\\host\\pipe\\oriel-${'0'.repeat(32)}`,
      `\\\\?\\pipe\\oriel-${'0'.repeat(32)}`,
      '\\\\.\\pipe\\docker_engine',
      `\\\\.\\pipe\\oriel-${'A'.repeat(32)}`,
      `\\\\.\\pipe\\oriel-${'0'.repeat(31)}`,
      `\\\\.\\pipe\\oriel-${'0'.repeat(32)}\\x`,
      'C:\\Users\\p\\e.sock',
      '/tmp/oriel-endpoint-abcdef/e.sock',
    ]) {
      const userData = profileWith(docFor(named));
      expect(createRendezvous(windows()).readEndpoint(userData), named).toEqual({
        ok: false,
        missing: false,
        text: SAY.pipeNotOriels,
      });
    }
  });

  it('holds a dead Oriel to its pid before its pipe', () => {
    const userData = profileWith(docFor('\\\\host\\pipe\\x'));
    expect(
      createRendezvous({ ...windows(), alive: () => false }).readEndpoint(userData),
    ).toMatchObject({ ok: false, missing: true, text: SAY.dead });
  });
});

describe.skipIf(!POSIX)('current.json', () => {
  const record = (over: Partial<LaunchRecord> = {}): LaunchRecord => ({
    v: 1,
    pid: process.pid,
    profile: '/tmp/oriel-agent-1/profile-abc',
    userData: '/tmp/oriel-agent-1/profile-abc/data',
    since: '2026-12-10T12:00:00.000Z',
    fixtures: { pid: 77, port: 61_000 },
    ...over,
  });

  it('is written 0600 in a 0700 folder and read back', () => {
    const d = deps();
    const rv = createRendezvous(d);
    const written = rv.writeCurrent(record());
    expect(written.ok).toBe(true);
    const folder = agentFolderOf(d.tmp, UID);
    expect(fs.lstatSync(folder).mode & 0o777).toBe(0o700);
    expect(fs.lstatSync(path.join(folder, 'current.json')).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(folder).filter((name) => name !== '.DS_Store')).toEqual(['current.json']);
    expect(rv.readCurrent()).toEqual({ ok: true, value: record() });
    expect(rv.userDataOf({ kind: 'launched' })).toEqual({ ok: true, value: record().userData });
    rv.writeCurrent(record({ fixtures: null }));
    expect(rv.readCurrent()).toEqual({ ok: true, value: record({ fixtures: null }) });
    rv.removeCurrent();
    expect(rv.readCurrent()).toMatchObject({ ok: false, missing: true });
  });

  it('is refused when the folder or the file is wider than its mode', () => {
    const d = deps();
    const rv = createRendezvous(d);
    rv.writeCurrent(record());
    const folder = agentFolderOf(d.tmp, UID);
    fs.chmodSync(path.join(folder, 'current.json'), 0o644);
    expect(rv.readCurrent()).toMatchObject({
      ok: false,
      missing: false,
      text: SAY.currentUnsafe(folder),
    });
    fs.chmodSync(path.join(folder, 'current.json'), 0o600);
    expect(rv.readCurrent().ok).toBe(true);
    fs.chmodSync(folder, 0o755);
    expect(rv.readCurrent()).toMatchObject({
      ok: false,
      missing: false,
      text: SAY.agentFolder(folder),
    });
    expect(rv.writeCurrent(record())).toMatchObject({ ok: false, text: SAY.agentFolder(folder) });
  });

  it('is refused when its folder is a link', () => {
    const d = deps();
    const real = temporary();
    fs.chmodSync(real, 0o700);
    fs.symlinkSync(real, agentFolderOf(d.tmp, UID));
    const rv = createRendezvous(d);
    expect(rv.writeCurrent(record()).ok).toBe(false);
    expect(rv.readCurrent()).toMatchObject({ ok: false, missing: false });
  });

  it('holds exactly its six keys', () => {
    expect(readLaunchRecord(record())).toEqual(record());
    expect(readLaunchRecord({ ...record(), more: 1 })).toBeNull();
    const { since: _since, ...less } = record();
    expect(readLaunchRecord(less)).toBeNull();
    expect(readLaunchRecord({ ...record(), fixtures: { pid: 1, port: 70_000 } })).toBeNull();
    expect(readLaunchRecord({ ...record(), fixtures: { pid: 1, port: 1, x: 1 } })).toBeNull();
    expect(readLaunchRecord({ ...record(), pid: 0 })).toBeNull();
    expect(readLaunchRecord({ ...record(), profile: 'a\nb' })).toBeNull();
  });
});
