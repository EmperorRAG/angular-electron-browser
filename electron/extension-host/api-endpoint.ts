/**
 * The endpoint's part of the API: an extension that holds `endpoint` hears the programs the person let connect,
 * and answers them. Main relays; it reads what passes only for its size and for being JSON.
 */
import { type EventSpec, HOST_LIMITS, type Operation } from './ext-protocol';
import { type JsonValue, measureJson } from './json-value';

export interface EndpointSend {
  readonly client: string;
  readonly data: JsonValue;
}
/** What `send` answers. */
export type EndpointSent = 'sent' | 'gone' | 'too-large';

export interface EndpointEnd {
  readonly client: string;
}

export interface EndpointConnected {
  readonly client: string;
  readonly name: string;
  readonly version: string;
  readonly session: string;
}

export interface EndpointMessage {
  readonly client: string;
  readonly data: JsonValue;
}

export interface EndpointGone {
  readonly client: string;
}

// The endpoint's lengths, written here as numbers: this folder imports only itself. A spec in
// `electron/main/endpoint/` holds them equal to `ENDPOINT_LIMITS` (`name`, `session`).
/** The id main gives a client: an opaque string of 1 to 16 characters. */
const CLIENT = /^[A-Za-z0-9_-]{1,16}$/;
/** A client's cleaned name: 1 to 64 (`ENDPOINT_LIMITS.name`) letters, digits, spaces and `._-`. */
const NAME = /^[A-Za-z0-9 ._-]{1,64}$/;
/** A client's cleaned version: 0 to 32 characters. */
const VERSION = /^[0-9A-Za-z.+-]{0,32}$/;
/** A client's session: 1 to 32 (`ENDPOINT_LIMITS.session`) characters. */
const SESSION = /^[A-Za-z0-9_.-]{1,32}$/;

/** A plain object: made by an object literal, by `JSON.parse` or by a structured clone, and no array. */
function isPlain(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Exactly these keys, each an own key. */
function hasOnly(value: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean {
  const own = Reflect.ownKeys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

function isMeasured(value: unknown): value is JsonValue {
  return measureJson(value, HOST_LIMITS.message) !== null;
}

export function isEndpointSend(value: unknown): value is EndpointSend {
  return (
    isPlain(value) &&
    hasOnly(value, ['client', 'data']) &&
    matches(value['client'], CLIENT) &&
    isMeasured(value['data'])
  );
}

export function isEndpointEnd(value: unknown): value is EndpointEnd {
  return isPlain(value) && hasOnly(value, ['client']) && matches(value['client'], CLIENT);
}

export function isEndpointConnected(value: unknown): value is EndpointConnected {
  return (
    isPlain(value) &&
    hasOnly(value, ['client', 'name', 'version', 'session']) &&
    matches(value['client'], CLIENT) &&
    matches(value['name'], NAME) &&
    matches(value['version'], VERSION) &&
    matches(value['session'], SESSION)
  );
}

export function isEndpointMessage(value: unknown): value is EndpointMessage {
  return (
    isPlain(value) &&
    hasOnly(value, ['client', 'data']) &&
    matches(value['client'], CLIENT) &&
    isMeasured(value['data'])
  );
}

export function isEndpointGone(value: unknown): value is EndpointGone {
  return isPlain(value) && hasOnly(value, ['client']) && matches(value['client'], CLIENT);
}

export const ENDPOINT = {
  send: { permission: 'endpoint', args: isEndpointSend, ms: 5_000 },
  end: { permission: 'endpoint', args: isEndpointEnd, ms: 1_000 },
} as const satisfies Readonly<Record<string, Operation<unknown>>>;

export const ENDPOINT_EVENTS = {
  'endpoint.connected': { permission: 'endpoint', data: isEndpointConnected },
  'endpoint.message': { permission: 'endpoint', data: isEndpointMessage },
  'endpoint.gone': { permission: 'endpoint', data: isEndpointGone },
} as const satisfies Readonly<Record<string, EventSpec<unknown>>>;
