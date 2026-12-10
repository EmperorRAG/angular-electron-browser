/**
 * Main's readers of what a program at the endpoint sends, and of the rendezvous document (plan A.8). A client's
 * line and `endpoint.json` are a stranger's text: each is read here into an exact shape, with a limit on every
 * length, or refused. Also the text a proof is computed over, and the cleaning of a client's name. Pure: it
 * imports nothing but the endpoint's protocol, not even Node.
 */
import { ENDPOINT_LIMITS, type FromClient, type Rendezvous } from './endpoint-protocol';

/** An extension's id: the same text as the contract's `EXTENSION_ID`, which this file may not import. */
export const EXTENSION_PATTERN = /^[a-z][a-z0-9-]{1,31}$/;
/** A client's session, as it names itself: 1 to `ENDPOINT_LIMITS.session` (32) characters. */
export const SESSION_PATTERN = /^[A-Za-z0-9_.-]{1,32}$/;
/** 16 to 64 random bytes in base64url without padding. */
export const NONCE_PATTERN = /^[A-Za-z0-9_-]{22,86}$/;
/** An HMAC-SHA256, or the token's 32 random bytes, in base64url without padding. */
export const DIGEST_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** What a client's name keeps: ASCII letters, digits, spaces, `.`, `_` and `-`. */
const NAME_KEEPS = /[^A-Za-z0-9 ._-]/g;
/** What a version keeps. */
const VERSION_KEEPS = /[^0-9A-Za-z.+-]/g;
const VERSION_PATTERN = /^[0-9A-Za-z.+-]+$/;
/** C0, DEL and C1. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** The longest a client may write its name and its version before they are cleaned, in UTF-16 units. */
const RAW_NAME_UNITS = 256;
const RAW_VERSION_UNITS = 64;
/** The most characters a cleaned version keeps; the program's own version is in `Rendezvous.version`. */
export const VERSION_UNITS = 32;
const PATH_UNITS = 512;
const SINCE_UNITS = 64;

/**
 * An object to read keys of. An array is refused here too, though `hasOnly` would refuse it by its own
 * `length` all the same, so that no key of an array is ever read as a line's.
 */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Exactly these keys, each an own key: a line carries nothing that is not named here. */
function hasOnly(value: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean {
  const own = Reflect.ownKeys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function isText(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

function isBounded(value: unknown, min: number, max: number): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max;
}

function parsed(line: string): { readonly value: unknown } | null {
  try {
    return { value: JSON.parse(line) as unknown };
  } catch {
    return null;
  }
}

function readHello(value: Readonly<Record<string, unknown>>): FromClient | null {
  if (
    !hasOnly(value, ['t', 'v', 'extension', 'client', 'session', 'nonce', 'proof']) ||
    value['v'] !== 1 ||
    !isText(value['extension'], EXTENSION_PATTERN) ||
    !isText(value['session'], SESSION_PATTERN) ||
    !isText(value['nonce'], NONCE_PATTERN) ||
    !isText(value['proof'], DIGEST_PATTERN)
  ) {
    return null;
  }
  const client = value['client'];
  if (
    !isRecord(client) ||
    !hasOnly(client, ['name', 'version']) ||
    !isBounded(client['name'], 1, RAW_NAME_UNITS) ||
    !isBounded(client['version'], 0, RAW_VERSION_UNITS) ||
    // A name that cleans to nothing names nobody: the hello is malformed.
    cleanClientName(client['name']) === ''
  ) {
    return null;
  }
  return {
    t: 'hello',
    v: 1,
    extension: value['extension'],
    client: { name: client['name'], version: client['version'] },
    session: value['session'],
    nonce: value['nonce'],
    proof: value['proof'],
  };
}

/**
 * One line of a client's, read into its exact shape, or `null`. Before the client is greeted only a `hello` of
 * version 1 is read; after it, only `msg` and `bye`. A `msg`'s `data` is any JSON value here: its size is
 * judged by the endpoint, and nothing reads it as anything.
 */
export function readFromClient(line: string, greeted: boolean): FromClient | null {
  const read = parsed(line);
  if (!read || !isRecord(read.value)) {
    return null;
  }
  const value = read.value;
  const t = value['t'];
  if (!greeted) {
    return t === 'hello' && Object.hasOwn(value, 't') ? readHello(value) : null;
  }
  if (t === 'msg' && hasOnly(value, ['t', 'data'])) {
    return { t: 'msg', data: value['data'] };
  }
  if (t === 'bye' && hasOnly(value, ['t'])) {
    return { t: 'bye' };
  }
  return null;
}

/**
 * Whether a first line is a hello of another version than 1: an object whose own `t` is `hello` and whose own
 * `v` is a number other than 1, whatever else it holds. Such a client hears `refused` with `version` before the
 * link ends; any other line that is no hello is refused without a word.
 */
export function isOtherVersion(line: string): boolean {
  const read = parsed(line);
  if (!read || !isRecord(read.value)) {
    return false;
  }
  const value = read.value;
  return (
    Object.hasOwn(value, 't') &&
    Object.hasOwn(value, 'v') &&
    value['t'] === 'hello' &&
    typeof value['v'] === 'number' &&
    value['v'] !== 1
  );
}

/** `endpoint.json`, as it was parsed: exactly its seven keys, each within its limit, or `null`. */
export function readRendezvous(value: unknown): Rendezvous | null {
  if (
    !isRecord(value) ||
    !hasOnly(value, ['v', 'pid', 'path', 'token', 'since', 'packaged', 'version']) ||
    value['v'] !== 1
  ) {
    return null;
  }
  const { pid, path, token, since, packaged, version } = value;
  if (
    typeof pid !== 'number' ||
    !Number.isSafeInteger(pid) ||
    pid <= 0 ||
    !isBounded(path, 1, PATH_UNITS) ||
    CONTROL.test(path) ||
    !isText(token, DIGEST_PATTERN) ||
    !isBounded(since, 1, SINCE_UNITS) ||
    Number.isNaN(Date.parse(since)) ||
    typeof packaged !== 'boolean' ||
    !isBounded(version, 1, VERSION_UNITS) ||
    !VERSION_PATTERN.test(version)
  ) {
    return null;
  }
  return { v: 1, pid, path, token, since, packaged, version };
}

/** The text a proof is the HMAC of: `${label}\n${serverNonce}\n${clientNonce}`, as `PROOF` says. */
export function proofText(label: string, serverNonce: string, clientNonce: string): string {
  return `${label}\n${serverNonce}\n${clientNonce}`;
}

/**
 * A client's name as the person is shown it: ASCII letters, digits, spaces, `.`, `_` and `-` alone (no letter of
 * another script, so no look-alike, and no control, bidi or format character), runs of spaces as one, trimmed,
 * and cut to `ENDPOINT_LIMITS.name` (64). It may come out empty.
 */
export function cleanClientName(raw: string): string {
  return raw
    .replace(NAME_KEEPS, '')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, ENDPOINT_LIMITS.name)
    .trimEnd();
}

/** A client's version: `[0-9A-Za-z.+-]` alone, cut to 32. It may come out empty. */
export function cleanClientVersion(raw: string): string {
  return raw.replace(VERSION_KEEPS, '').slice(0, VERSION_UNITS);
}
