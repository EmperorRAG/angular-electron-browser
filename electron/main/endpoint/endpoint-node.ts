/**
 * The endpoint's Node side: the socket (`node:net`), its folder and the rendezvous document (`node:fs`), the
 * proofs (`node:crypto`), composed with `createEndpoint` so that the wiring writes only a few lines. Never
 * `electron`.
 *
 * - The socket listens at a path alone, never at a host or a port. On macOS and Linux it is `e.sock` in a folder
 *   that `mkdtemp` made with mode 0700, and is made 0600 as soon as it listens (it is born with the umask's
 *   mode; the folder covers that moment). On Windows it is a named pipe with a new random name.
 * - `endpoint.json` is written whole: a temporary name opened exclusively, without following a link, with mode
 *   0600, written, put on the disk, closed and renamed over the document. It is no persistence document: no
 *   backup keeps an old token.
 * - Nothing is ever removed through a link, nothing recursively, and nothing that `lstat` does not say is this
 *   user's.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import {
  chmod,
  type FileHandle,
  lstat,
  mkdtemp,
  open,
  readdir,
  rename,
  rmdir,
  unlink,
} from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { GLOBAL_TIMERS, type Timers } from '../ipc/throttle';
import {
  createEndpoint,
  type Endpoint,
  type EndpointDeps,
  type Link,
  type SocketPlace,
} from './endpoint';
import { readRendezvous } from './endpoint-lines';
import { ENDPOINT_LIMITS, type Rendezvous } from './endpoint-protocol';
import {
  chooseSocketPlace,
  type FolderFacts,
  isOwnPrivateFolder,
  SOCKET_NAME,
} from './socket-place';

/** `O_NOFOLLOW` where the system has it. Windows has none. */
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;
export const RENDEZVOUS_NAME = 'endpoint.json';
/** A document's temporary name while it is written (`writeRendezvous`): one a crash left holds an old token. */
const RENDEZVOUS_TEMPORARY = /^endpoint\.json\.tmp-[0-9a-f]{16}$/;
/** The most bytes an old document may have to be read at all. */
const RENDEZVOUS_BYTES = 4_096;
/** The folders a sweep may take away (AM-9): `mkdtemp`'s, under the temporary folder or under `/tmp`. */
const SWEPT_FOLDER = [/^oriel-endpoint-[A-Za-z0-9]{6}$/, /^oriel-endpoint-\d+-[A-Za-z0-9]{6}$/];
const SOCKET_MODE = 0o600;
const FILE_MODE = 0o600;
/** How long a socket the endpoint ended may stay before the server's close destroys it. */
const CLOSE_GRACE_MS = 3_000;

export interface NodeEndpointOptions {
  /** `<userData>/oriel`, made by persistence with mode 0700. */
  readonly folder: string;
  readonly identity: { readonly pid: number; readonly packaged: boolean; readonly version: string };
  readonly seeded: boolean;
  readonly extensions: EndpointDeps['extensions'];
  readonly ask: EndpointDeps['ask'];
  readonly question: EndpointDeps['question'];
  /** `GLOBAL_TIMERS` when not given. */
  readonly timers?: Timers;
}

function codeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
}

/** `lstat`, or `null` when nothing is there. */
async function lstatOrNull(at: string): Promise<Awaited<ReturnType<typeof lstat>> | null> {
  try {
    return await lstat(at);
  } catch (error) {
    if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR') {
      return null;
    }
    throw error;
  }
}

function folderFacts(stat: Awaited<ReturnType<typeof lstat>> | null): FolderFacts | null {
  return stat
    ? {
        isDirectory: stat.isDirectory(),
        isLink: stat.isSymbolicLink(),
        uid: Number(stat.uid),
        mode: Number(stat.mode),
      }
    : null;
}

const userId = (): number | null =>
  typeof process.getuid === 'function' ? process.getuid() : null;

/** Unlinks the socket at `at` when `lstat` says a socket of this user's. */
async function unlinkSocket(at: string, uid: number): Promise<void> {
  const stat = await lstatOrNull(at);
  if (stat?.isSocket() && Number(stat.uid) === uid) {
    await unlink(at).catch((error: unknown) => {
      if (codeOf(error) !== 'ENOENT') {
        throw error;
      }
    });
  }
}

/** Removes `folder` when `lstat` says a directory of this user's and no link; a folder that holds anything stays. */
async function removeFolder(folder: string, uid: number): Promise<void> {
  const stat = await lstatOrNull(folder);
  if (!stat || !stat.isDirectory() || stat.isSymbolicLink() || Number(stat.uid) !== uid) {
    return;
  }
  await rmdir(folder).catch((error: unknown) => {
    // Not empty: what else is in it is not ours to take away.
    if (codeOf(error) !== 'ENOENT' && codeOf(error) !== 'ENOTEMPTY' && codeOf(error) !== 'EEXIST') {
      throw error;
    }
  });
}

/** A new place for the socket, made and checked; `null` when there is none that is safe. */
export async function makeSocketPlace(): Promise<SocketPlace | null> {
  const uid = userId();
  const xdg = process.env['XDG_RUNTIME_DIR'];
  const xdgRuntimeDir = typeof xdg === 'string' && xdg !== '' ? xdg : null;
  let xdgStat: FolderFacts | null = null;
  if (xdgRuntimeDir !== null && process.platform === 'linux') {
    xdgStat = folderFacts(await lstatOrNull(xdgRuntimeDir).catch(() => null));
  }
  const chosen = chooseSocketPlace({
    platform: process.platform,
    uid,
    tmpdir: os.tmpdir(),
    xdgRuntimeDir,
    xdgRuntimeDirStat: xdgStat,
    random32Hex: randomBytes(16).toString('hex'),
  });
  if (!chosen) {
    return null;
  }
  if (chosen.kind === 'pipe') {
    return { path: chosen.path, remove: () => Promise.resolve() };
  }
  if (uid === null) {
    return null;
  }
  const folder = await mkdtemp(path.join(chosen.parent, chosen.prefix));
  const socket = path.join(folder, chosen.socket);
  // `mkdtemp` makes its folder 0700; under `/tmp`, which is everybody's, that is checked all the same.
  if (
    !isOwnPrivateFolder(folderFacts(await lstatOrNull(folder)), uid) ||
    Buffer.byteLength(socket) > chosen.limit
  ) {
    await removeFolder(folder, uid);
    return null;
  }
  return {
    path: socket,
    remove: async () => {
      await unlinkSocket(socket, uid);
      await removeFolder(folder, uid);
    },
  };
}

function linkOf(socket: Socket): Link {
  // An error ends the socket, and `'close'` follows it: that is how the endpoint hears of it.
  socket.on('error', () => undefined);
  return {
    write: (line) => {
      if (!socket.writable) {
        return 'written';
      }
      const bytes = Buffer.byteLength(line, 'utf8') + 1;
      if (socket.writableLength + bytes > ENDPOINT_LIMITS.outQueue) {
        return 'full';
      }
      socket.write(`${line}\n`);
      return 'written';
    },
    queued: () => socket.writableLength,
    onChunk: (listener) => {
      socket.on('data', (chunk: Buffer) => listener(chunk));
    },
    onClose: (listener) => {
      socket.once('close', () => listener());
    },
    end: () => {
      socket.end();
    },
    destroy: () => {
      socket.destroy();
    },
  };
}

/** Listens at `at`, a path alone; on macOS and Linux the socket is made 0600 and checked before anyone is served. */
export async function serveAt(
  at: string,
  onLink: (link: Link) => void,
  timers: Timers = GLOBAL_TIMERS,
): Promise<{ close(): Promise<void> }> {
  const sockets = new Set<Socket>();
  let open = false;
  const server = createServer({ allowHalfOpen: false }, (socket) => {
    if (!open) {
      socket.destroy();
      return;
    }
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    onLink(linkOf(socket));
  });
  const closeServer = (): Promise<void> =>
    new Promise((resolve) => {
      open = false;
      server.close(() => resolve());
      if (sockets.size > 0) {
        timers.setTimeout(() => {
          for (const socket of sockets) {
            socket.destroy();
          }
        }, CLOSE_GRACE_MS);
      }
    });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(at, () => {
      server.off('error', reject);
      resolve();
    });
  });
  server.on('error', () => undefined);
  if (process.platform !== 'win32') {
    const uid = userId();
    try {
      await chmod(at, SOCKET_MODE);
      const stat = await lstat(at);
      if (
        !stat.isSocket() ||
        Number(stat.uid) !== uid ||
        (Number(stat.mode) & 0o777) !== SOCKET_MODE
      ) {
        throw new Error('The socket is not as it was made.');
      }
    } catch (error) {
      await closeServer();
      throw error;
    }
  }
  open = true;
  return { close: closeServer };
}

/** `endpoint.json` in `folder`, written whole by rename, with mode 0600. */
export async function writeRendezvous(folder: string, doc: Rendezvous): Promise<void> {
  const own = await lstat(folder);
  if (!own.isDirectory() || own.isSymbolicLink()) {
    throw new Error('The profile folder is not a folder.');
  }
  const temporary = path.join(folder, `${RENDEZVOUS_NAME}.tmp-${randomBytes(8).toString('hex')}`);
  const handle = await open(
    temporary,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW,
    FILE_MODE,
  );
  try {
    try {
      await handle.writeFile(JSON.stringify(doc), 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, path.join(folder, RENDEZVOUS_NAME));
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

/** Unlinks `endpoint.json` when `lstat` says a regular file: never through a link. */
export async function removeRendezvous(folder: string): Promise<void> {
  const at = path.join(folder, RENDEZVOUS_NAME);
  const stat = await lstatOrNull(at);
  if (stat?.isFile()) {
    await unlink(at).catch((error: unknown) => {
      if (codeOf(error) !== 'ENOENT') {
        throw error;
      }
    });
  }
}

/** An old `endpoint.json` as it is on disk: a regular file of this user's, 4,096 bytes at most, read without following a link. */
async function readOldRendezvous(at: string, uid: number): Promise<Rendezvous | 'other' | null> {
  let handle: FileHandle;
  try {
    handle = await open(at, constants.O_RDONLY | NO_FOLLOW | (constants.O_NONBLOCK ?? 0));
  } catch (error) {
    // Nothing there, or a link, which is not followed and not removed.
    if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ELOOP') {
      return null;
    }
    throw error;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || Number(stat.uid) !== uid) {
      return null;
    }
    if (stat.size > RENDEZVOUS_BYTES) {
      return 'other';
    }
    const buffer = Buffer.alloc(RENDEZVOUS_BYTES + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > RENDEZVOUS_BYTES) {
      return 'other';
    }
    let value: unknown;
    try {
      value = JSON.parse(buffer.subarray(0, bytesRead).toString('utf8'));
    } catch {
      return 'other';
    }
    return readRendezvous(value) ?? 'other';
  } finally {
    await handle.close();
  }
}

/**
 * Unlinks the temporary documents a run left in `folder` when it ended between writing one and renaming it: each
 * named as `writeRendezvous` names them, and a regular file of this user's by `lstat` (never through a link).
 */
async function sweepTemporaries(folder: string, uid: number | null): Promise<void> {
  let names: string[];
  try {
    names = await readdir(folder);
  } catch (error) {
    if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR') {
      return;
    }
    throw error;
  }
  for (const name of names) {
    if (!RENDEZVOUS_TEMPORARY.test(name)) {
      continue;
    }
    const at = path.join(folder, name);
    const stat = await lstatOrNull(at);
    if (stat?.isFile() && (uid === null || Number(stat.uid) === uid)) {
      await unlink(at).catch((error: unknown) => {
        if (codeOf(error) !== 'ENOENT') {
          throw error;
        }
      });
    }
  }
}

/**
 * Takes away what a run that did not quit left in `folder`: the temporary documents it was writing, the socket
 * and the folder its document names, when that folder is one `mkdtemp` made for the endpoint (AM-9), of this
 * user's and no link, and then the document.
 */
export async function sweepRendezvous(folder: string): Promise<void> {
  const uid = userId();
  const own = await lstatOrNull(folder);
  if (!own?.isDirectory() || own.isSymbolicLink()) {
    // No profile folder of ours to look in: nothing is followed through a link.
    return;
  }
  await sweepTemporaries(folder, uid);
  if (uid === null) {
    // Windows: a pipe leaves nothing behind but the document.
    await removeRendezvous(folder);
    return;
  }
  const at = path.join(folder, RENDEZVOUS_NAME);
  const old = await readOldRendezvous(at, uid);
  if (old === null) {
    return;
  }
  if (old !== 'other' && path.isAbsolute(old.path) && path.basename(old.path) === SOCKET_NAME) {
    const socketFolder = path.dirname(old.path);
    const name = path.basename(socketFolder);
    const stat = await lstatOrNull(socketFolder);
    if (
      SWEPT_FOLDER.some((pattern) => pattern.test(name)) &&
      stat?.isDirectory() &&
      !stat.isSymbolicLink() &&
      Number(stat.uid) === uid
    ) {
      await unlinkSocket(old.path, uid);
      await removeFolder(socketFolder, uid);
    }
  }
  await removeRendezvous(folder);
}

export function createNodeEndpoint(options: NodeEndpointOptions): Endpoint {
  const timers = options.timers ?? GLOBAL_TIMERS;
  return createEndpoint({
    place: makeSocketPlace,
    serve: (at, onLink) => serveAt(at, onLink, timers),
    rendezvous: {
      write: (doc) => writeRendezvous(options.folder, doc),
      remove: () => removeRendezvous(options.folder),
      sweep: () => sweepRendezvous(options.folder),
    },
    random: () => randomBytes(32).toString('base64url'),
    prove: (token, text) => createHmac('sha256', token).update(text).digest('base64url'),
    same: (a, b) => {
      const left = Buffer.from(a, 'utf8');
      const right = Buffer.from(b, 'utf8');
      return left.length === right.length && timingSafeEqual(left, right);
    },
    ask: options.ask,
    question: options.question,
    extensions: options.extensions,
    seeded: options.seeded,
    timers,
    identity: { ...options.identity, now: () => new Date().toISOString() },
  });
}
