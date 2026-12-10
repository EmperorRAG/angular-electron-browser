/**
 * The protocol between main and an extension's host (`oriel://ext-host/host.html`), over the one message port
 * main hands the host's page. Main treats every message from the host as hostile: each is read through
 * `isFromHost` and measured before it is used.
 */
import type { EventName } from './api-table';
import type { Permission } from './api-types';
import type { JsonValue } from './json-value';

/** The engine's preload hands the port on, unchanged: the host takes the same preload. */
export const HOST_PORT_CHANNEL = 'engine:port';

export const HOST_LIMITS = {
  startMs: 30_000,
  idleMs: 5 * 60_000,
  openCalls: 32,
  eventsOut: 64,
  perSecond: 200,
  burst: 400,
  message: { units: 9_000_000, depth: 16, entries: 4_096 },
} as const;

export interface HostStart {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly granted: readonly Permission[];
  readonly background: string;
  readonly commands: readonly string[];
}

export type ApiError =
  'unknown' | 'permission' | 'arguments' | 'failed' | 'timeout' | 'stopped' | 'quota' | 'busy';

export type ToHost =
  | { readonly type: 'start'; readonly extension: HostStart }
  | { readonly type: 'result'; readonly n: number; readonly ok: true; readonly value: JsonValue }
  | { readonly type: 'result'; readonly n: number; readonly ok: false; readonly error: ApiError }
  | {
      readonly type: 'event';
      readonly e: number;
      readonly name: EventName;
      readonly data: JsonValue;
    };

export type FromHost =
  /** Once, within `startMs` of `start`. */
  | { readonly type: 'ready' }
  /** `n` is the last call's plus one. */
  | {
      readonly type: 'call';
      readonly n: number;
      readonly api: string;
      readonly op: string;
      readonly args: JsonValue;
    }
  /** Once for each event. */
  | { readonly type: 'done'; readonly e: number }
  /** Said by `host.js`. */
  | { readonly type: 'failed'; readonly what: 'script' | 'shape' | 'size' | 'ports' | 'rate' };

/** Stand-in of the lead commit: answers false for everything until P3 writes it. */
export function isToHost(value: unknown): value is ToHost {
  void value;
  return false;
}

/** Stand-in of the lead commit: answers false for everything until P3 writes it. */
export function isFromHost(value: unknown): value is FromHost {
  void value;
  return false;
}

/** One operation of the API: who may call it, the guard of its arguments, and its time limit. */
export interface Operation<A> {
  readonly permission: Permission | null;
  readonly args: (value: unknown) => value is A;
  readonly ms: number;
}

/** One event main sends an extension: who may hear it, and the guard of its data. */
export interface EventSpec<D> {
  readonly permission: Permission | null;
  readonly data: (value: unknown) => value is D;
}

export type Answer =
  | { readonly ok: true; readonly value: JsonValue }
  | { readonly ok: false; readonly error: ApiError; readonly detail?: JsonValue };
