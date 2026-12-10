/**
 * The endpoint's part of the API: an extension that holds `endpoint` hears the programs the person let connect,
 * and answers them. Main relays; it reads what passes only for its size and for being JSON.
 */
import type { EventSpec, Operation } from './ext-protocol';
import type { JsonValue } from './json-value';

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

/** Stand-in of the lead commit: answers false until E1 writes it. */
export function isEndpointSend(value: unknown): value is EndpointSend {
  void value;
  return false;
}

/** Stand-in of the lead commit: answers false until E1 writes it. */
export function isEndpointEnd(value: unknown): value is EndpointEnd {
  void value;
  return false;
}

/** Stand-in of the lead commit: answers false until E1 writes it. */
export function isEndpointConnected(value: unknown): value is EndpointConnected {
  void value;
  return false;
}

/** Stand-in of the lead commit: answers false until E1 writes it. */
export function isEndpointMessage(value: unknown): value is EndpointMessage {
  void value;
  return false;
}

/** Stand-in of the lead commit: answers false until E1 writes it. */
export function isEndpointGone(value: unknown): value is EndpointGone {
  void value;
  return false;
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
