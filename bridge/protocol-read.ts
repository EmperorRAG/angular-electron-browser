/**
 * What Oriel sends the bridge, read as a stranger's (plan A.8 and A.9): a line of the endpoint, the rendezvous
 * document, and the Claude extension's answer inside a `msg`. Each is read into its exact shape by its own keys
 * (`Reflect.ownKeys`: a key more or missing, an inherited key or `__proto__` refuses), with a limit on every length,
 * or it is `null`. Nothing here throws. Pure: it imports only the two protocol files.
 */
import type { FromOriel, Rendezvous } from '../electron/main/endpoint/endpoint-protocol';
import type { ErrorCode, FromClaude, Part } from '../extensions/claude/claude-protocol';

/** 16 to 64 random bytes in base64url without padding. */
const NONCE = /^[A-Za-z0-9_-]{22,86}$/;
/** An HMAC-SHA256, or the token's 32 random bytes, in base64url without padding. */
const DIGEST = /^[A-Za-z0-9_-]{43}$/;
/** The connection's name for the client, as Oriel gives it in `ok`. */
const CLIENT = /^[A-Za-z0-9_-]{1,16}$/;
const VERSION = /^[0-9A-Za-z.+-]+$/;
/** Standard base64 with its padding. */
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
/** C0, DEL and C1. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

const PATH_UNITS = 512;
const SINCE_UNITS = 64;
const VERSION_UNITS = 32;
/** The most parts an answer holds, the longest text part, and the longest error message. */
export const ANSWER_LIMITS = { parts: 16, text: 200_000, message: 2_000 } as const;

const REFUSALS = new Set(['version', 'token', 'extension', 'person', 'busy', 'full', 'paused']);
const ENDS = new Set([
  'extension-off',
  'host-ended',
  'quitting',
  'too-large',
  'slow-reader',
  'broken',
]);

/** Every `ErrorCode`, written out: the spec holds this list equal to the type. */
export const ERROR_CODES = [
  'not-allowed',
  'not-yours',
  'site-asked',
  'site-refused',
  'stopped',
  'gone',
  'crashed',
  'stale-ref',
  'busy',
  'asking',
  'devtools',
  'dialog',
  'out-of-reach',
  'timeout',
  'invalid',
  'stale-shot',
  'unknown-tool',
  'arguments',
] as const satisfies readonly ErrorCode[];
const CODES: ReadonlySet<string> = new Set(ERROR_CODES);

type Plain = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Plain {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Exactly these keys, each an own key, and no other (symbols and `__proto__` included). */
function hasOnly(value: Plain, keys: readonly string[]): boolean {
  const own = Reflect.ownKeys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function isText(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

function isBounded(value: unknown, min: number, max: number): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max;
}

function isId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function parse(line: string): { readonly value: unknown } | null {
  try {
    return { value: JSON.parse(line) as unknown };
  } catch {
    return null;
  }
}

/** One line from Oriel, in its exact shape, or `null`. */
export function readFromOriel(line: string): FromOriel | null {
  const parsed = parse(line);
  if (parsed === null || !isRecord(parsed.value) || !Object.hasOwn(parsed.value, 't')) {
    return null;
  }
  const value = parsed.value;
  switch (value['t']) {
    case 'welcome':
      return hasOnly(value, ['t', 'v', 'nonce']) &&
        value['v'] === 1 &&
        isText(value['nonce'], NONCE)
        ? { t: 'welcome', v: 1, nonce: value['nonce'] }
        : null;
    case 'ok':
      return hasOnly(value, ['t', 'client', 'proof']) &&
        isText(value['client'], CLIENT) &&
        isText(value['proof'], DIGEST)
        ? { t: 'ok', client: value['client'], proof: value['proof'] }
        : null;
    case 'refused': {
      const reason = value['reason'];
      return hasOnly(value, ['t', 'reason']) && typeof reason === 'string' && REFUSALS.has(reason)
        ? ({ t: 'refused', reason } as FromOriel)
        : null;
    }
    case 'msg':
      return hasOnly(value, ['t', 'data']) ? { t: 'msg', data: value['data'] } : null;
    case 'end': {
      const reason = value['reason'];
      return hasOnly(value, ['t', 'reason']) && typeof reason === 'string' && ENDS.has(reason)
        ? ({ t: 'end', reason } as FromOriel)
        : null;
    }
    default:
      return null;
  }
}

/**
 * Whether a line Oriel sent is a `welcome` of another version than 1 (`v` a safe integer), so that the bridge can
 * say the two builds differ rather than that something else answered. Only `t` and `v` are looked at.
 */
export function isOtherVersionWelcome(line: string): boolean {
  const parsed = parse(line);
  if (parsed === null || !isRecord(parsed.value)) {
    return false;
  }
  const value = parsed.value;
  return (
    Object.hasOwn(value, 't') &&
    value['t'] === 'welcome' &&
    Object.hasOwn(value, 'v') &&
    typeof value['v'] === 'number' &&
    Number.isSafeInteger(value['v']) &&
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
    !isText(token, DIGEST) ||
    !isBounded(since, 1, SINCE_UNITS) ||
    Number.isNaN(Date.parse(since)) ||
    typeof packaged !== 'boolean' ||
    !isBounded(version, 1, VERSION_UNITS) ||
    !VERSION.test(version)
  ) {
    return null;
  }
  return { v: 1, pid, path, token, since, packaged, version };
}

/** The text a proof is the HMAC of: `${label}\n${serverNonce}\n${clientNonce}`, as `PROOF` says. */
export function proofText(label: string, serverNonce: string, clientNonce: string): string {
  return `${label}\n${serverNonce}\n${clientNonce}`;
}

function readPart(value: unknown): Part | null {
  if (!isRecord(value)) {
    return null;
  }
  if (value['type'] === 'text') {
    return hasOnly(value, ['type', 'text']) && isBounded(value['text'], 0, ANSWER_LIMITS.text)
      ? { type: 'text', text: value['text'] }
      : null;
  }
  if (value['type'] === 'image') {
    const { mime, data } = value;
    return hasOnly(value, ['type', 'mime', 'data']) &&
      (mime === 'image/jpeg' || mime === 'image/png') &&
      typeof data === 'string' &&
      data.length > 0 &&
      data.length % 4 === 0 &&
      BASE64.test(data)
      ? { type: 'image', mime, data }
      : null;
  }
  return null;
}

/** The Claude extension's answer, as a `msg`'s `data`, in its exact shape, or `null`. */
export function readAnswer(data: unknown): FromClaude | null {
  if (!isRecord(data) || !isId(data['id'])) {
    return null;
  }
  const id = data['id'];
  if (data['op'] === 'result') {
    const content = data['content'];
    if (
      !hasOnly(data, ['op', 'id', 'content']) ||
      !Array.isArray(content) ||
      content.length < 1 ||
      content.length > ANSWER_LIMITS.parts
    ) {
      return null;
    }
    const parts: Part[] = [];
    for (let index = 0; index < content.length; index += 1) {
      const part = Object.hasOwn(content, index) ? readPart(content[index]) : null;
      if (part === null) {
        return null;
      }
      parts.push(part);
    }
    return { op: 'result', id, content: parts };
  }
  if (data['op'] === 'error') {
    const { code, message } = data;
    return hasOnly(data, ['op', 'id', 'code', 'message']) &&
      typeof code === 'string' &&
      CODES.has(code) &&
      isBounded(message, 1, ANSWER_LIMITS.message)
      ? { op: 'error', id, code: code as ErrorCode, message }
      : null;
  }
  return null;
}

/** The `id` of an answer that `readAnswer` refused, when it carries a readable one; else `null`. */
export function answerId(data: unknown): number | null {
  return isRecord(data) && Object.hasOwn(data, 'id') && isId(data['id']) ? data['id'] : null;
}
