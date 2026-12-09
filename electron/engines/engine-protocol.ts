/**
 * The messages between the main process and the engine view, over one message port, and the limits both ends
 * keep. The two share this file, and it imports nothing. Each end reads what arrives through a guard: main
 * treats the view as hostile, because the engine works on text of pages.
 */

/** What one `translate` holds at most. A text over the limit is not sent, and its block stays as it is. */
export const MAX_BATCH_TEXTS = 16;
export const MAX_BATCH_LENGTH = 6_000;
export const MAX_TEXT_LENGTH = 6_000;

/** The longest answer main takes for a text of `length` characters. */
export const maxAnswerLength = (length: number): number => length * 8 + 256;

/** How long main waits: for the engine to start, for a pair's files to load, for one batch. */
export const ENGINE_START_MS = 30_000;
export const ENGINE_LOAD_MS = 60_000;
export const ENGINE_BATCH_MS = 60_000;

/** An engine view that has had nothing to do for this long is ended. */
export const ENGINE_IDLE_MS = 5 * 60_000;

/**
 * How the port reaches the page. Main posts it to the view on this channel. The preload passes it on to
 * the page as a window message whose data is this same text, and the page takes that message's first
 * port. A preload may import nothing of Oriel's but the contract, so it holds this text a second time.
 */
export const ENGINE_PORT_CHANNEL = 'engine:port';

/** A pair's name in the messages: `de-en`. */
export const pairOf = (from: string, to: string): string => `${from}-${to}`;

export type ToEngine =
  /** `wasm` is the engine's binary. `null` asks for the engine that answers by rule, which only tests use. */
  | { readonly type: 'start'; readonly wasm: Uint8Array | null }
  | {
      readonly type: 'load';
      readonly pair: string;
      readonly from: string;
      readonly to: string;
      readonly model: Uint8Array;
      readonly lex: Uint8Array;
      readonly vocab: Uint8Array;
    }
  | {
      readonly type: 'translate';
      readonly id: number;
      readonly pair: string;
      /** The texts are markup of Oriel's own making, and the answers must be too. */
      readonly html: boolean;
      readonly texts: readonly string[];
    }
  | { readonly type: 'drop'; readonly pair: string };

export type FromEngine =
  | { readonly type: 'ready' }
  | { readonly type: 'loaded'; readonly pair: string }
  /** As many texts as were sent, in their order. */
  | { readonly type: 'translated'; readonly id: number; readonly texts: readonly string[] }
  /** Never with a text: neither of a page nor of the engine. */
  | {
      readonly type: 'failed';
      readonly what: 'start' | 'load' | 'translate';
      readonly id: number | null;
      readonly pair: string | null;
    };

// ---------------------------------------------------------------------------------------------------------
// The guards. Each end reads a message through one of these before it reads a field: a message is exactly one
// of the shapes above, every key present and no other, or it is dropped.

/** `<from>-<to>`, each a primary subtag in lower case. */
const PAIR = /^[a-z]{2,3}-[a-z]{2,3}$/;
const LANGUAGE = /^[a-z]{2,3}$/;

/**
 * An object to read keys of. Refusing an array here decides nothing on its own: `hasOnly` refuses every array
 * as well, by the own `length` no array can be without (not even through a proxy). It stays so that no key of an
 * array is ever read as a message's.
 */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Exactly these keys, each present: a message carries nothing that is not named here. */
function hasOnly(value: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean {
  const own = Reflect.ownKeys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

/** An id: a whole number that is not negative and that a double holds exactly. */
function isId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPair(value: unknown): value is string {
  return typeof value === 'string' && PAIR.test(value);
}

function isLanguage(value: unknown): value is string {
  return typeof value === 'string' && LANGUAGE.test(value);
}

/** Bytes: a `Uint8Array` (a Node `Buffer` is one), not a look-alike, an array of numbers or another view. */
function isBytes(value: unknown): value is Uint8Array {
  return value instanceof Uint8Array;
}

/**
 * A plain array of at most `MAX_BATCH_TEXTS` strings, each at most `maxText` long and all together at most
 * `maxTotal`: no hole, and nothing on it but its elements.
 */
function isTexts(value: unknown, maxText: number, maxTotal: number): value is readonly string[] {
  if (!Array.isArray(value) || value.length > MAX_BATCH_TEXTS) {
    return false;
  }
  if (Reflect.ownKeys(value).length !== value.length + 1) {
    // An array's own keys are its indices and `length`: anything else rides on it.
    return false;
  }
  let total = 0;
  for (let i = 0; i < value.length; i++) {
    if (!Object.hasOwn(value, i)) {
      return false;
    }
    const text: unknown = value[i];
    if (typeof text !== 'string' || text.length > maxText) {
      return false;
    }
    total += text.length;
    if (total > maxTotal) {
      return false;
    }
  }
  return true;
}

/** Whether `value` is a message main may send to the engine. The engine reads nothing of one that is not. */
export function isToEngine(value: unknown): value is ToEngine {
  if (!isRecord(value)) {
    return false;
  }
  switch (value['type']) {
    case 'start':
      return hasOnly(value, ['type', 'wasm']) && (value['wasm'] === null || isBytes(value['wasm']));
    case 'load':
      return (
        hasOnly(value, ['type', 'pair', 'from', 'to', 'model', 'lex', 'vocab']) &&
        isLanguage(value['from']) &&
        isLanguage(value['to']) &&
        value['pair'] === pairOf(value['from'], value['to']) &&
        isBytes(value['model']) &&
        isBytes(value['lex']) &&
        isBytes(value['vocab'])
      );
    case 'translate':
      return (
        hasOnly(value, ['type', 'id', 'pair', 'html', 'texts']) &&
        isId(value['id']) &&
        isPair(value['pair']) &&
        typeof value['html'] === 'boolean' &&
        isTexts(value['texts'], MAX_TEXT_LENGTH, MAX_BATCH_LENGTH)
      );
    case 'drop':
      return hasOnly(value, ['type', 'pair']) && isPair(value['pair']);
    default:
      return false;
  }
}

const FAILED_WHAT: ReadonlySet<unknown> = new Set(['start', 'load', 'translate']);

/**
 * Whether `value` is a message the engine may send to main. Main reads nothing of one that is not. A
 * `translated` is bounded here only in its count and in what no answer may pass; the client holds each text
 * to the bound of its own source.
 */
export function isFromEngine(value: unknown): value is FromEngine {
  if (!isRecord(value)) {
    return false;
  }
  switch (value['type']) {
    case 'ready':
      return hasOnly(value, ['type']);
    case 'loaded':
      return hasOnly(value, ['type', 'pair']) && isPair(value['pair']);
    case 'translated':
      return (
        hasOnly(value, ['type', 'id', 'texts']) &&
        isId(value['id']) &&
        isTexts(value['texts'], maxAnswerLength(MAX_TEXT_LENGTH), Number.POSITIVE_INFINITY)
      );
    case 'failed':
      return (
        hasOnly(value, ['type', 'what', 'id', 'pair']) &&
        FAILED_WHAT.has(value['what']) &&
        (value['id'] === null || isId(value['id'])) &&
        (value['pair'] === null || isPair(value['pair']))
      );
    default:
      return false;
  }
}
