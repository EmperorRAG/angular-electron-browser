/**
 * Which Oriel the bridge talks to, and the documents it trusts (plan A.10).
 *
 * - The profile: `ORIEL_PROFILE`, or `--profile` on the command line, which wins. `launched` (the default) is the
 *   Oriel the bridge launched, as `current.json` records it; `default` is the person's own Oriel, in the folder
 *   Electron gives `userData` for the name `Oriel` (it asks the person at connecting); anything else is a folder,
 *   read as the `userData` of that Oriel (what `ORIEL_USER_DATA_DIR` names).
 * - `<userData>/oriel/endpoint.json` is read as a stranger's file: opened without following a link where the
 *   system can (`O_NOFOLLOW`), judged by `fstat` on the open descriptor (a regular file, this user's, mode without
 *   a bit for the group or others, 4,096 bytes at most), parsed, read through `readRendezvous`; its `pid` must be
 *   alive, and the socket it names must sit in a folder of this user's of mode 0700, and be this user's.
 * - `<tmp>/oriel-agent-<uid>/current.json` records the bridge's own launch: written whole (a new file of mode 0600,
 *   renamed), read with the same guards, in a folder of this user's of mode 0700.
 *
 * On Windows the owner and mode checks do not apply: a named pipe has no folder, and the file system gives no
 * POSIX owner or mode. There the profile's own folder's rights are what stand (CI proves the pipe), and the path
 * must be a pipe of this computer named as Oriel names its own (`ORIEL_PIPE`): anything else in a document the
 * bridge cannot hold to an owner (a share's `\\host\pipe\…`, which Windows would reach over SMB with the
 * person's credentials, another program's pipe, a file) is refused before anything connects to it.
 */
import path from 'node:path';
import type { Rendezvous } from '../electron/main/endpoint/endpoint-protocol';
import { SAY } from './answers';
import { readRendezvous } from './protocol-read';

/** The only path endpoint.json may name on Windows: a pipe of this computer, `\\.\pipe\oriel-<32 hex>` (plan A.8). */
export const ORIEL_PIPE = /^\\\\\.\\pipe\\oriel-[0-9a-f]{32}$/;

/** The most bytes endpoint.json and current.json may hold. */
export const DOCUMENT_BYTES = 4_096;

export type ProfileChoice =
  | { readonly kind: 'launched' }
  | { readonly kind: 'default' }
  | { readonly kind: 'folder'; readonly folder: string };

/** What the bridge reads of a file's status. */
export interface FileStatus {
  readonly uid: number;
  readonly mode: number;
  readonly size: number;
  isFile(): boolean;
  isDirectory(): boolean;
  isSocket(): boolean;
  isSymbolicLink(): boolean;
}

/** The part of `node:fs` the bridge's documents need; a spec hands in its own. */
export interface DocumentFs {
  openSync(file: string, flags: number | string, mode?: number): number;
  fstatSync(fd: number): FileStatus;
  readSync(
    fd: number,
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number | null,
  ): number;
  writeSync(fd: number, data: string): number;
  closeSync(fd: number): void;
  lstatSync(file: string): FileStatus;
  mkdirSync(folder: string, options: { readonly mode: number }): unknown;
  renameSync(from: string, to: string): void;
  unlinkSync(file: string): void;
}

export interface RendezvousDeps {
  readonly platform: NodeJS.Platform;
  /** `process.getuid()`, or null on Windows. */
  readonly uid: number | null;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly home: string;
  readonly tmp: string;
  readonly cwd: string;
  readonly fs: DocumentFs;
  /** `O_RDONLY | O_NOFOLLOW` where the system has it. */
  readonly readFlags: number;
  /** `process.kill(pid, 0)`: false when it throws `ESRCH`. */
  readonly alive: (pid: number) => boolean;
  /** A few random hexadecimal characters, for a temporary file's name. */
  readonly randomHex: (characters: number) => string;
}

/** Where a fixture server the bridge started listens. */
export interface FixtureRecord {
  readonly pid: number;
  readonly port: number;
}

/** `current.json`, exactly. */
export interface LaunchRecord {
  readonly v: 1;
  readonly pid: number;
  /** The throwaway profile's folder, which holds `data/`, `downloads/` and the logs. */
  readonly profile: string;
  /** `<profile>/data`, what `ORIEL_USER_DATA_DIR` named. */
  readonly userData: string;
  readonly since: string;
  readonly fixtures: FixtureRecord | null;
}

/** Why a document was refused: `missing` when it is not there, `unsafe` for everything else. */
export type DocumentRead<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly missing: boolean; readonly text: string };

/** The Oriel a profile names, read and checked. */
export type EndpointRead =
  | { readonly ok: true; readonly doc: Rendezvous; readonly userData: string }
  | { readonly ok: false; readonly text: string; readonly missing: boolean };

const errorCode = (error: unknown): string | null =>
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : null;

/** The profile from `--profile` (which wins) or `ORIEL_PROFILE`, a folder made absolute against `cwd`. */
export function chooseProfile(
  flag: string | undefined,
  variable: string | undefined,
  cwd: string,
): ProfileChoice {
  const named = flag !== undefined && flag !== '' ? flag : variable;
  if (named === undefined || named === '' || named === 'launched') {
    return { kind: 'launched' };
  }
  if (named === 'default') {
    return { kind: 'default' };
  }
  return { kind: 'folder', folder: path.resolve(cwd, named) };
}

/** The folder Electron gives `userData` for the app named `Oriel`, on each system. */
export function defaultUserData(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): string {
  if (platform === 'darwin') {
    return path.posix.join(home, 'Library', 'Application Support', 'Oriel');
  }
  if (platform === 'win32') {
    const appData = env['APPDATA'];
    return path.win32.join(
      appData !== undefined && appData !== ''
        ? appData
        : path.win32.join(home, 'AppData', 'Roaming'),
      'Oriel',
    );
  }
  const config = env['XDG_CONFIG_HOME'];
  return path.posix.join(
    config !== undefined && config !== '' && path.posix.isAbsolute(config)
      ? config
      : path.posix.join(home, '.config'),
    'Oriel',
  );
}

/** `<tmp>/oriel-agent-<uid>`: the bridge's own folder, `w` for the uid on Windows. */
export const agentFolderOf = (tmp: string, uid: number | null): string =>
  path.join(tmp, `oriel-agent-${uid === null ? 'w' : String(uid)}`);

export interface Rendezvousing {
  /** The `userData` folder a profile names, or the text that says why there is none. */
  userDataOf(choice: ProfileChoice): DocumentRead<string>;
  /** `<userData>/oriel/endpoint.json`, read and checked, with its Oriel alive and its socket in a folder of ours. */
  readEndpoint(userData: string): EndpointRead;
  /** The Oriel a profile names: `userDataOf`, then `readEndpoint`. */
  endpointOf(choice: ProfileChoice): EndpointRead;
  /** `<tmp>/oriel-agent-<uid>`, made if it is not there, and checked. */
  agentFolder(): DocumentRead<string>;
  /** `<tmp>/oriel-agent-<uid>/shots`, made if it is not there, and checked as the bridge's own folder is. */
  shotsFolder(): DocumentRead<string>;
  /** Where `current.json` is, for a text that names it. */
  readonly currentFile: string;
  readCurrent(): DocumentRead<LaunchRecord>;
  writeCurrent(record: LaunchRecord): DocumentRead<string>;
  removeCurrent(): void;
}

export function createRendezvous(deps: RendezvousDeps): Rendezvousing {
  const posix = deps.platform !== 'win32';
  const { fs } = deps;
  const agent = agentFolderOf(deps.tmp, deps.uid);
  const currentFile = path.join(agent, 'current.json');

  /** A folder of this user's, no link, mode exactly 0700. Always true on Windows. */
  const isPrivateFolder = (folder: string): boolean => {
    if (!posix) {
      return true;
    }
    try {
      const status = fs.lstatSync(folder);
      return (
        status.isDirectory() &&
        !status.isSymbolicLink() &&
        status.uid === deps.uid &&
        (status.mode & 0o777) === 0o700
      );
    } catch {
      return false;
    }
  };

  /**
   * Reads a document of ours as a stranger's: opened without following a link, judged on the open descriptor,
   * at most `DOCUMENT_BYTES`, parsed. `texts` gives the words of each refusal.
   */
  const readDocument = (
    file: string,
    texts: {
      readonly missing: string;
      readonly notPlain: string;
      readonly othersMayRead: string;
      readonly tooLarge: string;
      readonly notJson: string;
      readonly unreadable: string;
    },
  ): DocumentRead<unknown> => {
    let fd: number;
    try {
      fd = fs.openSync(file, deps.readFlags);
    } catch (error) {
      const code = errorCode(error);
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return { ok: false, missing: true, text: texts.missing };
      }
      // A link is refused by O_NOFOLLOW with ELOOP (EMLINK on some systems).
      if (code === 'ELOOP' || code === 'EMLINK') {
        return { ok: false, missing: false, text: texts.notPlain };
      }
      return { ok: false, missing: false, text: texts.unreadable };
    }
    try {
      const status = fs.fstatSync(fd);
      if (!status.isFile()) {
        return { ok: false, missing: false, text: texts.notPlain };
      }
      if (posix && (status.uid !== deps.uid || (status.mode & 0o077) !== 0)) {
        return { ok: false, missing: false, text: texts.othersMayRead };
      }
      if (status.size > DOCUMENT_BYTES) {
        return { ok: false, missing: false, text: texts.tooLarge };
      }
      // One byte more than the limit: a file that grew after fstat is still caught.
      const buffer = new Uint8Array(DOCUMENT_BYTES + 1);
      let length = 0;
      for (;;) {
        const read = fs.readSync(fd, buffer, length, buffer.length - length, null);
        if (read <= 0) {
          break;
        }
        length += read;
        if (length > DOCUMENT_BYTES) {
          return { ok: false, missing: false, text: texts.tooLarge };
        }
      }
      try {
        return {
          ok: true,
          value: JSON.parse(Buffer.from(buffer.subarray(0, length)).toString('utf8')),
        };
      } catch {
        return { ok: false, missing: false, text: texts.notJson };
      }
    } catch {
      return { ok: false, missing: false, text: texts.unreadable };
    } finally {
      try {
        fs.closeSync(fd);
      } catch {
        // Nothing more to do with it.
      }
    }
  };

  const readEndpoint = (userData: string): EndpointRead => {
    const read = readDocument(path.join(userData, 'oriel', 'endpoint.json'), {
      missing: SAY.notListening(userData),
      notPlain: SAY.notPlain(userData),
      othersMayRead: SAY.othersMayRead(userData),
      tooLarge: SAY.tooLarge(userData),
      notJson: SAY.notJson(userData),
      unreadable: SAY.unreadable(userData),
    });
    if (!read.ok) {
      return { ok: false, missing: read.missing, text: read.text };
    }
    const doc = readRendezvous(read.value);
    if (doc === null) {
      return { ok: false, missing: false, text: SAY.notRendezvous(userData) };
    }
    if (!deps.alive(doc.pid)) {
      return { ok: false, missing: true, text: SAY.dead };
    }
    if (!posix && !ORIEL_PIPE.test(doc.path)) {
      return { ok: false, missing: false, text: SAY.pipeNotOriels };
    }
    if (posix) {
      let socketIsOurs = false;
      try {
        const socket = fs.lstatSync(doc.path);
        socketIsOurs = socket.isSocket() && socket.uid === deps.uid;
      } catch {
        socketIsOurs = false;
      }
      if (!path.isAbsolute(doc.path) || !isPrivateFolder(path.dirname(doc.path)) || !socketIsOurs) {
        return { ok: false, missing: false, text: SAY.socketNotYours };
      }
    }
    return { ok: true, doc, userData };
  };

  const agentFolder = (): DocumentRead<string> => {
    try {
      fs.mkdirSync(agent, { mode: 0o700 });
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') {
        return { ok: false, missing: false, text: SAY.agentFolder(agent) };
      }
    }
    return isPrivateFolder(agent)
      ? { ok: true, value: agent }
      : { ok: false, missing: false, text: SAY.agentFolder(agent) };
  };

  const shotsFolder = (): DocumentRead<string> => {
    const folder = agentFolder();
    if (!folder.ok) {
      return folder;
    }
    const shots = path.join(agent, 'shots');
    try {
      fs.mkdirSync(shots, { mode: 0o700 });
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') {
        return { ok: false, missing: false, text: SAY.shotsFolder(shots) };
      }
    }
    // A folder that was there already is held to the same rules: a directory of ours, no link, 0700.
    return isPrivateFolder(shots)
      ? { ok: true, value: shots }
      : { ok: false, missing: false, text: SAY.shotsFolder(shots) };
  };

  const readCurrent = (): DocumentRead<LaunchRecord> => {
    if (posix) {
      // A folder that is not there yet holds no record; one that is not private is refused.
      try {
        fs.lstatSync(agent);
      } catch {
        return { ok: false, missing: true, text: SAY.noLaunch };
      }
      if (!isPrivateFolder(agent)) {
        return { ok: false, missing: false, text: SAY.agentFolder(agent) };
      }
    }
    const unsafe = SAY.currentUnsafe(agent);
    const read = readDocument(currentFile, {
      missing: SAY.noLaunch,
      notPlain: unsafe,
      othersMayRead: unsafe,
      tooLarge: unsafe,
      notJson: unsafe,
      unreadable: unsafe,
    });
    if (!read.ok) {
      return read;
    }
    const record = readLaunchRecord(read.value);
    return record === null
      ? { ok: false, missing: false, text: unsafe }
      : { ok: true, value: record };
  };

  const writeCurrent = (record: LaunchRecord): DocumentRead<string> => {
    const folder = agentFolder();
    if (!folder.ok) {
      return folder;
    }
    const temporary = path.join(agent, `current.json.${deps.randomHex(8)}.tmp`);
    try {
      const fd = fs.openSync(temporary, 'wx', 0o600);
      try {
        fs.writeSync(fd, JSON.stringify(record));
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(temporary, currentFile);
      return { ok: true, value: currentFile };
    } catch {
      try {
        fs.unlinkSync(temporary);
      } catch {
        // It was never made.
      }
      return { ok: false, missing: false, text: SAY.agentFolder(agent) };
    }
  };

  const removeCurrent = (): void => {
    try {
      fs.unlinkSync(currentFile);
    } catch {
      // Already gone.
    }
  };

  const userDataOf = (choice: ProfileChoice): DocumentRead<string> => {
    switch (choice.kind) {
      case 'default':
        return { ok: true, value: defaultUserData(deps.platform, deps.env, deps.home) };
      case 'folder':
        return { ok: true, value: choice.folder };
      case 'launched': {
        const current = readCurrent();
        return current.ok ? { ok: true, value: current.value.userData } : current;
      }
    }
  };

  return {
    userDataOf,
    readEndpoint,
    endpointOf(choice) {
      const userData = userDataOf(choice);
      return userData.ok
        ? readEndpoint(userData.value)
        : { ok: false, missing: userData.missing, text: userData.text };
    },
    agentFolder,
    shotsFolder,
    currentFile,
    readCurrent,
    writeCurrent,
    removeCurrent,
  };
}

const PROFILE_UNITS = 1_024;

function isFolderText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= PROFILE_UNITS &&
    !/[\u0000-\u001f\u007f-\u009f]/.test(value)
  );
}

function isPid(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/** `current.json`, as it was parsed: exactly its six keys, or `null`. */
export function readLaunchRecord(value: unknown): LaunchRecord | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Readonly<Record<string, unknown>>;
  const keys = ['v', 'pid', 'profile', 'userData', 'since', 'fixtures'];
  const own = Reflect.ownKeys(record);
  if (own.length !== keys.length || !keys.every((key) => Object.hasOwn(record, key))) {
    return null;
  }
  const { v, pid, profile, userData, since, fixtures } = record;
  if (
    v !== 1 ||
    !isPid(pid) ||
    !isFolderText(profile) ||
    !isFolderText(userData) ||
    typeof since !== 'string' ||
    since.length > 64 ||
    Number.isNaN(Date.parse(since))
  ) {
    return null;
  }
  if (fixtures === null) {
    return { v: 1, pid, profile, userData, since, fixtures: null };
  }
  if (typeof fixtures !== 'object' || Array.isArray(fixtures)) {
    return null;
  }
  const server = fixtures as Readonly<Record<string, unknown>>;
  const port = server['port'];
  if (
    Reflect.ownKeys(server).length !== 2 ||
    !Object.hasOwn(server, 'pid') ||
    !Object.hasOwn(server, 'port') ||
    !isPid(server['pid']) ||
    typeof port !== 'number' ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65_535
  ) {
    return null;
  }
  return { v: 1, pid, profile, userData, since, fixtures: { pid: server['pid'], port } };
}
