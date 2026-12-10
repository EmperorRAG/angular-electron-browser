/**
 * Where the endpoint's socket goes, from plain facts about the system (plan A.8, amendment AM-9). Pure: the Node
 * side (`endpoint-node.ts`) gathers the facts, makes the folder and checks it.
 *
 * - Windows: a named pipe with a new random name each time the endpoint starts listening. No folder.
 * - macOS and Linux: a folder that `mkdtemp` makes with mode 0700, named `oriel-endpoint-XXXXXX`, and the
 *   socket `e.sock` inside it. A socket's path has a hard limit in bytes (`sun_path`): 103 on macOS, 107 on
 *   Linux. On Linux the folder goes under `$XDG_RUNTIME_DIR` when that is a directory of the user's own, no
 *   link, with mode exactly 0700; else, as on macOS, under the system's temporary folder.
 * - When the path there would pass the limit (a long `TMPDIR`), the folder is made under `/tmp` instead, as
 *   `oriel-endpoint-<uid>-XXXXXX`, and must be checked once made, since `/tmp` is everybody's.
 */

/** What `lstat` said of a folder. */
export interface FolderFacts {
  readonly isDirectory: boolean;
  readonly isLink: boolean;
  readonly uid: number;
  /** `stat.mode`, type bits included. */
  readonly mode: number;
}

export interface PlaceFacts {
  /** `process.platform`. */
  readonly platform: string;
  /** `process.getuid()`, or `null` where there is none (Windows). */
  readonly uid: number | null;
  /** `os.tmpdir()`. */
  readonly tmpdir: string;
  /** `$XDG_RUNTIME_DIR`, or `null` when it is not set. */
  readonly xdgRuntimeDir: string | null;
  /** What `lstat` said of it, or `null` when it is not set or `lstat` failed. */
  readonly xdgRuntimeDirStat: FolderFacts | null;
  /** 16 random bytes as 32 lower-case hex digits: the pipe's name. */
  readonly random32Hex: string;
}

export const FOLDER_PREFIX = 'oriel-endpoint-';
export const SOCKET_NAME = 'e.sock';
/** The most bytes a socket's path may have: `sun_path` holds 104 on macOS and 108 on Linux, its last a NUL. */
export const PATH_LIMIT: Readonly<Record<string, number>> = { darwin: 103, linux: 107 };
/** The folder for a long `TMPDIR`. */
export const FALLBACK_PARENT = '/tmp';
/** What `mkdtemp` adds to a prefix. */
const MKDTEMP_SUFFIX = 'XXXXXX';
const HEX32 = /^[0-9a-f]{32}$/;

export type Place =
  | { readonly kind: 'pipe'; readonly path: string }
  | {
      readonly kind: 'folder';
      /** The folder `mkdtemp` makes the socket's folder in. */
      readonly parent: string;
      /** `mkdtemp`'s prefix: `oriel-endpoint-`, or `oriel-endpoint-<uid>-` under `/tmp`. */
      readonly prefix: string;
      readonly socket: typeof SOCKET_NAME;
      /** The most bytes the socket's path may have. */
      readonly limit: number;
      /** True when the folder is made under `/tmp` because the path under the temporary folder was too long. */
      readonly fallback: boolean;
    };

/** `parent` and `name` joined by one `/`. */
export function joinPlace(parent: string, name: string): string {
  const trimmed = parent.replace(/\/+$/, '');
  return `${trimmed}/${name}`;
}

/** The socket's path in a folder made by `mkdtemp(parent/prefix)`, with `XXXXXX` for what `mkdtemp` adds. */
function socketPath(parent: string, prefix: string): string {
  return joinPlace(joinPlace(parent, `${prefix}${MKDTEMP_SUFFIX}`), SOCKET_NAME);
}

/** A directory of the user's own, no link, with mode exactly 0700. */
export function isOwnPrivateFolder(facts: FolderFacts | null, uid: number): boolean {
  return (
    facts !== null &&
    facts.isDirectory &&
    !facts.isLink &&
    facts.uid === uid &&
    (facts.mode & 0o7777) === 0o700
  );
}

/** Where the socket goes, or `null` when it can go nowhere safe (an unknown system, no user id, a path too long). */
export function chooseSocketPlace(facts: PlaceFacts): Place | null {
  if (facts.platform === 'win32') {
    return HEX32.test(facts.random32Hex)
      ? { kind: 'pipe', path: `\\\\.\\pipe\\oriel-${facts.random32Hex}` }
      : null;
  }
  const limit = Object.hasOwn(PATH_LIMIT, facts.platform) ? PATH_LIMIT[facts.platform] : undefined;
  const uid = facts.uid;
  if (limit === undefined || uid === null || !Number.isSafeInteger(uid) || uid < 0) {
    return null;
  }
  const parent =
    facts.platform === 'linux' &&
    facts.xdgRuntimeDir !== null &&
    facts.xdgRuntimeDir.startsWith('/') &&
    isOwnPrivateFolder(facts.xdgRuntimeDirStat, uid)
      ? facts.xdgRuntimeDir
      : facts.tmpdir;
  if (parent.startsWith('/') && Buffer.byteLength(socketPath(parent, FOLDER_PREFIX)) <= limit) {
    return {
      kind: 'folder',
      parent,
      prefix: FOLDER_PREFIX,
      socket: SOCKET_NAME,
      limit,
      fallback: false,
    };
  }
  const prefix = `${FOLDER_PREFIX}${uid}-`;
  if (Buffer.byteLength(socketPath(FALLBACK_PARENT, prefix)) > limit) {
    return null;
  }
  return {
    kind: 'folder',
    parent: FALLBACK_PARENT,
    prefix,
    socket: SOCKET_NAME,
    limit,
    fallback: true,
  };
}
